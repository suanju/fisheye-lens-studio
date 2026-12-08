//go:build windows

package virtualcam

import (
	"errors"
	"fmt"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	unityMaxSharedImageSize = 3840 * 2160 * 4 * 2 // 4K RGBA FP16 最大共享缓冲上限
	unityFormatUInt8        = 0
	unityResizeLinear       = 1
	unityMirrorDisabled     = 0
)

// unitySharedMemHeader 与 schellingb/UnityCapture/Source/shared.inl 中的 SharedMemHeader 结构一致。
type unitySharedMemHeader struct {
	MaxSize    uint32
	Width      int32
	Height     int32
	Stride     int32
	Format     int32
	ResizeMode int32
	MirrorMode int32
	Timeout    int32
}

type unityCaptureWriter struct {
	mu          sync.Mutex
	opened      bool
	capNum      int
	width       int
	height      int
	hMutex      windows.Handle
	hWantEvent  windows.Handle
	hSentEvent  windows.Handle
	hSharedFile windows.Handle
	viewAddr    uintptr
	header      *unitySharedMemHeader
	dataSlice   []byte
	scratchRGBA []byte
}

func newUnityCaptureWriter(capNum int) Writer {
	return &unityCaptureWriter{capNum: capNum}
}

func (u *unityCaptureWriter) Backend() string {
	return BackendUnityCapture
}

func (u *unityCaptureWriter) DeviceName() string {
	if u.capNum == 0 {
		return "Unity Video Capture"
	}
	return fmt.Sprintf("Unity Video Capture #%d", u.capNum+1)
}

func (u *unityCaptureWriter) ipcNames() (mutexName, wantName, sentName, dataName string) {
	suffix := ""
	if u.capNum > 0 {
		suffix = string(rune('0' + u.capNum))
	}
	return "UnityCapture_Mutx" + suffix,
		"UnityCapture_Want" + suffix,
		"UnityCapture_Sent" + suffix,
		"UnityCapture_Data" + suffix
}

func (u *unityCaptureWriter) Open(width, height, fps int) error {
	u.mu.Lock()
	defer u.mu.Unlock()

	if width < 64 || height < 64 {
		return fmt.Errorf("invalid dimensions: %dx%d", width, height)
	}
	u.width = width
	u.height = height
	// 预创建 UnityCapture 共享内存映射，确保推流端与下游采集端以任意顺序启动均可握手成功。
	if err := u.ensureMappedLocked(); err != nil {
		return err
	}
	u.opened = true
	return nil
}

func (u *unityCaptureWriter) ensureMappedLocked() error {
	if u.viewAddr != 0 {
		return nil
	}

	mutexName, wantName, sentName, dataName := u.ipcNames()
	mutexPtr, _ := windows.UTF16PtrFromString(mutexName)
	wantPtr, _ := windows.UTF16PtrFromString(wantName)
	sentPtr, _ := windows.UTF16PtrFromString(sentName)
	dataPtr, _ := windows.UTF16PtrFromString(dataName)

	hMutex, err := windows.CreateMutex(nil, false, mutexPtr)
	if err != nil {
		return fmt.Errorf("CreateMutex(%s) failed: %w", mutexName, err)
	}

	hWant, err := windows.CreateEvent(nil, 0, 0, wantPtr)
	if err != nil {
		_ = windows.CloseHandle(hMutex)
		return fmt.Errorf("CreateEvent(%s) failed: %w", wantName, err)
	}

	hSent, err := windows.CreateEvent(nil, 0, 0, sentPtr)
	if err != nil {
		_ = windows.CloseHandle(hWant)
		_ = windows.CloseHandle(hMutex)
		return fmt.Errorf("CreateEvent(%s) failed: %w", sentName, err)
	}

	totalBytes := uint32(unsafe.Sizeof(unitySharedMemHeader{})) + unityMaxSharedImageSize
	hFile, err := windows.CreateFileMapping(
		windows.InvalidHandle,
		nil,
		windows.PAGE_READWRITE,
		0,
		totalBytes,
		dataPtr,
	)
	if err != nil {
		_ = windows.CloseHandle(hSent)
		_ = windows.CloseHandle(hWant)
		_ = windows.CloseHandle(hMutex)
		return fmt.Errorf("CreateFileMapping(%s) failed: %w", dataName, err)
	}

	addr, err := windows.MapViewOfFile(hFile, windows.FILE_MAP_WRITE|windows.FILE_MAP_READ, 0, 0, uintptr(totalBytes))
	if err != nil {
		_ = windows.CloseHandle(hFile)
		_ = windows.CloseHandle(hSent)
		_ = windows.CloseHandle(hWant)
		_ = windows.CloseHandle(hMutex)
		return fmt.Errorf("MapViewOfFile(%s) failed: %w", dataName, err)
	}

	hdr := (*unitySharedMemHeader)(unsafe.Pointer(addr))
	if hdr.MaxSize == 0 {
		hdr.MaxSize = unityMaxSharedImageSize
	}

	dataOffset := addr + unsafe.Sizeof(unitySharedMemHeader{})
	u.hMutex = hMutex
	u.hWantEvent = hWant
	u.hSentEvent = hSent
	u.hSharedFile = hFile
	u.viewAddr = addr
	u.header = hdr
	u.dataSlice = unsafe.Slice((*byte)(unsafe.Pointer(dataOffset)), unityMaxSharedImageSize)
	return nil
}

func (u *unityCaptureWriter) WriteFrame(payload []byte, format uint8, _ uint64) error {
	u.mu.Lock()
	defer u.mu.Unlock()

	if !u.opened || u.viewAddr == 0 || u.header == nil {
		return ErrWriterClosed
	}

	neededRGBA := u.width * u.height * 4
	if neededRGBA > len(u.dataSlice) {
		return errors.New("frame exceeds UnityCapture 4K buffer limit")
	}

	var rgbaData []byte
	switch format {
	case FrameFormatRGBA:
		if len(payload) < neededRGBA {
			return fmt.Errorf("rgba payload too short: got %d, want %d", len(payload), neededRGBA)
		}
		rgbaData = payload[:neededRGBA]
	case FrameFormatNV12:
		if len(u.scratchRGBA) != neededRGBA {
			u.scratchRGBA = make([]byte, neededRGBA)
		}
		convertNV12ToRGBA(payload, u.width, u.height, u.scratchRGBA)
		rgbaData = u.scratchRGBA
	default:
		return fmt.Errorf("unsupported frame format: %d", format)
	}

	_, _ = windows.WaitForSingleObject(u.hMutex, 50)
	u.header.Width = int32(u.width)
	u.header.Height = int32(u.height)
	u.header.Stride = int32(u.width)
	u.header.Format = unityFormatUInt8
	u.header.ResizeMode = unityResizeLinear
	u.header.MirrorMode = unityMirrorDisabled
	u.header.Timeout = 1000

	// UnityCapture DirectShow DIB 布局默认期望自下而上的像素行序
	rowBytes := u.width * 4
	for y := 0; y < u.height; y++ {
		srcOff := y * rowBytes
		dstOff := (u.height - 1 - y) * rowBytes
		copy(u.dataSlice[dstOff:dstOff+rowBytes], rgbaData[srcOff:srcOff+rowBytes])
	}

	_ = releaseMutex(u.hMutex)
	_ = windows.SetEvent(u.hSentEvent)
	return nil
}

func (u *unityCaptureWriter) Close() error {
	u.mu.Lock()
	defer u.mu.Unlock()

	u.opened = false
	if u.viewAddr != 0 {
		_ = windows.UnmapViewOfFile(u.viewAddr)
		u.viewAddr = 0
	}
	for _, h := range []*windows.Handle{&u.hSharedFile, &u.hSentEvent, &u.hWantEvent, &u.hMutex} {
		if *h != 0 {
			_ = windows.CloseHandle(*h)
			*h = 0
		}
	}
	u.header = nil
	u.dataSlice = nil
	return nil
}

var procReleaseMutex = modKernel32.NewProc("ReleaseMutex")

func releaseMutex(h windows.Handle) error {
	r0, _, err := syscall.SyscallN(procReleaseMutex.Addr(), uintptr(h))
	if r0 == 0 {
		return err
	}
	return nil
}

func convertNV12ToRGBA(nv12 []byte, width, height int, dst []byte) {
	ySize := width * height
	if len(nv12) < ySize*3/2 || len(dst) < ySize*4 {
		return
	}
	uvBase := nv12[ySize:]
	for y := 0; y < height; y++ {
		yRow := y * width
		uvRow := (y / 2) * width
		rgbaRow := y * width * 4
		for x := 0; x < width; x++ {
			c := int(nv12[yRow+x]) - 16
			if c < 0 {
				c = 0
			}
			d := int(uvBase[uvRow+(x&^1)]) - 128
			e := int(uvBase[uvRow+(x&^1)+1]) - 128

			r := (298*c + 459*e + 128) >> 8
			g := (298*c - 55*d - 136*e + 128) >> 8
			b := (298*c + 541*d + 128) >> 8
			if r < 0 {
				r = 0
			} else if r > 255 {
				r = 255
			}
			if g < 0 {
				g = 0
			} else if g > 255 {
				g = 255
			}
			if b < 0 {
				b = 0
			} else if b > 255 {
				b = 255
			}
			off := rgbaRow + x*4
			dst[off] = byte(r)
			dst[off+1] = byte(g)
			dst[off+2] = byte(b)
			dst[off+3] = 255
		}
	}
}
