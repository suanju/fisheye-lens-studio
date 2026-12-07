package service

import (
	"context"
	"sync"

	"fisheye_lens/internal/frameserver"
	"fisheye_lens/internal/media"
	"fisheye_lens/internal/model"
	"fisheye_lens/internal/virtualcam"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// VirtualCamService 负责管理 Windows DirectShow 虚拟摄像头生命周期与实时遥测数据。
type VirtualCamService struct {
	mu        sync.RWMutex
	hub       *frameserver.Hub
	recorder  *media.Recorder
	writer    virtualcam.Writer
	videoCfg  model.VideoOutputConfig
	active    bool
	lastError string
}

func NewVirtualCamService(hub *frameserver.Hub, recorder *media.Recorder) *VirtualCamService {
	svc := &VirtualCamService{
		hub:      hub,
		recorder: recorder,
		videoCfg: model.DefaultVideoOutputConfig(),
	}
	if hub != nil {
		hub.AddConsumer(svc.onFramePacket)
	}
	return svc
}

func (s *VirtualCamService) ServiceShutdown() error {
	return s.Stop()
}

func (s *VirtualCamService) ServiceStartup(_ context.Context, _ application.ServiceOptions) error {
	return nil
}

func (s *VirtualCamService) onFramePacket(width, height int, format uint8, _ uint32, payload []byte, ts100ns uint64) {
	s.mu.RLock()
	active := s.active
	writer := s.writer
	wCfg := s.videoCfg.CanvasWidth & ^1
	hCfg := s.videoCfg.CanvasHeight & ^1
	s.mu.RUnlock()

	if !active || writer == nil {
		return
	}
	if width != wCfg || height != hCfg {
		// 画布分辨率发生动态变化时自动重新映射虚拟摄像头共享内存
		_ = s.reopenResolution(width, height)
	}
	if err := writer.WriteFrame(payload, format, ts100ns); err != nil {
		s.mu.Lock()
		s.lastError = err.Error()
		s.mu.Unlock()
	}
}

func (s *VirtualCamService) reopenResolution(width, height int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.active || s.writer == nil {
		return nil
	}
	s.videoCfg.CanvasWidth = width & ^1
	s.videoCfg.CanvasHeight = height & ^1
	return s.writer.Open(s.videoCfg.CanvasWidth, s.videoCfg.CanvasHeight, s.videoCfg.FPS)
}

func (s *VirtualCamService) Start(backend string, cfg model.VideoOutputConfig) (model.RuntimeTelemetry, error) {
	s.mu.Lock()
	if s.active && s.writer != nil {
		_ = s.writer.Close()
		s.active = false
	}

	if backend == "" {
		backend = virtualcam.BackendOBSSharedMem
	}
	cfg.CanvasWidth &= ^1
	cfg.CanvasHeight &= ^1
	if cfg.FPS <= 0 {
		cfg.FPS = 30
	}

	w, err := virtualcam.NewWriter(backend)
	if err != nil {
		s.lastError = err.Error()
		s.mu.Unlock()
		return s.GetTelemetry(), err
	}

	if err := w.Open(cfg.CanvasWidth, cfg.CanvasHeight, cfg.FPS); err != nil {
		s.lastError = err.Error()
		s.mu.Unlock()
		return s.GetTelemetry(), err
	}

	s.writer = w
	s.videoCfg = cfg
	s.active = true
	s.lastError = ""
	s.mu.Unlock()

	return s.GetTelemetry(), nil
}

func (s *VirtualCamService) Stop() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.writer != nil {
		err := s.writer.Close()
		s.writer = nil
		s.active = false
		return err
	}
	s.active = false
	return nil
}

func (s *VirtualCamService) UpdateVideoConfig(cfg model.VideoOutputConfig) error {
	s.mu.Lock()
	cfg.CanvasWidth &= ^1
	cfg.CanvasHeight &= ^1
	s.videoCfg = cfg
	wasActive := s.active
	var backend string
	if s.writer != nil {
		backend = s.writer.Backend()
	}
	s.mu.Unlock()

	if wasActive {
		_, err := s.Start(backend, cfg)
		return err
	}
	return nil
}

func (s *VirtualCamService) ListDrivers() []model.VirtualCamDriverStatus {
	return virtualcam.ProbeDrivers()
}

func (s *VirtualCamService) RegisterDriver(dllPath string) error {
	return virtualcam.RegisterDriverDLL(dllPath)
}

func (s *VirtualCamService) GetTelemetry() model.RuntimeTelemetry {
	s.mu.RLock()
	active := s.active
	cfg := s.videoCfg
	lastErr := s.lastError
	var backend, device string
	if s.writer != nil {
		backend = s.writer.Backend()
		device = s.writer.DeviceName()
	}
	s.mu.RUnlock()

	var sent, dropped uint64
	var actualFPS, latencyMs float64
	if s.hub != nil {
		sent, dropped, actualFPS, latencyMs = s.hub.Stats()
	}

	var recActive bool
	var recPath string
	var recSec int64
	if s.recorder != nil {
		recActive, recPath, recSec = s.recorder.Status()
	}

	return model.RuntimeTelemetry{
		VirtualCamActive:   active,
		VirtualCamBackend:  backend,
		VirtualCamDevice:   device,
		RecordingActive:    recActive,
		RecordingPath:      recPath,
		RecordingSeconds:   recSec,
		TargetFPS:          cfg.FPS,
		ActualFPS:          actualFPS,
		FramesSent:         sent,
		FramesDropped:      dropped,
		LastFrameLatencyMs: latencyMs,
		CanvasWidth:        cfg.CanvasWidth,
		CanvasHeight       : cfg.CanvasHeight,
		LastError:          lastErr,
	}
}
