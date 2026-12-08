package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"fisheye_lens/internal/frameserver"
	"fisheye_lens/internal/media"
	"fisheye_lens/internal/model"
	"fisheye_lens/internal/virtualcam"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// VirtualCamService 负责管理 Windows DirectShow 虚拟摄像头生命周期、高精度恒帧率输出节拍与实时遥测数据。
type VirtualCamService struct {
	mu        sync.RWMutex
	hub       *frameserver.Hub
	recorder  *media.Recorder
	writer    virtualcam.Writer
	videoCfg  model.VideoOutputConfig
	active    bool
	timerHeld bool
	lastError string

	// 最新成品帧缓存与后端 1ms 精度恒帧率节拍器（与 OBS Studio obs-virtualcam 输出模型一致）：
	// 收到前端新渲染帧时以 <0.5ms 延迟即时写入共享内存，同时在 30fps 摄像头源推 60fps 虚拟摄像头时
	// 按严格目标间隔补齐中间节拍时间戳，让直播伴侣始终获得丝滑恒定 60FPS 且前端零 IPC 拥塞。
	frameMu      sync.Mutex
	lastFrameBuf []byte
	lastFrameW   int
	lastFrameH   int
	lastFrameFmt uint8
	hasLastFrame bool
	pacerStop    chan struct{}
	pacerDone    chan struct{}

	lastPublishNano        atomic.Int64
	reconfigGraceUntilNano atomic.Int64
	outFramesTotal         atomic.Uint64
	outFpsBits         atomic.Uint64
	outWindowStartNano atomic.Int64
	outWindowFrames    atomic.Uint64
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

// ApplyInitialVideoConfig 在启动阶段载入 SQLite 持久化的画布分辨率与帧率，
// 并同步刷新专属虚拟摄像头与 OBS 虚拟摄像头配置文件供 DirectShow 滤镜预协商原生高清格式。
func (s *VirtualCamService) ApplyInitialVideoConfig(cfg model.VideoOutputConfig) {
	cfg = normalizeVideoOutputConfig(cfg)
	s.mu.Lock()
	s.videoCfg = cfg
	s.mu.Unlock()
	_ = virtualcam.SyncFisheyeVirtualCamConfigFile(cfg.CanvasWidth, cfg.CanvasHeight, cfg.FPS)
	_ = virtualcam.SyncOBSVirtualCamConfigFile(cfg.CanvasWidth, cfg.CanvasHeight, cfg.FPS)
}

func (s *VirtualCamService) recordOutputPublish(nowNano int64) {
	s.lastPublishNano.Store(nowNano)
	s.outFramesTotal.Add(1)
	winCount := s.outWindowFrames.Add(1)
	prevStart := s.outWindowStartNano.Load()
	elapsed := nowNano - prevStart
	if elapsed >= int64(500*time.Millisecond) {
		if s.outWindowStartNano.CompareAndSwap(prevStart, nowNano) {
			s.outWindowFrames.Store(0)
			fps := float64(winCount) * float64(time.Second) / float64(elapsed)
			s.outFpsBits.Store(uint64(fps * 100))
		}
	}
}

func (s *VirtualCamService) resetOutputStats() {
	nowNano := time.Now().UnixNano()
	s.outFramesTotal.Store(0)
	s.outFpsBits.Store(0)
	s.outWindowFrames.Store(0)
	s.outWindowStartNano.Store(nowNano)
	s.lastPublishNano.Store(0)
}

func (s *VirtualCamService) startPacer(fps int) {
	if fps <= 0 {
		fps = 30
	}
	interval := time.Duration(float64(time.Second) / float64(fps))
	if interval < 8*time.Millisecond {
		interval = 8 * time.Millisecond
	}
	// 当距上次真实写入超过 max(1.5×interval, interval+8ms)（如 30fps 摄像头源推 60fps 虚拟摄像头时，
	// 间隔 33.3ms > 25ms）才补齐目标恒帧率节拍；避免 60fps 正常 ±5ms 网络抖动触发多余重复写入。
	repeatThreshold := time.Duration(float64(interval) * 1.5)
	if minGap := interval + 8*time.Millisecond; repeatThreshold < minGap {
		repeatThreshold = minGap
	}

	stopCh := make(chan struct{})
	doneCh := make(chan struct{})
	s.frameMu.Lock()
	s.pacerStop = stopCh
	s.pacerDone = doneCh
	s.frameMu.Unlock()

	go func() {
		defer close(doneCh)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-stopCh:
				return
			case now := <-ticker.C:
				nowNano := now.UnixNano()
				lastPub := s.lastPublishNano.Load()
				if lastPub == 0 || nowNano-lastPub < int64(repeatThreshold) {
					continue
				}

				s.mu.RLock()
				active := s.active
				writer := s.writer
				s.mu.RUnlock()
				if !active || writer == nil {
					continue
				}

				s.frameMu.Lock()
				if !s.hasLastFrame || len(s.lastFrameBuf) == 0 {
					s.frameMu.Unlock()
					continue
				}
				ts100ns := uint64(nowNano / 100)
				err := writer.WriteFrame(s.lastFrameBuf, s.lastFrameFmt, ts100ns)
				s.frameMu.Unlock()

				if err != nil {
					if !errors.Is(err, virtualcam.ErrWriterClosed) {
						s.mu.Lock()
						if s.active && s.writer == writer {
							s.lastError = err.Error()
						}
						s.mu.Unlock()
					}
				} else {
					s.recordOutputPublish(nowNano)
				}
			}
		}
	}()
}

func (s *VirtualCamService) stopPacer() {
	s.frameMu.Lock()
	stopCh := s.pacerStop
	doneCh := s.pacerDone
	s.pacerStop = nil
	s.pacerDone = nil
	s.hasLastFrame = false
	s.frameMu.Unlock()

	if stopCh != nil {
		close(stopCh)
	}
	if doneCh != nil {
		<-doneCh
	}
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
		// 热切换刚完成的 350ms 排空窗口内，丢弃在途残留的旧分辨率数据包，避免把后端反转回旧分辨率
		if graceUntil := s.reconfigGraceUntilNano.Load(); graceUntil > 0 && time.Now().UnixNano() < graceUntil {
			return
		}
		// 画布分辨率发生动态变化时自动重新映射虚拟摄像头共享内存
		_ = s.reopenResolution(width, height)
	}

	s.frameMu.Lock()
	if cap(s.lastFrameBuf) < len(payload) {
		s.lastFrameBuf = make([]byte, len(payload))
	} else {
		s.lastFrameBuf = s.lastFrameBuf[:len(payload)]
	}
	copy(s.lastFrameBuf, payload)
	s.lastFrameW = width
	s.lastFrameH = height
	s.lastFrameFmt = format
	s.hasLastFrame = true
	err := writer.WriteFrame(payload, format, ts100ns)
	s.frameMu.Unlock()

	if err != nil {
		if !errors.Is(err, virtualcam.ErrWriterClosed) {
			s.mu.Lock()
			if s.active && s.writer == writer {
				s.lastError = err.Error()
			}
			s.mu.Unlock()
		}
		return
	}
	s.recordOutputPublish(time.Now().UnixNano())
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
	s.stopPacer()

	s.mu.Lock()
	if s.active && s.writer != nil {
		_ = s.writer.Close()
		s.active = false
	}

	if backend == "" {
		backend = virtualcam.BackendFisheyeDedicated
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
	if !s.timerHeld {
		virtualcam.BeginHighResTimer()
		s.timerHeld = true
	}
	hub := s.hub
	s.mu.Unlock()

	if hub != nil {
		hub.ResetWindow()
	}
	s.resetOutputStats()
	_ = virtualcam.SyncFisheyeVirtualCamConfigFile(cfg.CanvasWidth, cfg.CanvasHeight, cfg.FPS)
	_ = virtualcam.SyncOBSVirtualCamConfigFile(cfg.CanvasWidth, cfg.CanvasHeight, cfg.FPS)
	s.startPacer(cfg.FPS)

	return s.GetTelemetry(), nil
}

func (s *VirtualCamService) Stop() error {
	// 1. 立即置 active=false 并摘除 writer 引用，保证并发到达的帧包与节拍器瞬间短路退出
	s.mu.Lock()
	s.active = false
	s.lastError = ""
	writer := s.writer
	s.writer = nil
	hub := s.hub
	releaseTimer := s.timerHeld
	s.timerHeld = false
	s.mu.Unlock()

	// 2. 在无锁状态下立即终止后台补帧节拍器（避免与持锁逻辑发生任何死锁）
	s.stopPacer()

	// 3. 清空缓存帧引用并释放大块帧缓冲区内存
	s.frameMu.Lock()
	s.hasLastFrame = false
	s.lastFrameBuf = nil
	s.frameMu.Unlock()

	if releaseTimer {
		virtualcam.EndHighResTimer()
	}

	var closeErr error
	if writer != nil {
		closeErr = writer.Close()
	}

	s.resetOutputStats()
	if hub != nil {
		hub.ResetWindow()
	}
	return closeErr
}

func (s *VirtualCamService) UpdateVideoConfig(cfg model.VideoOutputConfig) error {
	s.mu.Lock()
	cfg.CanvasWidth &= ^1
	cfg.CanvasHeight &= ^1
	if cfg.FPS <= 0 {
		cfg.FPS = 30
	}
	prev := s.videoCfg
	needRestart := prev.CanvasWidth != cfg.CanvasWidth ||
		prev.CanvasHeight != cfg.CanvasHeight ||
		prev.FPS != cfg.FPS ||
		prev.PixelFormat != cfg.PixelFormat
	s.videoCfg = cfg
	wasActive := s.active
	var backend string
	if s.writer != nil {
		backend = s.writer.Backend()
	}
	s.mu.Unlock()

	if needRestart {
		_ = virtualcam.SyncFisheyeVirtualCamConfigFile(cfg.CanvasWidth, cfg.CanvasHeight, cfg.FPS)
		_ = virtualcam.SyncOBSVirtualCamConfigFile(cfg.CanvasWidth, cfg.CanvasHeight, cfg.FPS)
	}

	if wasActive && needRestart {
		// 应用专属 Fisheye Lens Camera 支持原地轮换 generation 热切换（不断开控制块、不闪待机画面、不释放排他锁）
		if backend == virtualcam.BackendFisheyeDedicated {
			return s.hotReconfigure(cfg)
		}
		_, err := s.Start(backend, cfg)
		return err
	}
	return nil
}

// hotReconfigure 在不关闭专属虚拟摄像头控制块的前提下原地轮换分辨率与帧率，实现直播中零黑屏热切换。
func (s *VirtualCamService) hotReconfigure(cfg model.VideoOutputConfig) error {
	s.stopPacer()

	s.mu.Lock()
	if !s.active || s.writer == nil {
		s.mu.Unlock()
		return nil
	}
	writer := s.writer
	hub := s.hub
	s.videoCfg = cfg
	s.lastError = ""
	s.reconfigGraceUntilNano.Store(time.Now().Add(350 * time.Millisecond).UnixNano())
	s.mu.Unlock()

	if err := writer.Open(cfg.CanvasWidth, cfg.CanvasHeight, cfg.FPS); err != nil {
		s.mu.Lock()
		s.lastError = err.Error()
		s.mu.Unlock()
		return err
	}

	s.frameMu.Lock()
	s.hasLastFrame = false
	s.frameMu.Unlock()

	if hub != nil {
		hub.ResetWindow()
	}
	s.resetOutputStats()
	s.startPacer(cfg.FPS)
	return nil
}

// ActiveBackend 返回本应用当前正在推流的虚拟摄像头后端标识；未推流时返回空字符串。
func (s *VirtualCamService) ActiveBackend() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if !s.active || s.writer == nil {
		return ""
	}
	return s.writer.Backend()
}

func (s *VirtualCamService) ListDrivers() []model.VirtualCamDriverStatus {
	return virtualcam.ProbeDriversWithActiveBackend(s.ActiveBackend())
}

// BuildVirtualCamPreflight 基于当前所选后端与实时驱动状态，计算推流前首选通道保护与系统级权限诊断结论。
// 该函数无外部副作用，便于单元测试完整覆盖各类注册作用域与占用场景。
func BuildVirtualCamPreflight(requestedBackend string, drivers []model.VirtualCamDriverStatus) model.VirtualCamPreflight {
	req := strings.ToLower(strings.TrimSpace(requestedBackend))
	switch req {
	case virtualcam.BackendFisheyeDedicated, virtualcam.BackendOBSSharedMem, virtualcam.BackendUnityCapture:
	default:
		req = virtualcam.BackendFisheyeDedicated
	}

	var (
		fisheyeDrv model.VirtualCamDriverStatus
		hasFisheye bool
		reqDrv     model.VirtualCamDriverStatus
		hasReq     bool
	)
	for _, d := range drivers {
		if d.Backend == virtualcam.BackendFisheyeDedicated {
			fisheyeDrv = d
			hasFisheye = true
		}
		if d.Backend == req {
			reqDrv = d
			hasReq = true
		}
	}
	if !hasFisheye {
		fisheyeDrv = model.VirtualCamDriverStatus{
			Backend:           virtualcam.BackendFisheyeDedicated,
			DisplayName:       virtualcam.FisheyeVirtualCamDisplayName,
			CLSID:             virtualcam.CLSIDFisheyeVirtualCam,
			RegistrationScope: model.DriverScopeNone,
			Recommended:       true,
			NeedsAdminUpgrade: true,
		}
	}
	if !hasReq {
		reqDrv = fisheyeDrv
	}

	scope := fisheyeDrv.RegistrationScope
	if scope == "" {
		if fisheyeDrv.SystemRegistered {
			scope = model.DriverScopeSystem
		} else if fisheyeDrv.UserRegistered || fisheyeDrv.Registered {
			scope = model.DriverScopeUser
		} else {
			scope = model.DriverScopeNone
		}
	}

	needsPerm := !fisheyeDrv.SystemRegistered
	canFallbackUser := fisheyeDrv.UserRegistered || (fisheyeDrv.Registered && !fisheyeDrv.SystemRegistered)

	res := model.VirtualCamPreflight{
		RequestedBackend:    req,
		RecommendedBackend:  virtualcam.BackendFisheyeDedicated,
		TargetBackend:       virtualcam.BackendFisheyeDedicated,
		TargetDisplayName:   virtualcam.FisheyeVirtualCamDisplayName,
		IsPrimaryTarget:     true,
		ShouldSwitchPrimary: req != virtualcam.BackendFisheyeDedicated,
		FallbackUnavailable: req != virtualcam.BackendFisheyeDedicated && (!reqDrv.Registered || reqDrv.OccupiedExternally),
		NeedsPermission:     needsPerm,
		CanFallbackUserMode: canFallbackUser,
		RegistrationScope:   scope,
		DLLPath:             fisheyeDrv.DLLPath,
		Drivers:             drivers,
	}

	if res.ShouldSwitchPrimary {
		reqName := reqDrv.DisplayName
		if reqName == "" {
			reqName = req
		}
		switch {
		case reqDrv.OccupiedExternally:
			res.Reason = fmt.Sprintf("检测到备用驱动「%s」正被外部进程占用，建议切换并优先推送至应用专属「%s」。", reqName, virtualcam.FisheyeVirtualCamDisplayName)
		case !reqDrv.Registered:
			res.Reason = fmt.Sprintf("当前选择的备用驱动「%s」尚未在系统注册，建议直接切换并优先推送至应用专属「%s」。", reqName, virtualcam.FisheyeVirtualCamDisplayName)
		default:
			res.Reason = fmt.Sprintf("当前配置指向兼容备用驱动「%s」。为避免冲突并支持横竖屏热切换，建议优先推送至应用专属「%s」。", reqName, virtualcam.FisheyeVirtualCamDisplayName)
		}
		if needsPerm {
			res.Reason += " 首次启用系统级识别需通过 Windows 管理员授权 (UAC)。"
		}
		return res
	}

	switch scope {
	case model.DriverScopeSystem:
		res.Reason = fmt.Sprintf("首要虚拟摄像头「%s」已完成系统级 (HKLM) 授权，可直接开启高清推流。", virtualcam.FisheyeVirtualCamDisplayName)
	case model.DriverScopeUser:
		res.Reason = fmt.Sprintf("「%s」当前仅完成用户级 (HKCU) 注册；若抖音直播伴侣或 OBS 以管理员身份运行将无法识别，建议立即申请管理员权限升级为系统级注册 (HKLM)。", virtualcam.FisheyeVirtualCamDisplayName)
	default:
		res.Reason = fmt.Sprintf("「%s」尚未注册到系统 DirectShow 视频设备列表，开启推流前请申请 Windows 管理员权限完成注册。", virtualcam.FisheyeVirtualCamDisplayName)
	}
	return res
}

// PreflightStart 在开启虚拟摄像头推流前执行首选通道与系统权限诊断：
// 1. 确保内置专属驱动 DLL 已提取就绪；
// 2. 实时探测 HKLM/HKCU 注册作用域与外部共享内存占用状态；
// 3. 确保优先引导至应用专属「Fisheye Lens Camera」，并在缺少 HKLM 系统级权限时返回明确的提权引导信息。
func (s *VirtualCamService) PreflightStart(requestedBackend string) model.VirtualCamPreflight {
	_, _ = virtualcam.EnsureDedicatedDriverReady()
	drivers := s.ListDrivers()
	return BuildVirtualCamPreflight(requestedBackend, drivers)
}

// RequestDriverPermission 同步申请 Windows 管理员 (UAC) 权限并注册指定虚拟摄像头驱动至 HKLM 系统级注册表，
// 完成后立即复检注册表生效状态并返回最新驱动状态。
func (s *VirtualCamService) RequestDriverPermission(backend, dllPath string) (model.VirtualCamDriverStatus, error) {
	target := strings.ToLower(strings.TrimSpace(backend))
	if target == "" {
		target = virtualcam.BackendFisheyeDedicated
	}

	resolvedPath := strings.TrimSpace(dllPath)
	if target == virtualcam.BackendFisheyeDedicated {
		extracted, err := virtualcam.EnsureDedicatedDriverReady()
		if err != nil && resolvedPath == "" {
			return model.VirtualCamDriverStatus{}, fmt.Errorf("准备 Fisheye Lens Camera 驱动文件失败: %w", err)
		}
		if resolvedPath == "" {
			resolvedPath = extracted
		} else if _, statErr := os.Stat(resolvedPath); statErr != nil && extracted != "" {
			resolvedPath = extracted
		}
	}

	if resolvedPath == "" {
		for _, d := range s.ListDrivers() {
			if d.Backend == target && d.DLLPath != "" {
				resolvedPath = d.DLLPath
				break
			}
		}
	}

	if err := virtualcam.RegisterDriverDLL(resolvedPath); err != nil {
		return s.findDriverStatus(target), err
	}

	updated := s.findDriverStatus(target)
	if !updated.SystemRegistered {
		return updated, errors.New("注册程序已结束，但尚未在系统级注册表 (HKLM) 检测到生效记录，请确认已允许管理员授权且安全软件未拦截")
	}
	return updated, nil
}

func (s *VirtualCamService) findDriverStatus(backend string) model.VirtualCamDriverStatus {
	for _, d := range s.ListDrivers() {
		if d.Backend == backend {
			return d
		}
	}
	return model.VirtualCamDriverStatus{
		Backend:           backend,
		RegistrationScope: model.DriverScopeNone,
	}
}

func (s *VirtualCamService) RegisterDriver(dllPath string) error {
	resolved := strings.TrimSpace(dllPath)
	if resolved == "" {
		if extracted, err := virtualcam.EnsureDedicatedDriverReady(); err == nil {
			resolved = extracted
		}
	}
	return virtualcam.RegisterDriverDLL(resolved)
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
	if active {
		outSent := s.outFramesTotal.Load()
		outFPS := float64(s.outFpsBits.Load()) / 100.0
		if lastPub := s.lastPublishNano.Load(); lastPub == 0 || time.Now().UnixNano()-lastPub > int64(1500*time.Millisecond) {
			outFPS = 0
		}
		sent = outSent
		actualFPS = outFPS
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
		CanvasHeight:       cfg.CanvasHeight,
		LastError:          lastErr,
	}
}
