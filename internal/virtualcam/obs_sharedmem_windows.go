//go:build windows

package virtualcam

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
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

	// 若 OBS Studio 本身正在向 OBSVirtualCamVideo 推流，则快速失败并给出中文提示
	const fileMapRead = 0x0004
	if existing, openErr := openFileMappingW(fileMapRead, false, namePtr); openErr == nil && existing != 0 {
		_ = windows.CloseHandle(existing)
		return errors.New("OBSVirtualCamVideo 已被占用（请先关闭 OBS 中的虚拟摄像头后再启动）")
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

	return nil
}

func (w *obsSharedMemWriter) WriteFrame(payload []byte, format uint8, timestamp100ns uint64) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.handle == 0 || w.header == nil {
		return errors.New("obs virtual camera shared memory is not open")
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
	procShellExecuteW    = modShell32.NewProc("ShellExecuteW")
)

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

func queryCLSIDInprocServer(clsid string) (bool, string) {
	keyPath := `CLSID\` + clsid + `\InprocServer32`
	k, err := registry.OpenKey(registry.CLASSES_ROOT, keyPath, registry.QUERY_VALUE)
	if err != nil {
		return false, ""
	}
	defer k.Close()

	val, _, err := k.GetStringValue("")
	if err != nil {
		return true, ""
	}
	return true, val
}

func probePlatformDrivers() []model.VirtualCamDriverStatus {
	obsReg, obsDLL := queryCLSIDInprocServer(CLSIDOBSVirtualCam)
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
	obsNote := "推荐首选：支持 NV12 高效直传，抖音直播伴侣中直接选择「OBS Virtual Camera」"
	if !obsReg && obsDLL != "" {
		obsNote = "已检测到驱动 DLL 但尚未注册，可点击「一键注册驱动」激活"
	} else if !obsReg {
		obsNote = "未检测到已注册的 OBS Virtual Camera 驱动，请安装 OBS 或放入 drivers/ 目录后一键注册"
	}

	unityReg, unityDLL := queryCLSIDInprocServer(CLSIDUnityCapture)
	if unityDLL == "" {
		candidate := `drivers\unitycapture\UnityCaptureFilter64bit.dll`
		if abs, err := filepath.Abs(candidate); err == nil {
			if _, statErr := os.Stat(abs); statErr == nil {
				unityDLL = abs
			}
		}
	}
	unityNote := "支持 RGBA 透明通道输出（圆外透明叠加模式）及多虚拟摄像头实例共存"
	if !unityReg {
		unityNote = "未注册 UnityCapture DirectShow 滤镜（如需透明图层或多机位共存可放入 drivers/unitycapture 注册）"
	}

	return []model.VirtualCamDriverStatus{
		{
			Backend:       BackendOBSSharedMem,
			DisplayName:   "OBS Virtual Camera",
			CLSID:         CLSIDOBSVirtualCam,
			Registered:    obsReg,
			DLLPath:       obsDLL,
			SupportsAlpha: false,
			Notes:         obsNote,
		},
		{
			Backend:       BackendUnityCapture,
			DisplayName:   "Unity Video Capture",
			CLSID:         CLSIDUnityCapture,
			Registered:    unityReg,
			DLLPath:       unityDLL,
			SupportsAlpha: true,
			Notes:         unityNote,
		},
	}
}

func registerPlatformDriverDLL(dllPath string) error {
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

	verbPtr, _ := windows.UTF16PtrFromString("runas")
	exePtr, _ := windows.UTF16PtrFromString("regsvr32.exe")
	argsPtr, _ := windows.UTF16PtrFromString(fmt.Sprintf(`/s "%s"`, absPath))

	r0, _, sysErr := syscall.SyscallN(
		procShellExecuteW.Addr(),
		0,
		uintptr(unsafe.Pointer(verbPtr)),
		uintptr(unsafe.Pointer(exePtr)),
		uintptr(unsafe.Pointer(argsPtr)),
		0,
		uintptr(windows.SW_HIDE),
	)
	if r0 <= 32 {
		return fmt.Errorf("UAC 提权注册 DirectShow 滤镜失败 (code=%d): %v", r0, sysErr)
	}
	return nil
}
