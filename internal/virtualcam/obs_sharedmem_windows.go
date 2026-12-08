//go:build windows

package virtualcam

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"
	"syscall"
	"unsafe"

	"fisheye_lens/internal/model"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	obsVideoMappingName = "OBSVirtualCamVideo"
	obsFrameHeaderSize  = 32

	sharedQueueStateInvalid  uint32 = 0
	sharedQueueStateStarting uint32 = 1
	sharedQueueStateReady    uint32 = 2
	sharedQueueStateStopping uint32 = 3
)

// obsQueueHeader 与 obs-studio/plugins/win-dshow/shared-memory-queue.c 中的 C 结构体 `struct queue_header` 逐字节对齐。
// 结构体总大小必须严格等于 80 字节（在 Cy 与 uint64 Interval 之间显式保留 4 字节对齐填充）。
type obsQueueHeader struct {
	WriteIdx uint32
	ReadIdx  uint32
	State    uint32
	Offsets  [3]uint32
	Type     uint32
	Cx       uint32
	Cy       uint32
	_        uint32 // 显式 4 字节对齐填充，确保 32/64 位构建下 Interval 均位于偏移 40 处
	Interval uint64
	Reserved [8]uint32
}

func init() {
	if sz := unsafe.Sizeof(obsQueueHeader{}); sz != 80 {
		panic(fmt.Sprintf("obsQueueHeader ABI mismatch: got %d bytes, expected 80", sz))
	}
}

func alignSize32(size uint32) uint32 {
	const align uint32 = 32
	return (size + (align - 1)) & ^(align - 1)
}

type obsSharedMemWriter struct {
	mu          sync.Mutex
	handle      windows.Handle
	viewAddr    uintptr
	totalSize   uint32
	width       int
	height      int
	frameSize   int
	header      *obsQueueHeader
	tsPtrs      [3]*uint64
	frameSlices [3][]byte
	scratchNV12 []byte
}

func newOBSSharedMemWriter() Writer {
	return &obsSharedMemWriter{}
}

func (w *obsSharedMemWriter) Backend() string {
	return BackendOBSSharedMem
}

func (w *obsSharedMemWriter) DeviceName() string {
	return "OBS Virtual Camera"
}

func (w *obsSharedMemWriter) Open(width, height, fps int) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.handle != 0 {
		_ = w.closeLocked()
	}

	// NV12 像素格式要求宽高必须为偶数
	width &= ^1
	height &= ^1
	if width < 64 || height < 64 {
		return fmt.Errorf("非法的虚拟摄像头分辨率: %dx%d", width, height)
	}
	if fps <= 0 {
		fps = 30
	}

	namePtr, err := windows.UTF16PtrFromString(obsVideoMappingName)
	if err != nil {
		return err
	}

	// 若 OBS Studio 本身正在向 OBSVirtualCamVideo 推流（State 为 STARTING 或 READY），则快速失败并给出提示；
	// 若映射仅因下游读取端尚未释放而处于 STOPPING/INVALID 状态，则允许复用或等待重新初始化。
	if isOBSSharedMemActive() {
		return errors.New("OBSVirtualCamVideo 已被外部进程（如 OBS Studio）占用，请先关闭 OBS 虚拟摄像头，或切换至「Fisheye Lens Camera」独立专属虚拟摄像头")
	}

	frameSize := uint32(width * height * 3 / 2)
	var offsets [3]uint32
	size := alignSize32(uint32(unsafe.Sizeof(obsQueueHeader{}))) // 96 bytes
	for i := 0; i < 3; i++ {
		offsets[i] = size
		size = alignSize32(size + obsFrameHeaderSize + frameSize)
	}

	handle, err := windows.CreateFileMapping(
		windows.InvalidHandle,
		nil,
		windows.PAGE_READWRITE,
		0,
		size,
		namePtr,
	)
	if err != nil {
		return fmt.Errorf("CreateFileMapping(OBSVirtualCamVideo) failed: %w", err)
	}

	addr, err := windows.MapViewOfFile(handle, windows.FILE_MAP_WRITE|windows.FILE_MAP_READ, 0, 0, uintptr(size))
	if err != nil {
		_ = windows.CloseHandle(handle)
		return fmt.Errorf("MapViewOfFile(OBSVirtualCamVideo) failed: %w", err)
	}

	// 映射整块内存后先清零初始化
	clear(unsafe.Slice((*byte)(unsafe.Pointer(addr)), int(size)))

	hdr := (*obsQueueHeader)(unsafe.Pointer(addr))
	hdr.WriteIdx = 0
	hdr.ReadIdx = 0
	hdr.State = sharedQueueStateStarting
	hdr.Offsets = offsets
	hdr.Type = 0 // SHARED_QUEUE_TYPE_VIDEO（视频流队列类型）
	hdr.Cx = uint32(width)
	hdr.Cy = uint32(height)
	hdr.Interval = uint64(10_000_000 / fps)

	w.handle = handle
	w.viewAddr = addr
	w.totalSize = size
	w.width = width
	w.height = height
	w.frameSize = int(frameSize)
	w.header = hdr

	for i := 0; i < 3; i++ {
		slotBase := addr + uintptr(offsets[i])
		w.tsPtrs[i] = (*uint64)(unsafe.Pointer(slotBase))
		frameBase := (*byte)(unsafe.Pointer(slotBase + obsFrameHeaderSize))
		w.frameSlices[i] = unsafe.Slice(frameBase, int(frameSize))
	}

	// 同步写入 %APPDATA%\obs-virtualcam.txt，确保抖音直播伴侣/OBS 在虚拟摄像头队列就绪前
	// 也能直接协商到正确的横/竖屏分辨率与 60FPS 帧间隔，避免回落至默认 1920×1080@30fps 导致二次缩放画质劣化。
	_ = syncPlatformOBSVirtualCamConfig(width, height, fps)

	return nil
}

func (w *obsSharedMemWriter) WriteFrame(payload []byte, format uint8, timestamp100ns uint64) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.handle == 0 || w.header == nil {
		return ErrWriterClosed
	}

	var nv12Data []byte
	switch format {
	case FrameFormatNV12:
		if len(payload) < w.frameSize {
			return fmt.Errorf("nv12 frame size mismatch: got %d, want %d", len(payload), w.frameSize)
		}
		nv12Data = payload[:w.frameSize]
	case FrameFormatRGBA:
		if len(w.scratchNV12) != w.frameSize {
			w.scratchNV12 = make([]byte, w.frameSize)
		}
		if err := ConvertRGBAToNV12BT709(payload, w.width, w.height, w.scratchNV12); err != nil {
			return err
		}
		nv12Data = w.scratchNV12
	default:
		return fmt.Errorf("unsupported frame format code: %d", format)
	}

	inc := atomic.AddUint32(&w.header.WriteIdx, 1)
	slot := int(inc % 3)

	atomic.StoreUint64(w.tsPtrs[slot], timestamp100ns)
	copy(w.frameSlices[slot], nv12Data)

	atomic.StoreUint32(&w.header.ReadIdx, inc)
	atomic.StoreUint32(&w.header.State, sharedQueueStateReady)
	return nil
}

func (w *obsSharedMemWriter) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.closeLocked()
}

func (w *obsSharedMemWriter) closeLocked() error {
	if w.header != nil {
		atomic.StoreUint32(&w.header.State, sharedQueueStateStopping)
		w.header = nil
	}
	var firstErr error
	if w.viewAddr != 0 {
		if err := windows.UnmapViewOfFile(w.viewAddr); err != nil && firstErr == nil {
			firstErr = err
		}
		w.viewAddr = 0
	}
	if w.handle != 0 {
		if err := windows.CloseHandle(w.handle); err != nil && firstErr == nil {
			firstErr = err
		}
		w.handle = 0
	}
	return firstErr
}

var (
	modKernel32          = windows.NewLazySystemDLL("kernel32.dll")
	modShell32           = windows.NewLazySystemDLL("shell32.dll")
	procOpenFileMappingW = modKernel32.NewProc("OpenFileMappingW")
	procOpenMutexW       = modKernel32.NewProc("OpenMutexW")
	procOpenEventW       = modKernel32.NewProc("OpenEventW")
	procShellExecuteExW  = modShell32.NewProc("ShellExecuteExW")
)

const (
	seeMaskNoCloseProcess = 0x00000040
	errWinCancelled       = syscall.Errno(1223) // ERROR_CANCELLED
)

// shellExecuteInfoW 严格对应 Win32 SHELLEXECUTEINFOW 结构体布局（64 位 Windows 下为 112 字节）。
type shellExecuteInfoW struct {
	cbSize         uint32
	fMask          uint32
	hwnd           uintptr
	lpVerb         *uint16
	lpFile         *uint16
	lpParameters   *uint16
	lpDirectory    *uint16
	nShow          int32
	hInstApp       uintptr
	lpIDList       uintptr
	lpClass        *uint16
	hkeyClass      uintptr
	dwHotKey       uint32
	hIconOrMonitor uintptr
	hProcess       windows.Handle
}

func isPlatformProcessElevated() bool {
	return windows.GetCurrentProcessToken().IsElevated()
}

func openFileMappingW(desiredAccess uint32, inheritHandle bool, name *uint16) (windows.Handle, error) {
	var inherit uintptr
	if inheritHandle {
		inherit = 1
	}
	r0, _, e1 := syscall.SyscallN(
		procOpenFileMappingW.Addr(),
		uintptr(desiredAccess),
		inherit,
		uintptr(unsafe.Pointer(name)),
	)
	if r0 == 0 {
		return 0, e1
	}
	return windows.Handle(r0), nil
}

func isOBSSharedMemActive() bool {
	namePtr, err := windows.UTF16PtrFromString(obsVideoMappingName)
	if err != nil {
		return false
	}
	const fileMapRead = 0x0004
	existing, openErr := openFileMappingW(fileMapRead, false, namePtr)
	if openErr != nil || existing == 0 {
		return false
	}
	defer windows.CloseHandle(existing)

	addr, mapErr := windows.MapViewOfFile(existing, windows.FILE_MAP_READ, 0, 0, unsafe.Sizeof(obsQueueHeader{}))
	if mapErr != nil || addr == 0 {
		return true
	}
	defer windows.UnmapViewOfFile(addr)

	hdr := (*obsQueueHeader)(unsafe.Pointer(addr))
	state := atomic.LoadUint32(&hdr.State)
	return state == sharedQueueStateStarting || state == sharedQueueStateReady
}

func resolveRegistrationScope(systemReg, userReg bool) string {
	if systemReg {
		return model.DriverScopeSystem
	}
	if userReg {
		return model.DriverScopeUser
	}
	return model.DriverScopeNone
}

func probePlatformDrivers() []model.VirtualCamDriverStatus {
	// 1. 应用专属 Fisheye Lens Camera（首要首选，区分 HKLM 系统级与 HKCU 用户级注册状态）
	fisheyeSysReg, fisheyeSysDLL := queryDirectShowFilterInHive(registry.LOCAL_MACHINE, `SOFTWARE\Classes\`, CLSIDFisheyeVirtualCam)
	fisheyeUserReg, fisheyeUserDLL := queryDirectShowFilterInHive(registry.CURRENT_USER, `Software\Classes\`, CLSIDFisheyeVirtualCam)
	fisheyeReg := fisheyeSysReg || fisheyeUserReg
	fisheyeScope := resolveRegistrationScope(fisheyeSysReg, fisheyeUserReg)

	fisheyeDLL := ""
	if fisheyeSysReg && fisheyeSysDLL != "" {
		fisheyeDLL = fisheyeSysDLL
	} else if installedPath, err := fisheyeDriverInstallPath(); err == nil {
		if _, statErr := os.Stat(installedPath); statErr == nil {
			fisheyeDLL = installedPath
		}
	}
	if fisheyeDLL == "" && fisheyeUserReg && fisheyeUserDLL != "" {
		fisheyeDLL = fisheyeUserDLL
	}
	if fisheyeDLL == "" {
		if abs, err := filepath.Abs(`drivers\fisheye-vcam\FisheyeLensCam64.dll`); err == nil {
			if _, statErr := os.Stat(abs); statErr == nil {
				fisheyeDLL = abs
			}
		}
	}

	fisheyeNote := "首要推荐：已完成系统级 (HKLM) 授权注册，内置 NV12/RGBA 原生直传、零冲突且支持横竖屏热切换；直播伴侣（含管理员模式）中直接选择「Fisheye Lens Camera」。"
	if fisheyeScope == model.DriverScopeUser {
		fisheyeNote = "当前仅完成用户级 (HKCU) 注册：普通软件可直接使用，但管理员模式运行的抖音直播伴侣/OBS 可能无法识别，开启推流时建议申请系统级管理员授权。"
	} else if fisheyeScope == model.DriverScopeNone {
		fisheyeNote = "应用专属驱动已内置，开启虚拟摄像头推流时将引导申请系统级管理员权限，也可直接点击下方按钮立即完成注册。"
	}

	// 2. OBS Virtual Camera（兼容备用）
	obsSysReg, obsSysDLL := queryDirectShowFilterInHive(registry.LOCAL_MACHINE, `SOFTWARE\Classes\`, CLSIDOBSVirtualCam)
	obsUserReg, obsUserDLL := queryDirectShowFilterInHive(registry.CURRENT_USER, `Software\Classes\`, CLSIDOBSVirtualCam)
	obsReg := obsSysReg || obsUserReg
	obsScope := resolveRegistrationScope(obsSysReg, obsUserReg)
	obsDLL := ""
	if obsSysReg && obsSysDLL != "" {
		obsDLL = obsSysDLL
	} else if obsUserReg && obsUserDLL != "" {
		obsDLL = obsUserDLL
	}
	if obsDLL == "" {
		candidates := []string{
			`drivers\obs-virtualcam\obs-virtualcam-module64.dll`,
			`C:\Program Files\obs-studio\data\obs-plugins\win-dshow\obs-virtualcam-module64.dll`,
		}
		for _, c := range candidates {
			if abs, err := filepath.Abs(c); err == nil {
				if _, statErr := os.Stat(abs); statErr == nil {
					obsDLL = abs
					break
				}
			}
		}
	}
	obsNote := "兼容备用：复用 OBS Virtual Camera 共享内存（若同时打开 OBS 虚拟摄像头会发生冲突，建议优先使用 Fisheye Lens Camera）。"
	if !obsReg && obsDLL != "" {
		obsNote = "已检测到 OBS 虚拟摄像头驱动 DLL 但尚未注册，可点击下方按钮通过管理员权限激活。"
	} else if !obsReg {
		obsNote = "未检测到已注册的 OBS Virtual Camera 驱动（推荐直接使用内置首要虚拟摄像头「Fisheye Lens Camera」）。"
	}

	// 3. Unity Video Capture（兼容备用）
	unitySysReg, unitySysDLL := queryDirectShowFilterInHive(registry.LOCAL_MACHINE, `SOFTWARE\Classes\`, CLSIDUnityCapture)
	unityUserReg, unityUserDLL := queryDirectShowFilterInHive(registry.CURRENT_USER, `Software\Classes\`, CLSIDUnityCapture)
	unityReg := unitySysReg || unityUserReg
	unityScope := resolveRegistrationScope(unitySysReg, unityUserReg)
	unityDLL := ""
	if unitySysReg && unitySysDLL != "" {
		unityDLL = unitySysDLL
	} else if unityUserReg && unityUserDLL != "" {
		unityDLL = unityUserDLL
	}
	if unityDLL == "" {
		candidate := `drivers\unitycapture\UnityCaptureFilter64bit.dll`
		if abs, err := filepath.Abs(candidate); err == nil {
			if _, statErr := os.Stat(abs); statErr == nil {
				unityDLL = abs
			}
		}
	}
	unityNote := "兼容备用：支持 RGBA 透明通道输出及多实例共存（内置「Fisheye Lens Camera」已原生支持 RGBA）。"
	if !unityReg {
		unityNote = "未注册 UnityCapture DirectShow 滤镜（内置「Fisheye Lens Camera」已原生支持 RGBA 透明输出）。"
	}

	return []model.VirtualCamDriverStatus{
		{
			Backend:           BackendFisheyeDedicated,
			DisplayName:       FisheyeVirtualCamDisplayName,
			CLSID:             CLSIDFisheyeVirtualCam,
			Registered:        fisheyeReg,
			SystemRegistered:  fisheyeSysReg,
			UserRegistered:    fisheyeUserReg,
			RegistrationScope: fisheyeScope,
			Recommended:       true,
			NeedsAdminUpgrade: !fisheyeSysReg,
			DLLPath:           fisheyeDLL,
			SupportsAlpha:     true,
			Notes:             fisheyeNote,
		},
		{
			Backend:           BackendOBSSharedMem,
			DisplayName:       "OBS Virtual Camera",
			CLSID:             CLSIDOBSVirtualCam,
			Registered:        obsReg,
			SystemRegistered:  obsSysReg,
			UserRegistered:    obsUserReg,
			RegistrationScope: obsScope,
			Recommended:       false,
			NeedsAdminUpgrade: !obsSysReg && obsDLL != "",
			DLLPath:           obsDLL,
			SupportsAlpha:     false,
			Notes:             obsNote,
		},
		{
			Backend:           BackendUnityCapture,
			DisplayName:       "Unity Video Capture",
			CLSID:             CLSIDUnityCapture,
			Registered:        unityReg,
			SystemRegistered:  unitySysReg,
			UserRegistered:    unityUserReg,
			RegistrationScope: unityScope,
			Recommended:       false,
			NeedsAdminUpgrade: !unitySysReg && unityDLL != "",
			DLLPath:           unityDLL,
			SupportsAlpha:     true,
			Notes:             unityNote,
		},
	}
}

// syncPlatformOBSVirtualCamConfig 以 OBS Studio 原生格式（"<cx>x<cy>x<interval100ns>"）
// 原子更新 %APPDATA%\obs-virtualcam.txt，供 obs-virtualcam-module64.dll DirectShow 滤镜读取。
func syncPlatformOBSVirtualCamConfig(width, height, fps int) error {
	width &= ^1
	height &= ^1
	// 避免单元测试使用 320x180 等微型测试分辨率污染用户主机的 obs-virtualcam.txt
	if width < 720 && height < 720 {
		return nil
	}
	if fps <= 0 {
		fps = 30
	}
	cfgDir, err := os.UserConfigDir()
	if err != nil || cfgDir == "" {
		return err
	}
	interval100ns := uint64(10_000_000 / fps)
	content := fmt.Sprintf("%dx%dx%d", width, height, interval100ns)
	targetPath := filepath.Join(cfgDir, "obs-virtualcam.txt")
	tmpPath := targetPath + ".tmp"
	if err := os.WriteFile(tmpPath, []byte(content), 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, targetPath); err != nil {
		_ = os.Remove(tmpPath)
		return os.WriteFile(targetPath, []byte(content), 0o644)
	}
	return nil
}

func registerPlatformDriverDLL(dllPath string) error {
	dllPath = cleanRegistryDLLPath(dllPath)
	if dllPath == "" {
		return errors.New("未指定虚拟摄像头 DirectShow DLL 路径")
	}
	absPath, err := filepath.Abs(dllPath)
	if err != nil {
		return err
	}
	if _, err := os.Stat(absPath); err != nil {
		return fmt.Errorf("驱动文件不存在: %s", absPath)
	}

	// 若当前进程已处于管理员权限，直接静默同步执行 regsvr32.exe，无需重复弹出 UAC
	if isPlatformProcessElevated() {
		cmd := exec.Command("regsvr32.exe", "/s", absPath)
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		if runErr := cmd.Run(); runErr != nil {
			return fmt.Errorf("系统驱动注册执行失败: %w", runErr)
		}
		return nil
	}

	verbPtr, err := windows.UTF16PtrFromString("runas")
	if err != nil {
		return err
	}
	exePtr, err := windows.UTF16PtrFromString("regsvr32.exe")
	if err != nil {
		return err
	}
	argsPtr, err := windows.UTF16PtrFromString(fmt.Sprintf(`/s "%s"`, absPath))
	if err != nil {
		return err
	}

	sei := shellExecuteInfoW{
		cbSize:       uint32(unsafe.Sizeof(shellExecuteInfoW{})),
		fMask:        seeMaskNoCloseProcess,
		lpVerb:       verbPtr,
		lpFile:       exePtr,
		lpParameters: argsPtr,
		nShow:        windows.SW_HIDE,
	}

	r0, _, sysErr := syscall.SyscallN(
		procShellExecuteExW.Addr(),
		uintptr(unsafe.Pointer(&sei)),
	)
	runtime.KeepAlive(verbPtr)
	runtime.KeepAlive(exePtr)
	runtime.KeepAlive(argsPtr)

	if r0 == 0 {
		if sysErr == errWinCancelled {
			return ErrUACDeclined
		}
		return fmt.Errorf("申请 Windows 管理员权限注册驱动失败: %v", sysErr)
	}

	if sei.hProcess != 0 {
		defer windows.CloseHandle(sei.hProcess)
		waitRes, waitErr := windows.WaitForSingleObject(sei.hProcess, 20000)
		if waitErr != nil {
			return fmt.Errorf("等待驱动注册完成失败: %w", waitErr)
		}
		if waitRes == uint32(windows.WAIT_TIMEOUT) {
			return errors.New("等待系统级驱动注册超时，请检查安全软件拦截弹窗")
		}
		var exitCode uint32
		if codeErr := windows.GetExitCodeProcess(sei.hProcess, &exitCode); codeErr == nil && exitCode != 0 {
			return fmt.Errorf("系统驱动注册返回错误码 (%d)，请确认驱动文件完整且未被拦截", exitCode)
		}
	}
	return nil
}
