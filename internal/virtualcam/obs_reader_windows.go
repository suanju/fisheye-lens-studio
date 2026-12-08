//go:build windows

package virtualcam

import (
	"fmt"
	"image"
	"runtime"
	"sync/atomic"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	obsSampleObservationWindow = 150 * time.Millisecond
	obsTestMutexName           = `Local\FisheyeLensOBSVirtualCamTestMutex`
	fisheyeTestMutexName       = `Local\FisheyeLensDedicatedCamTestMutex`
)

// AcquireFisheyeTestLock 串行化并发访问全局 FisheyeLensCam_Ctrl / Writer.lock 的 Go 测试进程。
func AcquireFisheyeTestLock(timeout time.Duration) (func(), error) {
	return acquireNamedTestLock(fisheyeTestMutexName, timeout)
}

// AcquireOBSTestLock 串行化并发访问全局 OBSVirtualCamVideo Win32 共享内存映射的 Go 测试进程。
func AcquireOBSTestLock(timeout time.Duration) (func(), error) {
	return acquireNamedTestLock(obsTestMutexName, timeout)
}

func acquireNamedTestLock(mutexName string, timeout time.Duration) (func(), error) {
	runtime.LockOSThread()
	namePtr, err := windows.UTF16PtrFromString(mutexName)
	if err != nil {
		runtime.UnlockOSThread()
		return nil, err
	}
	h, err := windows.CreateMutex(nil, false, namePtr)
	if h == 0 {
		runtime.UnlockOSThread()
		return nil, fmt.Errorf("CreateMutex(%s) failed: %w", mutexName, err)
	}
	ms := uint32(timeout.Milliseconds())
	if timeout <= 0 {
		ms = 15000
	}
	ev, waitErr := windows.WaitForSingleObject(h, ms)
	if waitErr != nil || (ev != windows.WAIT_OBJECT_0 && ev != windows.WAIT_ABANDONED) {
		_ = windows.CloseHandle(h)
		runtime.UnlockOSThread()
		return nil, fmt.Errorf("timed out waiting for %s (event=%d err=%v)", mutexName, ev, waitErr)
	}
	return func() {
		_ = windows.ReleaseMutex(h)
		_ = windows.CloseHandle(h)
		runtime.UnlockOSThread()
	}, nil
}

// ReadOBSVirtualCamSample 以只读方式打开 OBSVirtualCamVideo 共享内存，
// 在 timeout 时间内等待队列达到 State == 2（SHARED_QUEUE_STATE_READY），校验约 150ms 观察窗口内
// WriteIdx 正常推进，随后解码最新完成的 NV12 帧槽（Offsets[ReadIdx%3]+32）并统计鱼眼亮度特征。
func ReadOBSVirtualCamSample(timeout time.Duration) (VerifyReport, *image.RGBA, error) {
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	deadline := time.Now().Add(timeout)

	report := VerifyReport{
		MappingName: obsVideoMappingName,
	}

	namePtr, err := windows.UTF16PtrFromString(obsVideoMappingName)
	if err != nil {
		return report, nil, err
	}

	var (
		handle     windows.Handle
		viewAddr   uintptr
		regionSize uintptr
	)

	cleanupMapping := func() {
		if viewAddr != 0 {
			_ = windows.UnmapViewOfFile(viewAddr)
			viewAddr = 0
		}
		if handle != 0 {
			_ = windows.CloseHandle(handle)
			handle = 0
		}
	}
	defer cleanupMapping()

	// 阶段 1：等待 OBSVirtualCamVideo 共享内存映射就绪并进入 SHARED_QUEUE_STATE_READY (2)。
	var lastOpenErr error
	for {
		if handle == 0 {
			h, openErr := openFileMappingW(windows.FILE_MAP_READ, false, namePtr)
			if openErr != nil || h == 0 {
				lastOpenErr = openErr
				if time.Now().After(deadline) {
					return report, nil, fmt.Errorf("timed out opening %s shared memory: %w", obsVideoMappingName, lastOpenErr)
				}
				time.Sleep(15 * time.Millisecond)
				continue
			}
			handle = h

			addr, mapErr := windows.MapViewOfFile(handle, windows.FILE_MAP_READ, 0, 0, 0)
			if mapErr != nil {
				cleanupMapping()
				return report, nil, fmt.Errorf("MapViewOfFile(%s) failed: %w", obsVideoMappingName, mapErr)
			}
			viewAddr = addr

			var mbi windows.MemoryBasicInformation
			if qErr := windows.VirtualQuery(viewAddr, &mbi, unsafe.Sizeof(mbi)); qErr != nil {
				return report, nil, fmt.Errorf("VirtualQuery(%s) failed: %w", obsVideoMappingName, qErr)
			}
			regionSize = mbi.RegionSize
			if regionSize < unsafe.Sizeof(obsQueueHeader{}) {
				return report, nil, fmt.Errorf("%s region too small for obsQueueHeader: %d bytes", obsVideoMappingName, regionSize)
			}
		}

		hdr := (*obsQueueHeader)(unsafe.Pointer(viewAddr))
		state := atomic.LoadUint32(&hdr.State)
		report.State = state

		if state == sharedQueueStateReady {
			break
		}
		if state == sharedQueueStateStopping {
			// 写入端可能正在动态切换分辨率并重建共享内存映射
			cleanupMapping()
		}
		if time.Now().After(deadline) {
			return report, nil, fmt.Errorf("timed out waiting for %s READY state (current state=%d)", obsVideoMappingName, state)
		}
		time.Sleep(10 * time.Millisecond)
	}

	hdr := (*obsQueueHeader)(unsafe.Pointer(viewAddr))
	cx := int(atomic.LoadUint32(&hdr.Cx))
	cy := int(atomic.LoadUint32(&hdr.Cy))
	interval := atomic.LoadUint64(&hdr.Interval)
	offsets := [3]uint32{
		atomic.LoadUint32(&hdr.Offsets[0]),
		atomic.LoadUint32(&hdr.Offsets[1]),
		atomic.LoadUint32(&hdr.Offsets[2]),
	}

	report.Width = cx
	report.Height = cy
	report.Interval100ns = interval
	report.Offsets = offsets
	if interval > 0 {
		report.TargetFPS = 10_000_000.0 / float64(interval)
	}

	if cx < 64 || cy < 64 || (cx&1) != 0 || (cy&1) != 0 {
		return report, nil, fmt.Errorf("invalid %s header dimensions: %dx%d", obsVideoMappingName, cx, cy)
	}

	frameSize := cx * cy * 3 / 2
	for i, off := range offsets {
		end := uintptr(off) + obsFrameHeaderSize + uintptr(frameSize)
		if uintptr(off) < unsafe.Sizeof(obsQueueHeader{}) || end > regionSize {
			return report, nil, fmt.Errorf("slot %d offset %d (end %d) exceeds mapped region size %d", i, off, end, regionSize)
		}
	}

	// 阶段 2：在约 150ms 观察窗口内监测 WriteIdx 实时推进情况。
	initialWriteIdx := atomic.LoadUint32(&hdr.WriteIdx)
	report.InitialWriteIdx = initialWriteIdx
	obsStart := time.Now()

	for {
		time.Sleep(10 * time.Millisecond)
		curWriteIdx := atomic.LoadUint32(&hdr.WriteIdx)
		elapsed := time.Since(obsStart)
		if elapsed >= obsSampleObservationWindow && curWriteIdx != initialWriteIdx {
			break
		}
		if time.Now().After(deadline) {
			break
		}
	}

	obsElapsed := time.Since(obsStart)
	finalWriteIdx := atomic.LoadUint32(&hdr.WriteIdx)
	finalState := atomic.LoadUint32(&hdr.State)
	framesAdvanced := finalWriteIdx - initialWriteIdx

	report.State = finalState
	report.FinalWriteIdx = finalWriteIdx
	report.FramesAdvanced = framesAdvanced
	report.ObservationMs = float64(obsElapsed.Microseconds()) / 1000.0
	if obsElapsed > 0 {
		report.ObservedFPS = float64(framesAdvanced) / obsElapsed.Seconds()
	}

	// 阶段 3：读取 Offsets[ReadIdx%3] + 32 处最新完成的 NV12 帧（+0 处为 100ns 时间戳）。
	nv12Buf := make([]byte, frameSize)
	var readIdx uint32
	var slot int
	var slotOffset uint32
	var ts100ns uint64

	for attempt := 0; attempt < 2; attempt++ {
		readIdx = atomic.LoadUint32(&hdr.ReadIdx)
		slot = int(readIdx % 3)
		slotOffset = offsets[slot]
		slotBase := viewAddr + uintptr(slotOffset)

		ts100ns = atomic.LoadUint64((*uint64)(unsafe.Pointer(slotBase)))
		srcSlice := unsafe.Slice((*byte)(unsafe.Pointer(slotBase+obsFrameHeaderSize)), frameSize)
		copy(nv12Buf, srcSlice)

		// 防止拷贝过程中写入端绕回覆盖全部 3 个环形缓冲槽
		if atomic.LoadUint32(&hdr.WriteIdx)-readIdx < 3 {
			break
		}
	}

	report.ReadIdx = readIdx
	report.SlotIndex = slot
	report.SlotOffset = slotOffset
	report.Timestamp100ns = ts100ns

	// 在执行 CPU 色彩解码与像素统计前尽快解除共享内存映射
	cleanupMapping()

	rgbaImg, err := ConvertNV12ToRGBABT709(nv12Buf, cx, cy)
	if err != nil {
		return report, nil, err
	}

	nonBlack, centerLuma, cornerSideLuma, rimLuma := ComputeFrameStats(rgbaImg)
	report.NonBlackRatio = nonBlack
	report.CenterMeanLuma = centerLuma
	report.CornerSideMeanLuma = cornerSideLuma
	report.RimMeanLuma = rimLuma
	report.LiveStreamValid = finalState == sharedQueueStateReady && framesAdvanced > 0 && nonBlack > 0.005

	if finalState != sharedQueueStateReady {
		return report, rgbaImg, fmt.Errorf("%s left READY state during observation (state=%d)", obsVideoMappingName, finalState)
	}
	if framesAdvanced == 0 {
		return report, rgbaImg, fmt.Errorf("%s WriteIdx did not advance (stuck at %d over %.1fms)", obsVideoMappingName, initialWriteIdx, report.ObservationMs)
	}
	if !report.LiveStreamValid {
		return report, rgbaImg, fmt.Errorf("%s frame appeared blank (nonBlackRatio=%.4f)", obsVideoMappingName, report.NonBlackRatio)
	}

	return report, rgbaImg, nil
}
