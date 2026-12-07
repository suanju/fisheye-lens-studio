//go:build !windows

package media

import "fisheye_lens/internal/model"

func probeNativeVideoDevices() []model.DirectShowDevice {
	return nil
}
