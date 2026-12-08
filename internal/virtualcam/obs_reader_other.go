//go:build !windows

package virtualcam

import (
	"errors"
	"image"
	"time"
)

// AcquireOBSTestLock 在非 Windows 平台上为空操作。
func AcquireOBSTestLock(_ time.Duration) (func(), error) {
	return func() {}, nil
}

// AcquireFisheyeTestLock 在非 Windows 平台上为空操作。
func AcquireFisheyeTestLock(_ time.Duration) (func(), error) {
	return func() {}, nil
}

// ReadOBSVirtualCamSample 仅在支持 Win32 命名共享内存的 Windows 主机上可用。
func ReadOBSVirtualCamSample(_ time.Duration) (VerifyReport, *image.RGBA, error) {
	return VerifyReport{MappingName: "OBSVirtualCamVideo"}, nil, errors.New("OBSVirtualCamVideo 共享内存校验仅支持 Windows 平台")
}

// ReadFisheyeVirtualCamSample 仅在 Windows 主机上可用。
func ReadFisheyeVirtualCamSample(_ time.Duration) (VerifyReport, *image.RGBA, error) {
	return VerifyReport{MappingName: "FisheyeLensCam_Ctrl"}, nil, errors.New("FisheyeLensCam 共享内存校验仅支持 Windows 平台")
}
