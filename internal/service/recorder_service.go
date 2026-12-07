package service

import (
	"fisheye_lens/internal/frameserver"
	"fisheye_lens/internal/media"
	"fisheye_lens/internal/model"
	"fisheye_lens/internal/virtualcam"
)

// RecorderService 对外提供 OBS 风格的本地硬件/软件视频录制控制接口。
type RecorderService struct {
	recorder *media.Recorder
}

func NewRecorderService(hub *frameserver.Hub, recorder *media.Recorder) *RecorderService {
	svc := &RecorderService{recorder: recorder}
	if hub != nil && recorder != nil {
		hub.AddConsumer(func(_, _ int, format uint8, _ uint32, payload []byte, _ uint64) {
			recorder.PushFrame(payload, format)
		})
	}
	return svc
}

func (r *RecorderService) StartRecording(videoCfg model.VideoOutputConfig, encCfg model.EncoderRecordConfig) (string, error) {
	fmtCode := virtualcam.FrameFormatNV12
	if videoCfg.PixelFormat == "rgba" {
		fmtCode = virtualcam.FrameFormatRGBA
	}
	return r.recorder.Start(videoCfg, encCfg, fmtCode)
}

func (r *RecorderService) StopRecording() (string, error) {
	return r.recorder.Stop()
}

func (r *RecorderService) ServiceShutdown() error {
	_, err := r.recorder.Stop()
	return err
}
