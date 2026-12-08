//go:build !windows

package virtualcam

import (
	"errors"

	"fisheye_lens/internal/model"
)

type stubWriter struct {
	backend string
}

func newFisheyeSharedMemWriter() Writer { return &stubWriter{backend: BackendFisheyeDedicated} }
func newOBSSharedMemWriter() Writer     { return &stubWriter{backend: BackendOBSSharedMem} }
func newUnityCaptureWriter(_ int) Writer { return &stubWriter{backend: BackendUnityCapture} }

func (s *stubWriter) Backend() string    { return s.backend }
func (s *stubWriter) DeviceName() string { return "当前平台不支持虚拟摄像头" }
func (s *stubWriter) Open(_, _, _ int) error {
	return errors.New("Windows DirectShow 共享内存虚拟摄像头仅支持 Windows 平台")
}
func (s *stubWriter) WriteFrame(_ []byte, _ uint8, _ uint64) error {
	return errors.New("虚拟摄像头尚未打开")
}
func (s *stubWriter) Close() error { return nil }

func isOBSSharedMemActive() bool {
	return false
}

func isFisheyeSharedMemOccupiedExternally() bool {
	return false
}

func ensurePlatformDedicatedDriverReady() (string, error) {
	return "", errors.New("Windows DirectShow 专属虚拟摄像头仅支持 Windows 平台")
}

func probePlatformDrivers() []model.VirtualCamDriverStatus {
	return nil
}

func registerPlatformDriverDLL(_ string) error {
	return errors.New("DirectShow 滤镜 DLL 注册仅支持 Windows 平台")
}

func isPlatformProcessElevated() bool {
	return false
}

func syncPlatformOBSVirtualCamConfig(_, _, _ int) error {
	return nil
}

func syncPlatformFisheyeVirtualCamConfig(_, _, _ int) error {
	return nil
}

func BeginHighResTimer() {}
func EndHighResTimer()   {}
