package service

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"strings"
	"sync"

	"fisheye_lens/internal/model"
	"fisheye_lens/internal/storage"
	"fisheye_lens/internal/virtualcam"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const maxSettingsBeaconBytes = 256 * 1024

// SettingsService 管理工作台全部持久配置，依托 SQLite 实现实时自动保存与退出强制落盘，
// 同时提供 `/api/settings` HTTP 接口支持浏览器 `beforeunload` / `pagehide` 期间的 `sendBeacon` 保底写入。
type SettingsService struct {
	mu      sync.RWMutex
	store   *storage.Store
	current model.AppSettings
	dirty   bool
}

func NewSettingsService(store *storage.Store) *SettingsService {
	svc := &SettingsService{
		store:   store,
		current: model.DefaultAppSettings(),
	}
	if store != nil {
		if loaded, found, err := store.LoadAppSettings(); err == nil && found {
			needsMigrationSave := loaded.Version < model.CurrentSettingsVersion
			svc.current = normalizeAppSettings(loaded)
			if needsMigrationSave {
				_ = store.SaveAppSettings(svc.current)
			}
		}
	}
	return svc
}

func normalizeVideoOutputConfig(v model.VideoOutputConfig) model.VideoOutputConfig {
	def := model.DefaultVideoOutputConfig()
	if v.CanvasWidth < 320 || v.CanvasWidth > 7680 {
		v.CanvasWidth = def.CanvasWidth
	}
	if v.CanvasHeight < 240 || v.CanvasHeight > 7680 {
		v.CanvasHeight = def.CanvasHeight
	}
	v.CanvasWidth &= ^3
	v.CanvasHeight &= ^1

	switch v.FPS {
	case 24, 25, 30, 50, 60:
	default:
		if v.FPS < 15 || v.FPS > 120 {
			v.FPS = def.FPS
		}
	}

	switch strings.ToLower(strings.TrimSpace(v.PixelFormat)) {
	case "nv12", "rgba":
		v.PixelFormat = strings.ToLower(strings.TrimSpace(v.PixelFormat))
	default:
		v.PixelFormat = def.PixelFormat
	}

	switch strings.ToLower(strings.TrimSpace(v.ColorSpace)) {
	case "rec709", "rec601":
		v.ColorSpace = strings.ToLower(strings.TrimSpace(v.ColorSpace))
	default:
		v.ColorSpace = def.ColorSpace
	}

	switch strings.ToLower(strings.TrimSpace(v.ColorRange)) {
	case "partial", "full":
		v.ColorRange = strings.ToLower(strings.TrimSpace(v.ColorRange))
	default:
		v.ColorRange = def.ColorRange
	}
	if math.IsNaN(v.Sharpness) || math.IsInf(v.Sharpness, 0) {
		v.Sharpness = def.Sharpness
	}
	v.Sharpness = clampFloat(v.Sharpness, 0.0, 1.0)
	return v
}

func normalizeCaptureDecodeConfig(c model.CaptureDecodeConfig) model.CaptureDecodeConfig {
	def := model.DefaultCaptureDecodeConfig()
	if c.PreferredWidth < 0 || c.PreferredWidth > 7680 {
		c.PreferredWidth = def.PreferredWidth
	}
	if c.PreferredHeight < 0 || c.PreferredHeight > 7680 {
		c.PreferredHeight = def.PreferredHeight
	}
	if c.PreferredWidth == 0 || c.PreferredHeight == 0 {
		c.PreferredWidth = 0
		c.PreferredHeight = 0
	}
	if c.PreferredFPS < 0 || c.PreferredFPS > 120 {
		c.PreferredFPS = def.PreferredFPS
	}
	switch strings.ToLower(strings.TrimSpace(c.InputFormat)) {
	case "auto", "mjpeg", "yuy2", "nv12", "h264":
		c.InputFormat = strings.ToLower(strings.TrimSpace(c.InputFormat))
	default:
		c.InputFormat = def.InputFormat
	}
	switch strings.ToLower(strings.TrimSpace(c.HardwareDecode)) {
	case "auto", "d3d11va", "nvdec", "qsv", "software":
		c.HardwareDecode = strings.ToLower(strings.TrimSpace(c.HardwareDecode))
	default:
		c.HardwareDecode = def.HardwareDecode
	}
	return c
}

func normalizeEncoderRecordConfig(e model.EncoderRecordConfig) model.EncoderRecordConfig {
	def := model.DefaultEncoderRecordConfig()
	if strings.TrimSpace(e.Encoder) == "" {
		e.Encoder = def.Encoder
	}
	switch strings.ToLower(strings.TrimSpace(e.RateControl)) {
	case "cbr", "vbr", "cqp":
		e.RateControl = strings.ToLower(strings.TrimSpace(e.RateControl))
	default:
		e.RateControl = def.RateControl
	}
	if e.BitrateKbps < 500 || e.BitrateKbps > 120000 {
		e.BitrateKbps = def.BitrateKbps
	}
	if e.KeyframeIntervalSec < 1 || e.KeyframeIntervalSec > 15 {
		e.KeyframeIntervalSec = def.KeyframeIntervalSec
	}
	if strings.TrimSpace(e.Preset) == "" {
		e.Preset = def.Preset
	}
	switch strings.ToLower(strings.TrimSpace(e.Container)) {
	case "mp4", "mkv":
		e.Container = strings.ToLower(strings.TrimSpace(e.Container))
	default:
		e.Container = def.Container
	}
	if strings.TrimSpace(e.OutputDir) == "" {
		e.OutputDir = def.OutputDir
	}
	return e
}

func normalizeAppSettings(s model.AppSettings) model.AppSettings {
	def := model.DefaultAppSettings()
	migratedFromV1 := s.Version < model.CurrentSettingsVersion
	s.Version = model.CurrentSettingsVersion
	if strings.TrimSpace(s.ActivePresetID) == "" {
		s.ActivePresetID = def.ActivePresetID
	}
	s.Params = normalizeFisheyeParams(s.Params)
	s.VideoConfig = normalizeVideoOutputConfig(s.VideoConfig)
	s.CaptureConfig = normalizeCaptureDecodeConfig(s.CaptureConfig)
	s.EncoderConfig = normalizeEncoderRecordConfig(s.EncoderConfig)

	if migratedFromV1 {
		// v1 -> v2 平滑升级：自动切换至内置应用专属「Fisheye Lens Camera」独立虚拟摄像头，
		// 并按透明开关自动纠正残留的 RGBA 高带宽配置为高效 NV12。
		s.VirtualCamBackend = virtualcam.BackendFisheyeDedicated
		if s.Params.Transparent {
			s.VideoConfig.PixelFormat = "rgba"
		} else {
			s.VideoConfig.PixelFormat = "nv12"
		}
	} else {
		switch strings.ToLower(strings.TrimSpace(s.VirtualCamBackend)) {
		case virtualcam.BackendFisheyeDedicated, virtualcam.BackendOBSSharedMem, virtualcam.BackendUnityCapture:
			s.VirtualCamBackend = strings.ToLower(strings.TrimSpace(s.VirtualCamBackend))
		default:
			s.VirtualCamBackend = def.VirtualCamBackend
		}
	}

	switch strings.ToLower(strings.TrimSpace(s.ThemeMode)) {
	case "dark", "light", "system":
		s.ThemeMode = strings.ToLower(strings.TrimSpace(s.ThemeMode))
	default:
		s.ThemeMode = def.ThemeMode
	}

	s.CompareSplit = clampFloat(s.CompareSplit, 0.1, 0.9)
	if s.CompareSplit == 0 {
		s.CompareSplit = def.CompareSplit
	}
	s.SelectedCameraID = strings.TrimSpace(s.SelectedCameraID)
	s.SelectedCameraLabel = strings.TrimSpace(s.SelectedCameraLabel)
	return s
}

// LoadSettings 返回当前持久化在 SQLite 中的完整工作台配置。
func (s *SettingsService) LoadSettings() model.AppSettings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.current
}

// SaveSettings 将最新工作台配置规范化并原子写入 SQLite。
func (s *SettingsService) SaveSettings(cfg model.AppSettings) (model.AppSettings, error) {
	norm := normalizeAppSettings(cfg)

	s.mu.Lock()
	s.current = norm
	s.dirty = false
	store := s.store
	s.mu.Unlock()

	if store != nil {
		if err := store.SaveAppSettings(norm); err != nil {
			return norm, err
		}
	}
	return norm, nil
}

// ResetSettings 恢复出厂工作台配置并立即持久化至 SQLite。
func (s *SettingsService) ResetSettings() (model.AppSettings, error) {
	return s.SaveSettings(model.DefaultAppSettings())
}

// DBPath 返回当前 SQLite 数据库文件的本地绝对路径。
func (s *SettingsService) DBPath() string {
	s.mu.RLock()
	store := s.store
	s.mu.RUnlock()
	if store == nil {
		return ""
	}
	return store.DBPath()
}

// ServeHTTP 供 Wails AssetServer 挂载至 `/api/settings`，
// 响应前端窗口关闭时通过 `navigator.sendBeacon("/api/settings/save", ...)` 发出的同步保底写入。
func (s *SettingsService) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, maxSettingsBeaconBytes))
	if err != nil || len(body) == 0 {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	s.mu.RLock()
	base := s.current
	s.mu.RUnlock()

	if err := json.Unmarshal(body, &base); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	if _, err := s.SaveSettings(base); err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *SettingsService) ServiceStartup(_ context.Context, _ application.ServiceOptions) error {
	return nil
}

// ServiceShutdown 在桌面端退出前强制落盘当前最新设置并执行 SQLite WAL checkpoint。
func (s *SettingsService) ServiceShutdown() error {
	s.mu.Lock()
	snapshot := s.current
	store := s.store
	s.mu.Unlock()

	if store == nil {
		return nil
	}
	_ = store.SaveAppSettings(snapshot)
	return store.Checkpoint()
}
