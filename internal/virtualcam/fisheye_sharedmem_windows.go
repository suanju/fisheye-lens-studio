//go:build windows

package virtualcam

import (
	"crypto/sha256"
	_ "embed"
	"errors"
	"fmt"
	"image"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

//go:embed FisheyeLensCam64.dll
var embeddedFisheyeCamDLL []byte

const (
	fisheyeCtrlMappingName = "FisheyeLensCam_Ctrl"
	fisheyeDataNamePrefix  = "FisheyeLensCam_Data_"
	fisheyeWriterLockFile  = "FisheyeLensCam_Writer.lock"

	fisheyeShmMagic   uint32 = 0x464C434D // 'FLCM'
	fisheyeShmVersion uint32 = 1

	fisheyeStateOffline  uint32 = 0
	fisheyeStateStarting uint32 = 1
	fisheyeStateReady    uint32 = 2
	fisheyeStateStopping uint32 = 3

	fisheyeFrameHeaderSize = 32
	fisheyeRingSlots       = 3
)

// fisheyeControlHeader 与 drivers/fisheye-vcam/fisheye_shm.h 中的 FisheyeControlHeader 严格逐字节对齐（128 字节）。
type fisheyeControlHeader struct {
	Magic            uint32
	Version          uint32
	State            uint32
	Generation       uint32
	Width            uint32
	Height           uint32
	FPS              uint32
	PixelFormat      uint32
	Interval100ns    uint64
	WriteIdx         uint32
	ReadIdx          uint32
	Offsets          [3]uint32
	SlotPayloadBytes uint32
	DataTotalBytes   uint32
	WriterPID        uint32
	HeartbeatTickMs  uint64
	Reserved         [12]uint32
}

// fisheyeFrameSlotHeader 与 drivers/fisheye-vcam/fisheye_shm.h 中的 FisheyeFrameSlotHeader 严格逐字节对齐（32 字节）。
type fisheyeFrameSlotHeader struct {
	Timestamp100ns uint64
	Width          uint32
	Height         uint32
	PixelFormat    uint32
	Seq            uint32
	PayloadBytes   uint32
	Reserved       uint32
}

func init() {
	if sz := unsafe.Sizeof(fisheyeControlHeader{}); sz != 128 {
		panic(fmt.Sprintf("fisheyeControlHeader ABI mismatch: got %d bytes, expected 128", sz))
	}
	if sz := unsafe.Sizeof(fisheyeFrameSlotHeader{}); sz != 32 {
		panic(fmt.Sprintf("fisheyeFrameSlotHeader ABI mismatch: got %d bytes, expected 32", sz))
	}
	if off := unsafe.Offsetof(fisheyeControlHeader{}.HeartbeatTickMs); off != 72 {
		panic(fmt.Sprintf("fisheyeControlHeader.HeartbeatTickMs offset mismatch: got %d, expected 72", off))
	}
}

var procGetTickCount64 = modKernel32.NewProc("GetTickCount64")

func getTickCount64() uint64 {
	r0, _, _ := syscall.SyscallN(procGetTickCount64.Addr())
	return uint64(r0)
}

// Standard DirectShow IFilterMapper2 FilterData blob (1 output pin: MEDIATYPE_Video + MEDIASUBTYPE_NV12)
var fisheyeFilterDataBlob = []byte{
	0x02, 0x00, 0x00, 0x00, // dwVersion = 2
	0x00, 0x00, 0x20, 0x00, // dwMerit = MERIT_DO_NOT_USE
	0x01, 0x00, 0x00, 0x00, // cPins = 1
	0x00, 0x00, 0x00, 0x00, // reserved
	'0', 'p', 'i', '3',
	0x08, 0x00, 0x00, 0x00, // REG_PINFLAG_B_OUTPUT
	0x00, 0x00, 0x00, 0x00,
	0x01, 0x00, 0x00, 0x00, // nMediaTypes = 1
	0x00, 0x00, 0x00, 0x00,
	0x00, 0x00, 0x00, 0x00,
	'0', 't', 'y', '3',
	0x00, 0x00, 0x00, 0x00,
	0x38, 0x00, 0x00, 0x00, // offset 56
	0x48, 0x00, 0x00, 0x00, // offset 72
	// MEDIATYPE_Video
	0x76, 0x69, 0x64, 0x73, 0x00, 0x00, 0x10, 0x00,
	0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71,
	// MEDIASUBTYPE_NV12
	0x4E, 0x56, 0x31, 0x32, 0x00, 0x00, 0x10, 0x00,
	0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71,
}

func fisheyeDriverInstallPath() (string, error) {
	cfgDir, err := os.UserConfigDir()
	if err != nil || cfgDir == "" {
		cfgDir = os.TempDir()
	}
	dir := filepath.Join(cfgDir, "FisheyeLensStudio", "drivers")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	return filepath.Join(dir, "FisheyeLensCam64.dll"), nil
}

func extractEmbeddedFisheyeDLL() (string, error) {
	if len(embeddedFisheyeCamDLL) == 0 {
		return "", errors.New("embedded FisheyeLensCam64.dll is empty")
	}
	dstPath, err := fisheyeDriverInstallPath()
	if err != nil {
		return "", err
	}

	wantHash := sha256.Sum256(embeddedFisheyeCamDLL)
	if existing, readErr := os.ReadFile(dstPath); readErr == nil && len(existing) == len(embeddedFisheyeCamDLL) {
		if sha256.Sum256(existing) == wantHash {
			return dstPath, nil
		}
	}

	tmpPath := dstPath + ".tmp"
	if err := os.WriteFile(tmpPath, embeddedFisheyeCamDLL, 0o644); err != nil {
		return dstPath, err
	}
	if err := os.Rename(tmpPath, dstPath); err != nil {
		_ = os.Remove(tmpPath)
		// If the DLL is currently loaded by an active DirectShow host (e.g. Douyin Live), keep existing copy.
		if _, statErr := os.Stat(dstPath); statErr == nil {
			return dstPath, nil
		}
		return "", err
	}
	return dstPath, nil
}

func registerFisheyeDriverHKCU(dllPath string) error {
	const videoCat = `{860BB310-5D01-11d0-BD3B-00A0C911CE86}`
	clsidKeyPath := `Software\Classes\CLSID\` + CLSIDFisheyeVirtualCam
	inprocKeyPath := clsidKeyPath + `\InprocServer32`
	instKeyPath := `Software\Classes\CLSID\` + videoCat + `\Instance\` + CLSIDFisheyeVirtualCam

	kClsid, _, err := registry.CreateKey(registry.CURRENT_USER, clsidKeyPath, registry.SET_VALUE)
	if err != nil {
		return err
	}
	err = kClsid.SetStringValue("", FisheyeVirtualCamDisplayName)
	_ = kClsid.Close()
	if err != nil {
		return err
	}

	kInproc, _, err := registry.CreateKey(registry.CURRENT_USER, inprocKeyPath, registry.SET_VALUE)
	if err != nil {
		return err
	}
	err1 := kInproc.SetStringValue("", dllPath)
	err2 := kInproc.SetStringValue("ThreadingModel", "Both")
	_ = kInproc.Close()
	if err1 != nil {
		return err1
	}
	if err2 != nil {
		return err2
	}

	kInst, _, err := registry.CreateKey(registry.CURRENT_USER, instKeyPath, registry.SET_VALUE)
	if err != nil {
		return err
	}
	e1 := kInst.SetStringValue("FriendlyName", FisheyeVirtualCamDisplayName)
	e2 := kInst.SetStringValue("CLSID", CLSIDFisheyeVirtualCam)
	e3 := kInst.SetBinaryValue("FilterData", fisheyeFilterDataBlob)
	_ = kInst.Close()
	if e1 != nil {
		return e1
	}
	if e2 != nil {
		return e2
	}
	return e3
}

const directShowVideoInputCat = `{860BB310-5D01-11d0-BD3B-00A0C911CE86}`

func cleanRegistryDLLPath(raw string) string {
	return strings.Trim(strings.TrimSpace(raw), `"`)
}

func queryCLSIDInHive(root registry.Key, prefix, clsid string) (bool, string) {
	k, err := registry.OpenKey(root, prefix+`CLSID\`+clsid+`\InprocServer32`, registry.QUERY_VALUE)
	if err != nil {
		return false, ""
	}
	defer k.Close()
	val, _, err := k.GetStringValue("")
	if err != nil {
		return true, ""
	}
	return true, cleanRegistryDLLPath(val)
}

// queryDirectShowFilterInHive 同时校验指定注册表根下的 CLSID\InprocServer32（含 DLL 存在性）
// 与 DirectShow CLSID_VideoInputDeviceCategory\Instance 分类挂载项，防止残留/损坏的孤立键误判为已注册。
func queryDirectShowFilterInHive(root registry.Key, prefix, clsid string) (bool, string) {
	hasCLSID, dllPath := queryCLSIDInHive(root, prefix, clsid)
	if !hasCLSID || dllPath == "" {
		return false, dllPath
	}
	if _, err := os.Stat(dllPath); err != nil {
		return false, dllPath
	}
	instKey, err := registry.OpenKey(
		root,
		prefix+`CLSID\`+directShowVideoInputCat+`\Instance\`+clsid,
		registry.QUERY_VALUE,
	)
	if err != nil {
		return false, dllPath
	}
	_ = instKey.Close()
	return true, dllPath
}

// buildSharedMemSecurityAttributes 构造跨权限只读共享内存安全描述符，
// 确保管理员模式、标准用户模式与沙箱/AppContainer 下游应用（抖音直播伴侣、OBS、浏览器、系统相机）
// 均可无障碍只读映射 Fisheye Lens Camera 的共享内存帧数据。
func buildSharedMemSecurityAttributes() (*windows.SecurityAttributes, *windows.SECURITY_DESCRIPTOR) {
	const sddl = "D:(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;OW)(A;;GR;;;WD)(A;;GR;;;AC)"
	sd, err := windows.SecurityDescriptorFromString(sddl)
	if err != nil || sd == nil {
		return nil, nil
	}
	return &windows.SecurityAttributes{
		Length:             uint32(unsafe.Sizeof(windows.SecurityAttributes{})),
		SecurityDescriptor: sd,
		InheritHandle:      0,
	}, sd
}

// createCrossPrivilegeFileMapping 优先以跨权限只读 DACL 创建命名共享内存；若环境策略受限则安全回退至默认描述符。
func createCrossPrivilegeFileMapping(size uint32, namePtr *uint16) (windows.Handle, error) {
	sa, sd := buildSharedMemSecurityAttributes()
	if sa != nil {
		h, err := windows.CreateFileMapping(
			windows.InvalidHandle,
			sa,
			windows.PAGE_READWRITE,
			0,
			size,
			namePtr,
		)
		runtime.KeepAlive(sa)
		runtime.KeepAlive(sd)
		if err == nil {
			return h, nil
		}
	}
	return windows.CreateFileMapping(
		windows.InvalidHandle,
		nil,
		windows.PAGE_READWRITE,
		0,
		size,
		namePtr,
	)
}

// ensurePlatformDedicatedDriverReady 释放内置的 FisheyeLensCam64.dll 并在 HKCU 完成免提权自动注册，
// 使本应用的专属虚拟摄像头开箱即用，且完全独立于 OBS Virtual Camera。
func ensurePlatformDedicatedDriverReady() (string, error) {
	dllPath, err := extractEmbeddedFisheyeDLL()
	if err != nil {
		return "", err
	}

	// 检查 HKCU 的 CLSID 与 DirectShow 分类实例是否完整且指向当前 DLL，缺失或过期则静默自动修复
	hkcuReg, hkcuPath := queryDirectShowFilterInHive(registry.CURRENT_USER, `Software\Classes\`, CLSIDFisheyeVirtualCam)
	if !hkcuReg || !strings.EqualFold(filepath.Clean(hkcuPath), filepath.Clean(dllPath)) {
		if regErr := registerFisheyeDriverHKCU(dllPath); regErr != nil {
			// 若 HKLM 已有有效系统级注册则依然视为就绪
			hklmReg, hklmPath := queryDirectShowFilterInHive(registry.LOCAL_MACHINE, `SOFTWARE\Classes\`, CLSIDFisheyeVirtualCam)
			if hklmReg && hklmPath != "" {
				return hklmPath, nil
			}
			return dllPath, regErr
		}
	}
	return dllPath, nil
}

func syncPlatformFisheyeVirtualCamConfig(width, height, fps int) error {
	width &= ^1
	height &= ^1
	if width < 720 && height < 720 {
		return nil
	}
	if fps <= 0 {
		fps = 60
	}
	cfgDir, err := os.UserConfigDir()
	if err != nil || cfgDir == "" {
		return err
	}
	dir := filepath.Join(cfgDir, "FisheyeLensStudio")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	content := fmt.Sprintf("%dx%dx%d", width, height, fps)
	targetPath := filepath.Join(dir, "vcam_config.txt")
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

func isFisheyeSharedMemOccupiedExternally() bool {
	lockPath := filepath.Join(os.TempDir(), fisheyeWriterLockFile)
	p, err := windows.UTF16PtrFromString(lockPath)
	if err != nil {
		return false
	}
	h, err := windows.CreateFile(
		p,
		windows.GENERIC_WRITE,
		0, // exclusive
		nil,
		windows.OPEN_ALWAYS,
		windows.FILE_ATTRIBUTE_TEMPORARY|windows.FILE_FLAG_DELETE_ON_CLOSE,
		0,
	)
	if err != nil {
		return true
	}
	_ = windows.CloseHandle(h)
	return false
}

// fisheyeSharedMemWriter 驱动应用专属 DirectShow 虚拟摄像头（Fisheye Lens Camera）：
// 1. 通过排他锁文件防止重复推流，且永不与下游读取端（直播伴侣/OBS/FFmpeg）发生占用冲突；
// 2. 控制块固定 128 字节，数据环按 generation 动态版本化，支持直播中无缝横竖屏与像素格式热切换；
// 3. 原生零转换支持 NV12 与 RGBA（含透明通道），停止时瞬间置 STOPPING 并释放显存/内存。
type fisheyeSharedMemWriter struct {
	mu           sync.Mutex
	lockHandle   windows.Handle
	ctrlHandle   windows.Handle
	ctrlAddr     uintptr
	ctrl         *fisheyeControlHeader
	dataHandle   windows.Handle
	dataAddr     uintptr
	dataSize     uint32
	generation   uint32
	width        int
	height       int
	fps          int
	pixelFormat  uint8
	slotPayload  int
	slotHeaders  [fisheyeRingSlots]*fisheyeFrameSlotHeader
	slotPayloads [fisheyeRingSlots][]byte
}

func newFisheyeSharedMemWriter() Writer {
	return &fisheyeSharedMemWriter{}
}

func (w *fisheyeSharedMemWriter) Backend() string {
	return BackendFisheyeDedicated
}

func (w *fisheyeSharedMemWriter) DeviceName() string {
	return FisheyeVirtualCamDisplayName
}

func (w *fisheyeSharedMemWriter) acquireWriterLockLocked() error {
	if w.lockHandle != 0 {
		return nil
	}
	lockPath := filepath.Join(os.TempDir(), fisheyeWriterLockFile)
	p, err := windows.UTF16PtrFromString(lockPath)
	if err != nil {
		return err
	}
	h, err := windows.CreateFile(
		p,
		windows.GENERIC_WRITE,
		0, // exclusive writer lock — readers never touch this file
		nil,
		windows.CREATE_ALWAYS,
		windows.FILE_ATTRIBUTE_TEMPORARY|windows.FILE_FLAG_DELETE_ON_CLOSE,
		0,
	)
	if err != nil {
		return errors.New("Fisheye Lens Camera 正被另一个 Fisheye Lens Studio 实例占用")
	}
	w.lockHandle = h
	return nil
}

func (w *fisheyeSharedMemWriter) closeDataSectionLocked() {
	if w.dataAddr != 0 {
		_ = windows.UnmapViewOfFile(w.dataAddr)
		w.dataAddr = 0
	}
	if w.dataHandle != 0 {
		_ = windows.CloseHandle(w.dataHandle)
		w.dataHandle = 0
	}
	w.dataSize = 0
	for i := range w.slotHeaders {
		w.slotHeaders[i] = nil
		w.slotPayloads[i] = nil
	}
}

func (w *fisheyeSharedMemWriter) allocateDataSectionLocked(width, height int, format uint8) error {
	var payloadBytes uint32
	if format == FrameFormatRGBA {
		payloadBytes = uint32(width * height * 4)
	} else {
		format = FrameFormatNV12
		payloadBytes = uint32(width * height * 3 / 2)
	}

	var offsets [fisheyeRingSlots]uint32
	var total uint32 = 0
	for i := 0; i < fisheyeRingSlots; i++ {
		offsets[i] = total
		total = alignSize32(total + fisheyeFrameHeaderSize + payloadBytes)
	}

	prevGen := w.generation
	if w.ctrl != nil && atomic.LoadUint32(&w.ctrl.Magic) == fisheyeShmMagic {
		if cg := atomic.LoadUint32(&w.ctrl.Generation); cg > prevGen {
			prevGen = cg
		}
	}
	newGen := prevGen + 1
	if newGen == 0 {
		newGen = 1
	}

	dataName := fmt.Sprintf("%s%d", fisheyeDataNamePrefix, newGen)
	dataNamePtr, err := windows.UTF16PtrFromString(dataName)
	if err != nil {
		return err
	}

	hData, err := createCrossPrivilegeFileMapping(total, dataNamePtr)
	if err != nil {
		return fmt.Errorf("CreateFileMapping(%s) failed: %w", dataName, err)
	}

	addr, err := windows.MapViewOfFile(hData, windows.FILE_MAP_WRITE|windows.FILE_MAP_READ, 0, 0, uintptr(total))
	if err != nil {
		_ = windows.CloseHandle(hData)
		return fmt.Errorf("MapViewOfFile(%s) failed: %w", dataName, err)
	}

	// Publish new data ring into control header before dropping the previous generation
	oldDataAddr := w.dataAddr
	oldDataHandle := w.dataHandle

	w.dataHandle = hData
	w.dataAddr = addr
	w.dataSize = total
	w.generation = newGen
	w.width = width
	w.height = height
	w.pixelFormat = format
	w.slotPayload = int(payloadBytes)

	for i := 0; i < fisheyeRingSlots; i++ {
		slotBase := addr + uintptr(offsets[i])
		w.slotHeaders[i] = (*fisheyeFrameSlotHeader)(unsafe.Pointer(slotBase))
		pixBase := (*byte)(unsafe.Pointer(slotBase + fisheyeFrameHeaderSize))
		w.slotPayloads[i] = unsafe.Slice(pixBase, int(payloadBytes))
	}

	atomic.StoreUint32(&w.ctrl.State, fisheyeStateStarting)
	atomic.StoreUint32(&w.ctrl.Width, uint32(width))
	atomic.StoreUint32(&w.ctrl.Height, uint32(height))
	atomic.StoreUint32(&w.ctrl.FPS, uint32(w.fps))
	atomic.StoreUint32(&w.ctrl.PixelFormat, uint32(format))
	atomic.StoreUint64(&w.ctrl.Interval100ns, uint64(10_000_000/w.fps))
	atomic.StoreUint32(&w.ctrl.WriteIdx, 0)
	atomic.StoreUint32(&w.ctrl.ReadIdx, 0)
	for i := 0; i < fisheyeRingSlots; i++ {
		atomic.StoreUint32(&w.ctrl.Offsets[i], offsets[i])
	}
	atomic.StoreUint32(&w.ctrl.SlotPayloadBytes, payloadBytes)
	atomic.StoreUint32(&w.ctrl.DataTotalBytes, total)
	atomic.StoreUint32(&w.ctrl.WriterPID, uint32(os.Getpid()))
	atomic.StoreUint64(&w.ctrl.HeartbeatTickMs, getTickCount64())
	atomic.StoreUint32(&w.ctrl.Version, fisheyeShmVersion)
	atomic.StoreUint32(&w.ctrl.Magic, fisheyeShmMagic)
	// Publish generation last so readers only map Data_<newGen> after offsets & sizes are valid
	atomic.StoreUint32(&w.ctrl.Generation, newGen)

	if oldDataAddr != 0 {
		_ = windows.UnmapViewOfFile(oldDataAddr)
	}
	if oldDataHandle != 0 {
		_ = windows.CloseHandle(oldDataHandle)
	}
	return nil
}

func (w *fisheyeSharedMemWriter) Open(width, height, fps int) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	width &= ^1
	height &= ^1
	if width < 64 || height < 64 || width > 3840 || height > 2160 {
		return fmt.Errorf("非法的虚拟摄像头分辨率: %dx%d", width, height)
	}
	if fps <= 0 {
		fps = 60
	}

	// 自动确保专属 DirectShow 滤镜 DLL 已释放并注册（HKCU 免提权，毫秒级幂等）
	_, _ = ensurePlatformDedicatedDriverReady()

	if err := w.acquireWriterLockLocked(); err != nil {
		return err
	}

	if w.ctrlHandle == 0 {
		ctrlNamePtr, err := windows.UTF16PtrFromString(fisheyeCtrlMappingName)
		if err != nil {
			return err
		}
		ctrlSize := uint32(unsafe.Sizeof(fisheyeControlHeader{}))
		hCtrl, err := createCrossPrivilegeFileMapping(ctrlSize, ctrlNamePtr)
		if err != nil {
			_ = w.closeLocked()
			return fmt.Errorf("CreateFileMapping(%s) failed: %w", fisheyeCtrlMappingName, err)
		}
		addr, err := windows.MapViewOfFile(hCtrl, windows.FILE_MAP_WRITE|windows.FILE_MAP_READ, 0, 0, uintptr(ctrlSize))
		if err != nil {
			_ = windows.CloseHandle(hCtrl)
			_ = w.closeLocked()
			return fmt.Errorf("MapViewOfFile(%s) failed: %w", fisheyeCtrlMappingName, err)
		}
		w.ctrlHandle = hCtrl
		w.ctrlAddr = addr
		w.ctrl = (*fisheyeControlHeader)(unsafe.Pointer(addr))
	}

	w.fps = fps
	initFormat := FrameFormatNV12
	if w.pixelFormat == FrameFormatRGBA {
		initFormat = FrameFormatRGBA
	}
	if err := w.allocateDataSectionLocked(width, height, initFormat); err != nil {
		_ = w.closeLocked()
		return err
	}

	_ = syncPlatformFisheyeVirtualCamConfig(width, height, fps)
	return nil
}

func (w *fisheyeSharedMemWriter) WriteFrame(payload []byte, format uint8, timestamp100ns uint64) error {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.ctrl == nil || w.dataAddr == 0 {
		return ErrWriterClosed
	}

	if format != FrameFormatNV12 && format != FrameFormatRGBA {
		return fmt.Errorf("unsupported frame format code: %d", format)
	}

	// 若像素格式动态切换（例如开启/关闭透明通道），自动轮换 generation 数据环，零转换直传
	if format != w.pixelFormat {
		if err := w.allocateDataSectionLocked(w.width, w.height, format); err != nil {
			return err
		}
	}

	if len(payload) < w.slotPayload {
		return fmt.Errorf("frame payload size mismatch: got %d, want %d (fmt=%d %dx%d)",
			len(payload), w.slotPayload, format, w.width, w.height)
	}

	inc := atomic.AddUint32(&w.ctrl.WriteIdx, 1)
	slot := int(inc % fisheyeRingSlots)

	hdr := w.slotHeaders[slot]
	hdr.Timestamp100ns = timestamp100ns
	hdr.Width = uint32(w.width)
	hdr.Height = uint32(w.height)
	hdr.PixelFormat = uint32(format)
	hdr.Seq = inc
	hdr.PayloadBytes = uint32(w.slotPayload)
	hdr.Reserved = 0

	copy(w.slotPayloads[slot], payload[:w.slotPayload])

	atomic.StoreUint64(&w.ctrl.HeartbeatTickMs, getTickCount64())
	atomic.StoreUint32(&w.ctrl.ReadIdx, inc)
	atomic.StoreUint32(&w.ctrl.State, fisheyeStateReady)
	return nil
}

func (w *fisheyeSharedMemWriter) Close() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.closeLocked()
}

func (w *fisheyeSharedMemWriter) closeLocked() error {
	if w.ctrl != nil {
		atomic.StoreUint32(&w.ctrl.State, fisheyeStateStopping)
		atomic.StoreUint64(&w.ctrl.HeartbeatTickMs, 0)
		w.ctrl = nil
	}

	w.closeDataSectionLocked()

	var firstErr error
	if w.ctrlAddr != 0 {
		if err := windows.UnmapViewOfFile(w.ctrlAddr); err != nil && firstErr == nil {
			firstErr = err
		}
		w.ctrlAddr = 0
	}
	if w.ctrlHandle != 0 {
		if err := windows.CloseHandle(w.ctrlHandle); err != nil && firstErr == nil {
			firstErr = err
		}
		w.ctrlHandle = 0
	}
	if w.lockHandle != 0 {
		if err := windows.CloseHandle(w.lockHandle); err != nil && firstErr == nil {
			firstErr = err
		}
		w.lockHandle = 0
	}
	return firstErr
}

// ReadFisheyeVirtualCamSample 从应用专属 FisheyeLensCam_Ctrl / FisheyeLensCam_Data_<gen> 共享内存读取实时帧并校验。
func ReadFisheyeVirtualCamSample(timeout time.Duration) (VerifyReport, *image.RGBA, error) {
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	deadline := time.Now().Add(timeout)

	report := VerifyReport{
		MappingName: fisheyeCtrlMappingName,
	}

	ctrlNamePtr, err := windows.UTF16PtrFromString(fisheyeCtrlMappingName)
	if err != nil {
		return report, nil, err
	}

	var (
		ctrlHandle windows.Handle
		ctrlAddr   uintptr
	)
	cleanupCtrl := func() {
		if ctrlAddr != 0 {
			_ = windows.UnmapViewOfFile(ctrlAddr)
			ctrlAddr = 0
		}
		if ctrlHandle != 0 {
			_ = windows.CloseHandle(ctrlHandle)
			ctrlHandle = 0
		}
	}
	defer cleanupCtrl()

	var lastOpenErr error
	for {
		if ctrlHandle == 0 {
			h, openErr := openFileMappingW(windows.FILE_MAP_READ, false, ctrlNamePtr)
			if openErr != nil || h == 0 {
				lastOpenErr = openErr
				if time.Now().After(deadline) {
					return report, nil, fmt.Errorf("timed out opening %s: %w", fisheyeCtrlMappingName, lastOpenErr)
				}
				time.Sleep(15 * time.Millisecond)
				continue
			}
			ctrlHandle = h
			addr, mapErr := windows.MapViewOfFile(ctrlHandle, windows.FILE_MAP_READ, 0, 0, unsafe.Sizeof(fisheyeControlHeader{}))
			if mapErr != nil {
				cleanupCtrl()
				return report, nil, fmt.Errorf("MapViewOfFile(%s) failed: %w", fisheyeCtrlMappingName, mapErr)
			}
			ctrlAddr = addr
		}

		ctrl := (*fisheyeControlHeader)(unsafe.Pointer(ctrlAddr))
		magic := atomic.LoadUint32(&ctrl.Magic)
		state := atomic.LoadUint32(&ctrl.State)
		gen := atomic.LoadUint32(&ctrl.Generation)
		report.State = state
		if magic == fisheyeShmMagic && state == fisheyeStateReady && gen > 0 {
			break
		}
		if time.Now().After(deadline) {
			return report, nil, fmt.Errorf("timed out waiting for %s READY state (magic=0x%x state=%d gen=%d)",
				fisheyeCtrlMappingName, magic, state, gen)
		}
		time.Sleep(10 * time.Millisecond)
	}

	ctrl := (*fisheyeControlHeader)(unsafe.Pointer(ctrlAddr))
	gen := atomic.LoadUint32(&ctrl.Generation)
	cx := int(atomic.LoadUint32(&ctrl.Width))
	cy := int(atomic.LoadUint32(&ctrl.Height))
	interval := atomic.LoadUint64(&ctrl.Interval100ns)
	pixFmt := uint8(atomic.LoadUint32(&ctrl.PixelFormat))
	dataTotal := atomic.LoadUint32(&ctrl.DataTotalBytes)
	offsets := [3]uint32{
		atomic.LoadUint32(&ctrl.Offsets[0]),
		atomic.LoadUint32(&ctrl.Offsets[1]),
		atomic.LoadUint32(&ctrl.Offsets[2]),
	}

	report.MappingName = fmt.Sprintf("%s (gen=%d)", fisheyeCtrlMappingName, gen)
	report.Width = cx
	report.Height = cy
	report.Interval100ns = interval
	report.Offsets = offsets
	if interval > 0 {
		report.TargetFPS = 10_000_000.0 / float64(interval)
	}

	// 观察约 150ms 内 WriteIdx 推进
	initialWriteIdx := atomic.LoadUint32(&ctrl.WriteIdx)
	report.InitialWriteIdx = initialWriteIdx
	obsStart := time.Now()
	for {
		time.Sleep(10 * time.Millisecond)
		curWriteIdx := atomic.LoadUint32(&ctrl.WriteIdx)
		if time.Since(obsStart) >= obsSampleObservationWindow && curWriteIdx != initialWriteIdx {
			break
		}
		if time.Now().After(deadline) {
			break
		}
	}
	obsElapsed := time.Since(obsStart)
	finalWriteIdx := atomic.LoadUint32(&ctrl.WriteIdx)
	finalState := atomic.LoadUint32(&ctrl.State)
	genNow := atomic.LoadUint32(&ctrl.Generation)
	framesAdvanced := finalWriteIdx - initialWriteIdx

	report.State = finalState
	report.FinalWriteIdx = finalWriteIdx
	report.FramesAdvanced = framesAdvanced
	report.ObservationMs = float64(obsElapsed.Microseconds()) / 1000.0
	if obsElapsed > 0 {
		report.ObservedFPS = float64(framesAdvanced) / obsElapsed.Seconds()
	}

	// 重新读取最新 generation 对应的数据段
	if genNow != gen {
		gen = genNow
		cx = int(atomic.LoadUint32(&ctrl.Width))
		cy = int(atomic.LoadUint32(&ctrl.Height))
		pixFmt = uint8(atomic.LoadUint32(&ctrl.PixelFormat))
		dataTotal = atomic.LoadUint32(&ctrl.DataTotalBytes)
		offsets = [3]uint32{
			atomic.LoadUint32(&ctrl.Offsets[0]),
			atomic.LoadUint32(&ctrl.Offsets[1]),
			atomic.LoadUint32(&ctrl.Offsets[2]),
		}
		report.Width = cx
		report.Height = cy
		report.Offsets = offsets
	}

	dataName := fmt.Sprintf("%s%d", fisheyeDataNamePrefix, gen)
	dataNamePtr, err := windows.UTF16PtrFromString(dataName)
	if err != nil {
		return report, nil, err
	}
	hData, err := openFileMappingW(windows.FILE_MAP_READ, false, dataNamePtr)
	if err != nil || hData == 0 {
		return report, nil, fmt.Errorf("OpenFileMapping(%s) failed: %w", dataName, err)
	}
	defer windows.CloseHandle(hData)

	dataAddr, err := windows.MapViewOfFile(hData, windows.FILE_MAP_READ, 0, 0, uintptr(dataTotal))
	if err != nil {
		return report, nil, fmt.Errorf("MapViewOfFile(%s) failed: %w", dataName, err)
	}
	defer windows.UnmapViewOfFile(dataAddr)

	readIdx := atomic.LoadUint32(&ctrl.ReadIdx)
	slot := int(readIdx % fisheyeRingSlots)
	slotOffset := offsets[slot]
	slotBase := dataAddr + uintptr(slotOffset)
	slotHdr := (*fisheyeFrameSlotHeader)(unsafe.Pointer(slotBase))

	payBytes := int(slotHdr.PayloadBytes)
	if payBytes <= 0 || uintptr(slotOffset)+fisheyeFrameHeaderSize+uintptr(payBytes) > uintptr(dataTotal) {
		return report, nil, fmt.Errorf("invalid slot payload size %d (slotOffset=%d total=%d)", payBytes, slotOffset, dataTotal)
	}

	rawBuf := make([]byte, payBytes)
	srcSlice := unsafe.Slice((*byte)(unsafe.Pointer(slotBase+fisheyeFrameHeaderSize)), payBytes)
	copy(rawBuf, srcSlice)

	report.ReadIdx = readIdx
	report.SlotIndex = slot
	report.SlotOffset = slotOffset
	report.Timestamp100ns = slotHdr.Timestamp100ns
	srcW := int(slotHdr.Width)
	srcH := int(slotHdr.Height)
	srcFmt := uint8(slotHdr.PixelFormat)
	if srcW > 0 && srcH > 0 {
		cx, cy = srcW, srcH
		report.Width, report.Height = cx, cy
	}
	if srcFmt == FrameFormatNV12 || srcFmt == FrameFormatRGBA {
		pixFmt = srcFmt
	}

	var rgbaImg *image.RGBA
	if pixFmt == FrameFormatRGBA {
		rgbaImg = image.NewRGBA(image.Rect(0, 0, cx, cy))
		copy(rgbaImg.Pix, rawBuf[:cx*cy*4])
	} else {
		rgbaImg, err = ConvertNV12ToRGBABT709(rawBuf, cx, cy)
		if err != nil {
			return report, nil, err
		}
	}

	nonBlack, centerLuma, cornerSideLuma, rimLuma := ComputeFrameStats(rgbaImg)
	report.NonBlackRatio = nonBlack
	report.CenterMeanLuma = centerLuma
	report.CornerSideMeanLuma = cornerSideLuma
	report.RimMeanLuma = rimLuma
	report.LiveStreamValid = finalState == fisheyeStateReady && framesAdvanced > 0 && nonBlack > 0.005

	if finalState != fisheyeStateReady {
		return report, rgbaImg, fmt.Errorf("%s left READY state during observation (state=%d)", fisheyeCtrlMappingName, finalState)
	}
	if framesAdvanced == 0 {
		return report, rgbaImg, fmt.Errorf("%s WriteIdx did not advance (stuck at %d over %.1fms)", fisheyeCtrlMappingName, initialWriteIdx, report.ObservationMs)
	}
	if !report.LiveStreamValid {
		return report, rgbaImg, fmt.Errorf("%s frame appeared blank (nonBlackRatio=%.4f)", fisheyeCtrlMappingName, report.NonBlackRatio)
	}
	return report, rgbaImg, nil
}
