//go:build windows

package virtualcam

import (
	"sync"
	"syscall"

	"golang.org/x/sys/windows"
)

var (
	modWinmm            = windows.NewLazySystemDLL("winmm.dll")
	procTimeBeginPeriod = modWinmm.NewProc("timeBeginPeriod")
	procTimeEndPeriod   = modWinmm.NewProc("timeEndPeriod")

	highResTimerMu    sync.Mutex
	highResTimerCount int
)

// BeginHighResTimer 将 Windows 系统多媒体定时器分辨率提升至 1ms，
// 防止 60 FPS 虚拟摄像头推流在后台受默认 15.625ms 系统时钟切片影响产生帧率腰斩与抖动。
func BeginHighResTimer() {
	highResTimerMu.Lock()
	defer highResTimerMu.Unlock()
	if highResTimerCount == 0 {
		_, _, _ = syscall.SyscallN(procTimeBeginPeriod.Addr(), 1)
	}
	highResTimerCount++
}

// EndHighResTimer 与 BeginHighResTimer 配对释放 1ms 系统定时器请求。
func EndHighResTimer() {
	highResTimerMu.Lock()
	defer highResTimerMu.Unlock()
	if highResTimerCount <= 0 {
		return
	}
	highResTimerCount--
	if highResTimerCount == 0 {
		_, _, _ = syscall.SyscallN(procTimeEndPeriod.Addr(), 1)
	}
}
