package service

import (
	"runtime"

	"fisheye_lens/internal/frameserver"
	"fisheye_lens/internal/media"
	"fisheye_lens/internal/model"
	"fisheye_lens/internal/virtualcam"
)

// DeviceService 负责探测本机采集设备、硬件编解码器与虚拟摄像头驱动状态，
// 并向前端暴露高速二进制视频帧接入端点信息。
type DeviceService struct {
	hub *frameserver.Hub
}

func NewDeviceService(hub *frameserver.Hub) *DeviceService {
	return &DeviceService{hub: hub}
}

func (d *DeviceService) GetSystemCapabilities() model.SystemCapabilities {
	ffmpegPath, ffmpegOK, encoders, hwAccels, dshowDevices := media.ProbeEncodersAndDevices()

	var wsURL, token string
	if d.hub != nil {
		wsURL = d.hub.WSURL()
		token = d.hub.Token()
	}

	return model.SystemCapabilities{
		OS:                runtime.GOOS,
		FFmpegAvailable:   ffmpegOK,
		FFmpegPath:        ffmpegPath,
		AvailableEncoders: encoders,
		AvailableHwAccels: hwAccels,
		DirectShowDevices: dshowDevices,
		VirtualCamDrivers: virtualcam.ProbeDrivers(),
		FrameStreamWSURL:  wsURL,
		FrameStreamHTTP:   "/api/frames/push",
		FrameStreamToken:  token,
	}
}
