package service

import (
	"runtime"
	"time"

	"fisheye_lens/internal/frameserver"
	"fisheye_lens/internal/media"
	"fisheye_lens/internal/model"
	"fisheye_lens/internal/virtualcam"
)

// DeviceService 负责探测本机采集设备、硬件编解码器与虚拟摄像头驱动状态，
// 并向前端暴露高速二进制视频帧接入端点信息与轻量级实时设备快照。
type DeviceService struct {
	hub             *frameserver.Hub
	activeBackendFn func() string
}

func NewDeviceService(hub *frameserver.Hub, activeBackendFn ...func() string) *DeviceService {
	var fn func() string
	if len(activeBackendFn) > 0 {
		fn = activeBackendFn[0]
	}
	return &DeviceService{
		hub:             hub,
		activeBackendFn: fn,
	}
}

func (d *DeviceService) activeBackend() string {
	if d.activeBackendFn == nil {
		return ""
	}
	return d.activeBackendFn()
}

// ProbeVideoDevices 快速探测当前在线的物理摄像头、用户态 DirectShow 虚拟摄像头与驱动注册/占用状态。
// 该接口不启动 FFmpeg 子进程，可在毫秒级完成，供前端设备热插拔与定时巡检调用。
func (d *DeviceService) ProbeVideoDevices() model.VideoDeviceSnapshot {
	return model.VideoDeviceSnapshot{
		DirectShowDevices: media.ProbeNativeVideoDevices(),
		VirtualCamDrivers: virtualcam.ProbeDriversWithActiveBackend(d.activeBackend()),
		ProbedAt:          time.Now().UTC().Format(time.RFC3339),
	}
}

func (d *DeviceService) GetSystemCapabilities() model.SystemCapabilities {
	ffmpegPath, ffmpegOK, encoders, hwAccels, dshowDevices := media.ProbeEncodersAndDevices()

	var wsURL, bridgeURL, token string
	if d.hub != nil {
		wsURL = d.hub.WSURL()
		bridgeURL = d.hub.BridgeURL()
		token = d.hub.Token()
	}

	return model.SystemCapabilities{
		OS:                   runtime.GOOS,
		FFmpegAvailable:      ffmpegOK,
		FFmpegPath:           ffmpegPath,
		AvailableEncoders:    encoders,
		AvailableHwAccels:    hwAccels,
		DirectShowDevices:    dshowDevices,
		VirtualCamDrivers:    virtualcam.ProbeDriversWithActiveBackend(d.activeBackend()),
		FrameStreamWSURL:     wsURL,
		FrameStreamBridgeURL: bridgeURL,
		FrameStreamHTTP:      "/api/frames/push",
		FrameStreamToken:     token,
	}
}
