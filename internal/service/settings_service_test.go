package service

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"fisheye_lens/internal/model"
	"fisheye_lens/internal/storage"
)

func TestSettingsServicePersistenceAndBeaconSave(t *testing.T) {
	dir := t.TempDir()
	st, err := storage.OpenDir(dir)
	if err != nil {
		t.Fatalf("storage.OpenDir failed: %v", err)
	}

	svc := NewSettingsService(st)
	cfg := svc.LoadSettings()
	if cfg.VideoConfig.CanvasWidth != 1920 || cfg.ThemeMode != "dark" {
		t.Fatalf("unexpected initial settings: %+v", cfg)
	}

	// 通过 RPC 保存修改后的配置
	cfg.VideoConfig.CanvasWidth = 1080
	cfg.VideoConfig.CanvasHeight = 1920
	cfg.VideoConfig.FPS = 60
	cfg.Params.Fisheye = 0.40
	cfg.Params.CircleR = 1.60
	cfg.ThemeMode = "light"
	cfg.HudVisible = false
	cfg.SelectedCameraLabel = "Insta360 Virtual Camera"

	saved, err := svc.SaveSettings(cfg)
	if err != nil {
		t.Fatalf("SaveSettings failed: %v", err)
	}
	if saved.VideoConfig.CanvasWidth != 1080 || saved.VideoConfig.FPS != 60 || saved.ThemeMode != "light" {
		t.Fatalf("unexpected saved settings: %+v", saved)
	}

	// 通过退出保底 HTTP sendBeacon 接口再更新参数
	cfg.Params.Zoom = 1.25
	cfg.CompareMode = true
	cfg.CompareSplit = 0.65
	raw, _ := json.Marshal(cfg)
	req := httptest.NewRequest(http.MethodPost, "/api/settings/save", bytes.NewReader(raw))
	rec := httptest.NewRecorder()
	svc.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("expected 204 NoContent on beacon save, got %d", rec.Code)
	}

	if err := svc.ServiceShutdown(); err != nil {
		t.Fatalf("ServiceShutdown failed: %v", err)
	}
	if err := st.Close(); err != nil {
		t.Fatalf("store.Close failed: %v", err)
	}

	// 模拟应用重启：重新打开 SQLite 并创建全新 SettingsService
	st2, err := storage.OpenDir(dir)
	if err != nil {
		t.Fatalf("reopen storage.OpenDir failed: %v", err)
	}
	defer st2.Close()

	svc2 := NewSettingsService(st2)
	reloaded := svc2.LoadSettings()
	if reloaded.VideoConfig.CanvasWidth != 1080 ||
		reloaded.VideoConfig.CanvasHeight != 1920 ||
		reloaded.VideoConfig.FPS != 60 ||
		reloaded.Params.Fisheye != 0.40 ||
		reloaded.Params.Zoom != 1.25 ||
		reloaded.Params.CircleR != 1.60 ||
		reloaded.ThemeMode != "light" ||
		reloaded.HudVisible != false ||
		reloaded.CompareMode != true ||
		reloaded.CompareSplit != 0.65 ||
		reloaded.SelectedCameraLabel != "Insta360 Virtual Camera" {
		t.Fatalf("reloaded settings mismatch after simulated restart: %+v", reloaded)
	}

	// 验证重置功能也会同步持久化到 SQLite
	resetCfg, err := svc2.ResetSettings()
	if err != nil {
		t.Fatalf("ResetSettings failed: %v", err)
	}
	if resetCfg.ThemeMode != model.DefaultAppSettings().ThemeMode || resetCfg.VideoConfig.CanvasWidth != 1920 {
		t.Fatalf("unexpected reset settings: %+v", resetCfg)
	}
}

func TestSettingsServiceMigratesV1ToDedicatedFisheyeV2(t *testing.T) {
	dir := t.TempDir()
	st, err := storage.OpenDir(dir)
	if err != nil {
		t.Fatalf("storage.OpenDir failed: %v", err)
	}

	// 模拟老版本 v1 持久化配置（unity-capture + rgba + transparent=false）
	legacy := model.DefaultAppSettings()
	legacy.Version = 1
	legacy.VirtualCamBackend = "unity-capture"
	legacy.VideoConfig.CanvasWidth = 1080
	legacy.VideoConfig.CanvasHeight = 1920
	legacy.VideoConfig.FPS = 60
	legacy.VideoConfig.PixelFormat = "rgba"
	legacy.Params.Transparent = false
	if err := st.SaveAppSettings(legacy); err != nil {
		t.Fatalf("SaveAppSettings(v1) failed: %v", err)
	}

	svc := NewSettingsService(st)
	migrated := svc.LoadSettings()
	if migrated.Version != model.CurrentSettingsVersion {
		t.Fatalf("expected Version=%d after migration, got %d", model.CurrentSettingsVersion, migrated.Version)
	}
	if migrated.VirtualCamBackend != "fisheye-vcam" {
		t.Fatalf("expected legacy v1 backend to migrate to fisheye-vcam, got %q", migrated.VirtualCamBackend)
	}
	if migrated.VideoConfig.PixelFormat != "nv12" {
		t.Fatalf("expected non-transparent legacy rgba to align to nv12, got %q", migrated.VideoConfig.PixelFormat)
	}
	if migrated.VideoConfig.CanvasWidth != 1080 || migrated.VideoConfig.CanvasHeight != 1920 || migrated.VideoConfig.FPS != 60 {
		t.Fatalf("expected user resolution/fps preserved during migration, got %+v", migrated.VideoConfig)
	}

	// 用户在 v2 显式选择 obs-sharedmem 后再次重启应严格保留其选择
	migrated.VirtualCamBackend = "obs-sharedmem"
	if _, err := svc.SaveSettings(migrated); err != nil {
		t.Fatalf("SaveSettings(v2) failed: %v", err)
	}
	_ = st.Close()

	st2, err := storage.OpenDir(dir)
	if err != nil {
		t.Fatalf("reopen failed: %v", err)
	}
	defer st2.Close()

	svc2 := NewSettingsService(st2)
	reloaded := svc2.LoadSettings()
	if reloaded.VirtualCamBackend != "obs-sharedmem" {
		t.Fatalf("expected explicit v2 backend choice obs-sharedmem preserved, got %q", reloaded.VirtualCamBackend)
	}
}
