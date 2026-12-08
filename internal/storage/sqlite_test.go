package storage

import (
	"os"
	"path/filepath"
	"testing"

	"fisheye_lens/internal/model"
)

func TestSQLiteAppSettingsRoundTrip(t *testing.T) {
	dir := t.TempDir()

	st, err := OpenDir(dir)
	if err != nil {
		t.Fatalf("OpenDir failed: %v", err)
	}

	// 初始数据库不含已保存设置，应返回默认值且 found=false
	initial, found, err := st.LoadAppSettings()
	if err != nil {
		t.Fatalf("LoadAppSettings initial failed: %v", err)
	}
	if found {
		t.Fatalf("expected found=false on fresh DB")
	}
	if initial.VideoConfig.CanvasWidth != 1920 || initial.ThemeMode != "dark" {
		t.Fatalf("unexpected default settings: %+v", initial)
	}

	// 修改各项设置并保存
	want := model.DefaultAppSettings()
	want.ActivePresetID = "user-custom-1"
	want.Params.Fisheye = 0.40
	want.Params.Zoom = 1.01
	want.Params.CircleR = 1.60
	want.Params.CircleScale = 1.07
	want.Params.Feather = 0.002
	want.Params.RotateDeg = 90
	want.VideoConfig.CanvasWidth = 1080
	want.VideoConfig.CanvasHeight = 1920
	want.VideoConfig.FPS = 60
	want.VideoConfig.ColorSpace = "rec601"
	want.VideoConfig.ColorRange = "full"
	want.CaptureConfig.PreferredWidth = 1080
	want.CaptureConfig.PreferredHeight = 1920
	want.CaptureConfig.PreferredFPS = 60
	want.EncoderConfig.BitrateKbps = 12000
	want.EncoderConfig.Container = "mkv"
	want.VirtualCamBackend = "unity-capture"
	want.ThemeMode = "light"
	want.PresetDockOpen = false
	want.HudVisible = false
	want.CompareMode = true
	want.CompareSplit = 0.72
	want.SelectedCameraID = "cam-abc"
	want.SelectedCameraLabel = "Insta360 Virtual Camera"

	if err := st.SaveAppSettings(want); err != nil {
		t.Fatalf("SaveAppSettings failed: %v", err)
	}
	if err := st.Close(); err != nil {
		t.Fatalf("Close failed: %v", err)
	}

	if _, statErr := os.Stat(filepath.Join(dir, "studio.db")); statErr != nil {
		t.Fatalf("expected studio.db to exist on disk: %v", statErr)
	}

	// 模拟软件退出重启后重新打开 SQLite 数据库并校验所有设置完整保留
	reopened, err := OpenDir(dir)
	if err != nil {
		t.Fatalf("reopen OpenDir failed: %v", err)
	}
	defer reopened.Close()

	got, found, err := reopened.LoadAppSettings()
	if err != nil {
		t.Fatalf("LoadAppSettings after reopen failed: %v", err)
	}
	if !found {
		t.Fatalf("expected found=true after reopen")
	}
	if got.ActivePresetID != want.ActivePresetID ||
		got.Params.Fisheye != want.Params.Fisheye ||
		got.Params.CircleR != want.Params.CircleR ||
		got.Params.CircleScale != want.Params.CircleScale ||
		got.Params.RotateDeg != want.Params.RotateDeg ||
		got.VideoConfig.CanvasWidth != 1080 ||
		got.VideoConfig.CanvasHeight != 1920 ||
		got.VideoConfig.FPS != 60 ||
		got.VideoConfig.ColorRange != "full" ||
		got.CaptureConfig.PreferredWidth != 1080 ||
		got.CaptureConfig.PreferredFPS != 60 ||
		got.EncoderConfig.BitrateKbps != 12000 ||
		got.EncoderConfig.Container != "mkv" ||
		got.VirtualCamBackend != "unity-capture" ||
		got.ThemeMode != "light" ||
		got.PresetDockOpen != false ||
		got.HudVisible != false ||
		got.CompareMode != true ||
		got.CompareSplit != 0.72 ||
		got.SelectedCameraLabel != "Insta360 Virtual Camera" {
		t.Fatalf("reopened settings mismatch:\ngot:  %+v\nwant: %+v", got, want)
	}
}

func TestSQLiteLegacyPresetMigration(t *testing.T) {
	dir := t.TempDir()
	v2Path := filepath.Join(dir, "presets_v2.json")
	raw := `{
		"version": 2,
		"builtInFavorites": {
			"builtin-classic-circle": false,
			"builtin-cyber-grid": true
		},
		"userPresets": [
			{
				"id": "user-legacy-1",
				"name": "旧版迁移测试预设",
				"description": "从 JSON 自动导入 SQLite",
				"category": "custom",
				"tags": ["迁移"],
				"favorite": true,
				"builtIn": false,
				"params": {
					"fisheye": 1.88,
					"rotateDeg": 90
				}
			}
		]
	}`
	if err := os.WriteFile(v2Path, []byte(raw), 0o644); err != nil {
		t.Fatalf("write legacy v2 json failed: %v", err)
	}

	st, err := OpenDir(dir)
	if err != nil {
		t.Fatalf("OpenDir failed: %v", err)
	}
	defer st.Close()

	migrated, err := st.MigrateLegacyPresetFiles(v2Path, "")
	if err != nil {
		t.Fatalf("MigrateLegacyPresetFiles failed: %v", err)
	}
	if !migrated {
		t.Fatalf("expected migrated=true on first run")
	}

	favs, users, err := st.LoadPresetsState()
	if err != nil {
		t.Fatalf("LoadPresetsState failed: %v", err)
	}
	if favs["builtin-classic-circle"] != false || favs["builtin-cyber-grid"] != true {
		t.Fatalf("unexpected migrated builtInFavorites: %+v", favs)
	}
	if len(users) != 1 || users[0].ID != "user-legacy-1" || users[0].Name != "旧版迁移测试预设" || users[0].Params.Fisheye != 1.88 {
		t.Fatalf("unexpected migrated user presets: %+v", users)
	}

	// 二次迁移应为幂等空操作
	migratedAgain, err := st.MigrateLegacyPresetFiles(v2Path, "")
	if err != nil || migratedAgain {
		t.Fatalf("expected second migration to be no-op, got migrated=%v err=%v", migratedAgain, err)
	}
}
