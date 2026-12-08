package service

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"fisheye_lens/internal/model"
)

func findPresetByID(t *testing.T, list []model.Preset, id string) model.Preset {
	t.Helper()
	for _, p := range list {
		if p.ID == id {
			return p
		}
	}
	t.Fatalf("preset %q not found in list of %d presets", id, len(list))
	return model.Preset{}
}

func TestBuiltInPresetsCatalog(t *testing.T) {
	svc := newPresetServiceWithDir(t.TempDir())
	t.Cleanup(func() { _ = svc.Close() })
	list := svc.ListPresets()

	expectedBuiltIns := []struct {
		id       string
		category string
		name     string
		favorite bool
	}{
		{"builtin-clipon-cateye", "classic", "抖音外置大猫眼鱼眼", true},
		{"builtin-classic-circle", "classic", "标准 9:16 小圆镜", true},
		{"builtin-gallery-white", "classic", "极简画廊白底圆镜", false},
		{"builtin-closeup-dome", "portrait", "抖音半身大圆镜特写", true},
		{"builtin-soft-portrait", "portrait", "自然微广角人像镜", false},
		{"builtin-square-desk", "portrait", "1:1 满圆桌面好物秀", false},
		{"builtin-vintage-optic", "cinema", "复古胶片色散猫眼", false},
		{"builtin-noir-peephole", "cinema", "暗房冷调电影窥视镜", false},
		{"builtin-crystal-sphere", "creative", "超广角水晶球流光", false},
		{"builtin-cyber-grid", "creative", "赛博霓虹导播暗格", false},
		{"builtin-alpha-overlay", "overlay", "圆外透明游戏悬浮挂件", false},
		{"builtin-prism-rainbow", "creative", "棱镜彩虹光学圆镜", true},
		{"builtin-iron-manhole", "creative", "街头铸铁井盖鱼眼", true},
		{"builtin-leica-barrel", "cinema", "徕卡金属滚花镜筒", false},
		{"builtin-cyber-neon-rim", "creative", "赛博双色等离子霓虹", false},
		{"builtin-lomo-filmburn", "cinema", "复古 Lomo 漏光胶片镜", false},
		{"builtin-glacier-frost", "creative", "冰晶霜华雪境圆镜", false},
		{"builtin-tactical-scope", "creative", "战术取景目镜刻度圈", false},
	}

	if len(list) != len(expectedBuiltIns) {
		t.Fatalf("expected %d built-in presets, got %d", len(expectedBuiltIns), len(list))
	}

	for _, exp := range expectedBuiltIns {
		p := findPresetByID(t, list, exp.id)
		if !p.BuiltIn {
			t.Fatalf("expected %s to have BuiltIn=true", exp.id)
		}
		if p.Category != exp.category {
			t.Fatalf("preset %s category mismatch: got %q, want %q", exp.id, p.Category, exp.category)
		}
		if p.Name != exp.name {
			t.Fatalf("preset %s name mismatch: got %q, want %q", exp.id, p.Name, exp.name)
		}
		if p.Favorite != exp.favorite {
			t.Fatalf("preset %s default favorite mismatch: got %v, want %v", exp.id, p.Favorite, exp.favorite)
		}
		if len(p.Tags) == 0 {
			t.Fatalf("expected preset %s to have non-empty tags", exp.id)
		}
	}

	cateye := findPresetByID(t, list, "builtin-clipon-cateye")
	if cateye.Params.RimStyle != "cateye" || cateye.Params.CircleR != 1.38 || cateye.Params.Fisheye != 1.50 || cateye.Params.Zoom != 1.04 {
		t.Fatalf("unexpected clip-on cateye default params: %+v", cateye.Params)
	}

	crystal := findPresetByID(t, list, "builtin-crystal-sphere")
	if crystal.Params.SidesMode != "ambient" || crystal.Params.RimGlow != 0.52 || crystal.Params.Fisheye != 2.32 {
		t.Fatalf("unexpected crystal sphere params: %+v", crystal.Params)
	}

	cyber := findPresetByID(t, list, "builtin-cyber-grid")
	if cyber.Params.SidesMode != "grid" || cyber.Params.RimGlow != 0.70 || cyber.Params.Temperature != -0.10 {
		t.Fatalf("unexpected cyber grid params: %+v", cyber.Params)
	}

	rainbow := findPresetByID(t, list, "builtin-prism-rainbow")
	if rainbow.Params.RimStyle != "rainbow" || rainbow.Params.RimIntensity != 1.05 {
		t.Fatalf("unexpected prism rainbow params: %+v", rainbow.Params)
	}

	manhole := findPresetByID(t, list, "builtin-iron-manhole")
	if manhole.Params.RimStyle != "manhole" || manhole.Params.RimWidth != 1.08 {
		t.Fatalf("unexpected iron manhole params: %+v", manhole.Params)
	}
}

func TestPresetCRUDFavoritesAndReloadPersistence(t *testing.T) {
	storeDir := t.TempDir()
	svc := newPresetServiceWithDir(storeDir)
	t.Cleanup(func() { _ = svc.Close() })
	baseCount := len(svc.ListPresets())

	// 1. 保存自定义预设
	customParams := model.DefaultFisheyeParams()
	customParams.Fisheye = 1.92
	customParams.RotateDeg = -90 // 应自动归一化为顺时针 270°
	customParams.Temperature = 0.22
	customParams.RimGlow = 0.45
	customParams.SidesMode = "ambient"

	saved, err := svc.SavePreset(
		"  主播暖光机位  ",
		"测试自定义机位描述",
		"portrait",
		[]string{"暖光", " 9:16 ", "暖光", ""},
		customParams,
	)
	if err != nil {
		t.Fatalf("SavePreset failed: %v", err)
	}
	if !strings.HasPrefix(saved.ID, "user-") || saved.BuiltIn {
		t.Fatalf("unexpected saved preset ID/BuiltIn: %+v", saved)
	}
	if saved.Name != "主播暖光机位" || saved.Category != "portrait" {
		t.Fatalf("unexpected saved metadata: %+v", saved)
	}
	if len(saved.Tags) != 2 || saved.Tags[0] != "暖光" || saved.Tags[1] != "9:16" {
		t.Fatalf("expected deduplicated tags [暖光 9:16], got %v", saved.Tags)
	}
	if saved.Params.RotateDeg != 270 {
		t.Fatalf("expected RotateDeg=-90 to normalize to 270, got %d", saved.Params.RotateDeg)
	}

	// 校验磁盘已生成 studio.db SQLite 持久化文件
	dbPath := filepath.Join(storeDir, "studio.db")
	if _, statErr := os.Stat(dbPath); statErr != nil {
		t.Fatalf("expected %s to exist after SavePreset: %v", dbPath, statErr)
	}

	// 2. 更新自定义预设，并校验禁止直接修改内置预设
	if _, err := svc.UpdatePreset("builtin-classic-circle", "hack", "", "classic", nil, customParams); err == nil {
		t.Fatalf("expected UpdatePreset on built-in preset to return error")
	}

	customParams.Fisheye = 2.05
	updated, err := svc.UpdatePreset(saved.ID, "主播暖光机位 V2", "已更新参数", "cinema", []string{"电影感"}, customParams)
	if err != nil {
		t.Fatalf("UpdatePreset failed: %v", err)
	}
	if updated.Name != "主播暖光机位 V2" || updated.Category != "cinema" || updated.Params.Fisheye != 2.05 {
		t.Fatalf("UpdatePreset did not apply changes: %+v", updated)
	}

	// 3. 克隆预设副本（分别测试内置预设与自定义预设）
	dupBuiltIn, err := svc.DuplicatePreset("builtin-cyber-grid")
	if err != nil {
		t.Fatalf("DuplicatePreset(builtin) failed: %v", err)
	}
	if dupBuiltIn.BuiltIn || !strings.HasPrefix(dupBuiltIn.ID, "user-") || dupBuiltIn.Name != "赛博霓虹导播暗格 副本" {
		t.Fatalf("unexpected duplicated built-in preset: %+v", dupBuiltIn)
	}
	if dupBuiltIn.Params.SidesMode != "grid" || dupBuiltIn.Params.RimGlow != 0.70 {
		t.Fatalf("duplicated built-in params mismatch: %+v", dupBuiltIn.Params)
	}

	dupCustom, err := svc.DuplicatePreset(saved.ID)
	if err != nil {
		t.Fatalf("DuplicatePreset(custom) failed: %v", err)
	}
	if dupCustom.ID == saved.ID || dupCustom.ID == dupBuiltIn.ID || dupCustom.Name != "主播暖光机位 V2 副本" {
		t.Fatalf("unexpected duplicated custom preset: %+v", dupCustom)
	}

	// 4. 切换内置与自定义预设的收藏状态，并在重载服务后校验持久化结果
	// builtin-classic-circle 初始 Favorite=true -> 切换为 false
	if _, err := svc.ToggleFavoritePreset("builtin-classic-circle"); err != nil {
		t.Fatalf("ToggleFavoritePreset(builtin-classic-circle) failed: %v", err)
	}
	// builtin-cyber-grid 初始 Favorite=false -> 切换为 true
	if _, err := svc.ToggleFavoritePreset("builtin-cyber-grid"); err != nil {
		t.Fatalf("ToggleFavoritePreset(builtin-cyber-grid) failed: %v", err)
	}
	// 自定义预设初始 Favorite=false -> 切换为 true
	afterFavList, err := svc.ToggleFavoritePreset(saved.ID)
	if err != nil {
		t.Fatalf("ToggleFavoritePreset(custom) failed: %v", err)
	}
	if findPresetByID(t, afterFavList, "builtin-classic-circle").Favorite != false {
		t.Fatalf("expected builtin-classic-circle Favorite=false")
	}
	if findPresetByID(t, afterFavList, "builtin-cyber-grid").Favorite != true {
		t.Fatalf("expected builtin-cyber-grid Favorite=true")
	}
	if findPresetByID(t, afterFavList, saved.ID).Favorite != true {
		t.Fatalf("expected custom preset Favorite=true")
	}

	// 关闭原实例并模拟重启：通过全新 PresetService 实例从 SQLite 重载状态
	_ = svc.Close()
	reloadedSvc := newPresetServiceWithDir(storeDir)
	t.Cleanup(func() { _ = reloadedSvc.Close() })
	reloadedList := reloadedSvc.ListPresets()
	if len(reloadedList) != baseCount+3 { // 内置预设 + 3 个用户自定义预设
		t.Fatalf("expected %d presets after reload, got %d", baseCount+3, len(reloadedList))
	}
	if findPresetByID(t, reloadedList, "builtin-classic-circle").Favorite != false {
		t.Fatalf("built-in unfavorite override did not persist across reload")
	}
	if findPresetByID(t, reloadedList, "builtin-cyber-grid").Favorite != true {
		t.Fatalf("built-in favorite override did not persist across reload")
	}
	reloadedSaved := findPresetByID(t, reloadedList, saved.ID)
	if !reloadedSaved.Favorite || reloadedSaved.Params.RotateDeg != 270 || reloadedSaved.Params.RimGlow != 0.45 {
		t.Fatalf("custom preset state did not persist across reload: %+v", reloadedSaved)
	}

	// 5. 删除自定义预设（内置预设禁止删除）
	if err := reloadedSvc.DeletePreset("builtin-classic-circle"); err == nil {
		t.Fatalf("expected DeletePreset on built-in preset to return error")
	}
	if err := reloadedSvc.DeletePreset(dupCustom.ID); err != nil {
		t.Fatalf("DeletePreset(dupCustom) failed: %v", err)
	}
	if len(reloadedSvc.ListPresets()) != baseCount+2 {
		t.Fatalf("expected %d presets after delete, got %d", baseCount+2, len(reloadedSvc.ListPresets()))
	}
}

func TestExportAndImportPresetsJSONRoundTrip(t *testing.T) {
	srcSvc := newPresetServiceWithDir(t.TempDir())
	t.Cleanup(func() { _ = srcSvc.Close() })

	p1 := model.DefaultFisheyeParams()
	p1.Fisheye = 2.15
	p1.RotateDeg = 90
	p1.Temperature = -0.25
	p1.RimGlow = 0.65
	p1.SidesMode = "grid"

	c1, err := srcSvc.SavePreset("导出测试机位 A", "带旋转与霓虹光环", "creative", []string{"霓虹", "90度"}, p1)
	if err != nil {
		t.Fatalf("SavePreset c1 failed: %v", err)
	}

	// 导出全部自定义预设（ids == nil）
	exportedJSON, err := srcSvc.ExportPresetsJSON(nil)
	if err != nil {
		t.Fatalf("ExportPresetsJSON(nil) failed: %v", err)
	}

	var env PresetExportEnvelope
	if err := json.Unmarshal([]byte(exportedJSON), &env); err != nil {
		t.Fatalf("failed to unmarshal exported envelope: %v", err)
	}
	if env.Version != 1 || env.ExportedAt == "" || len(env.Presets) != 1 {
		t.Fatalf("unexpected export envelope: %+v", env)
	}

	// 将导出封装包导入全新的目标 PresetService 实例
	dstDir := t.TempDir()
	dstSvc := newPresetServiceWithDir(dstDir)
	t.Cleanup(func() { _ = dstSvc.Close() })
	baseCount := len(dstSvc.ListPresets())
	afterImport, err := dstSvc.ImportPresetsJSON(exportedJSON)
	if err != nil {
		t.Fatalf("ImportPresetsJSON(envelope) failed: %v", err)
	}
	if len(afterImport) != baseCount+1 {
		t.Fatalf("expected %d presets after envelope import, got %d", baseCount+1, len(afterImport))
	}

	imported := afterImport[len(afterImport)-1]
	if imported.BuiltIn || !strings.HasPrefix(imported.ID, "user-") || imported.ID == c1.ID {
		t.Fatalf("expected fresh user-* ID on imported preset, got %q (orig=%q)", imported.ID, c1.ID)
	}
	if imported.Name != "导出测试机位 A" || imported.Category != "creative" {
		t.Fatalf("imported metadata mismatch: %+v", imported)
	}
	if imported.Params.RotateDeg != 90 || imported.Params.Temperature != -0.25 || imported.Params.RimGlow != 0.65 || imported.Params.SidesMode != "grid" {
		t.Fatalf("imported params mismatch: %+v", imported.Params)
	}

	// 同时测试直接导入 JSON 数组（含不完整参数字段及伪造 builtIn=true 防护）
	rawArrayJSON := `[
		{
			"id": "builtin-classic-circle",
			"name": "外部直传数组预设",
			"builtIn": true,
			"tags": ["外部导入"],
			"params": {
				"fisheye": 1.77,
				"rimGlow": 0.35,
				"temperature": 0.12
			}
		}
	]`
	afterArrayImport, err := dstSvc.ImportPresetsJSON(rawArrayJSON)
	if err != nil {
		t.Fatalf("ImportPresetsJSON(array) failed: %v", err)
	}
	if len(afterArrayImport) != baseCount+2 {
		t.Fatalf("expected %d presets after array import, got %d", baseCount+2, len(afterArrayImport))
	}
	last := afterArrayImport[len(afterArrayImport)-1]
	if last.BuiltIn || !strings.HasPrefix(last.ID, "user-") {
		t.Fatalf("imported array preset must force BuiltIn=false and fresh user-* ID, got %+v", last)
	}
	// 省略字段如 Zoom (1.04) 与 Contrast (1.0) 必须保留默认光学值
	if last.Params.Fisheye != 1.77 || last.Params.Zoom != 1.04 || last.Params.Contrast != 1.0 {
		t.Fatalf("expected partial JSON params to merge onto DefaultFisheyeParams, got %+v", last.Params)
	}
}

func TestGenerateOBSShaderExtendedParams(t *testing.T) {
	svc := newPresetServiceWithDir(t.TempDir())
	t.Cleanup(func() { _ = svc.Close() })

	// 默认实体猫眼参数应输出 RIM_STYLE=8 与实体猫眼光学反光逻辑
	defCode := svc.GenerateOBSShaderText(model.DefaultFisheyeParams())
	for _, tok := range []string{"#define CIRCLE_R     1.38", "#define FISHEYE      1.5", "#define RIM_STYLE     8", "applyRimStyle(", "bevelScene"} {
		if !strings.Contains(defCode, tok) {
			t.Fatalf("expected default cateye shader to contain %q, got:\n%s", tok, defCode)
		}
	}

	// 原版经典小圆镜参数不得输出扩展宏定义，保持与原版 obs-fisheye 100% 兼容
	classicCode := svc.GenerateOBSShaderText(model.ClassicFisheyeParams())
	if strings.Contains(classicCode, "ROTATE_DEG") || strings.Contains(classicCode, "RIM_GLOW") || strings.Contains(classicCode, "TEMPERATURE") || strings.Contains(classicCode, "RIM_STYLE") {
		t.Fatalf("expected classic shader to omit extended defines when zero, got:\n%s", classicCode)
	}

	// 非零扩展参数必须正确输出对应宏定义与 HLSL 计算逻辑
	ext := model.ClassicFisheyeParams()
	ext.RotateDeg = 180
	ext.Temperature = 0.18
	ext.RimGlow = 0.65
	extCode := svc.GenerateOBSShaderText(ext)
	for _, token := range []string{
		"#define ROTATE_DEG   180",
		"#define TEMPERATURE  0.18",
		"#define RIM_GLOW     0.65",
		"if (ROTATE_DEG == 90)",
		"if (abs(TEMPERATURE) > 0.001)",
		"if (RIM_GLOW > 0.001)",
	} {
		if !strings.Contains(extCode, token) {
			t.Fatalf("extended OBS shader missing expected token %q:\n%s", token, extCode)
		}
	}

	// 验证所有创意镜圈风格均能输出对应 HLSL 程序化代码
	rimStyles := []struct {
		name  string
		code  string
		token string
	}{
		{"rainbow", "#define RIM_STYLE     1", "spectralColor"},
		{"manhole", "#define RIM_STYLE     2", "manholeHeight"},
		{"lensbarrel", "#define RIM_STYLE     3", "knurlBand"},
		{"neon", "#define RIM_STYLE     4", "techArc"},
		{"filmburn", "#define RIM_STYLE     5", "screenLeak"},
		{"frost", "#define RIM_STYLE     6", "ridgeVein"},
		{"radar", "#define RIM_STYLE     7", "cardNotch"},
		{"cateye", "#define RIM_STYLE     8", "bevelScene"},
	}
	for _, rs := range rimStyles {
		p := model.DefaultFisheyeParams()
		p.RimStyle = rs.name
		p.RimIntensity = 1.0
		p.RimWidth = 1.1
		p.RimHue = 30
		p.RimSpeed = 0.4
		code := svc.GenerateOBSShaderText(p)
		for _, tok := range []string{rs.code, "#define RIM_INTENSITY 1.0", "#define RIM_WIDTH     1.1", "applyRimStyle(", rs.token} {
			if !strings.Contains(code, tok) {
				t.Fatalf("rimStyle=%s shader missing expected token %q", rs.name, tok)
			}
		}
	}
}

func TestSaveSnapshotPNG(t *testing.T) {
	tmpDir := t.TempDir()
	t.Chdir(tmpDir)

	img := image.NewRGBA(image.Rect(0, 0, 16, 16))
	for y := 0; y < 16; y++ {
		for x := 0; x < 16; x++ {
			img.SetRGBA(x, y, color.RGBA{R: 200, G: 140, B: 80, A: 255})
		}
	}
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatalf("png.Encode failed: %v", err)
	}

	dataURL := "data:image/png;base64," + base64.StdEncoding.EncodeToString(pngBuf.Bytes())
	svc := newPresetServiceWithDir(t.TempDir())
	t.Cleanup(func() { _ = svc.Close() })

	savedPath, err := svc.SaveSnapshotPNG(dataURL)
	if err != nil {
		t.Fatalf("SaveSnapshotPNG failed: %v", err)
	}
	if !filepath.IsAbs(savedPath) {
		t.Fatalf("expected absolute path, got %q", savedPath)
	}
	if filepath.Base(filepath.Dir(savedPath)) != "snapshots" {
		t.Fatalf("expected file inside snapshots/ directory, got %q", savedPath)
	}

	nameRe := regexp.MustCompile(`^fisheye_\d{8}_\d{6}\.png$`)
	if !nameRe.MatchString(filepath.Base(savedPath)) {
		t.Fatalf("unexpected snapshot filename %q, expected fisheye_<YYYYMMDD_HHMMSS>.png", filepath.Base(savedPath))
	}

	onDisk, err := os.ReadFile(savedPath)
	if err != nil {
		t.Fatalf("failed to read saved snapshot PNG: %v", err)
	}
	if !bytes.Equal(onDisk, pngBuf.Bytes()) {
		t.Fatalf("saved PNG bytes do not match original encoded PNG")
	}

	if _, err := svc.SaveSnapshotPNG("data:image/jpeg;base64,AAAA"); err == nil {
		t.Fatalf("expected error for non-PNG data URL")
	}
}

func TestPresetServiceMigratesLegacyV2JSONToSQLite(t *testing.T) {
	storeDir := t.TempDir()
	legacyJSON := `{
		"version": 2,
		"builtInFavorites": {
			"builtin-classic-circle": false,
			"builtin-gallery-white": true
		},
		"userPresets": [
			{
				"id": "user-from-json",
				"name": "历史 JSON 自定义机位",
				"description": "升级 SQLite 时自动无损迁移",
				"category": "portrait",
				"tags": ["历史迁移"],
				"favorite": true,
				"builtIn": false,
				"params": {
					"fisheye": 1.66,
					"circleR": 1.24,
					"rotateDeg": 90
				}
			}
		]
	}`
	if err := os.WriteFile(filepath.Join(storeDir, "presets_v2.json"), []byte(legacyJSON), 0o644); err != nil {
		t.Fatalf("write legacy presets_v2.json failed: %v", err)
	}

	svc := newPresetServiceWithDir(storeDir)
	t.Cleanup(func() { _ = svc.Close() })

	list := svc.ListPresets()
	migrated := findPresetByID(t, list, "user-from-json")
	if migrated.Name != "历史 JSON 自定义机位" || migrated.Params.Fisheye != 1.66 || migrated.Params.RotateDeg != 90 || !migrated.Favorite {
		t.Fatalf("unexpected migrated preset: %+v", migrated)
	}
	if findPresetByID(t, list, "builtin-classic-circle").Favorite != false {
		t.Fatalf("expected migrated builtIn favorite=false for builtin-classic-circle")
	}
	if findPresetByID(t, list, "builtin-gallery-white").Favorite != true {
		t.Fatalf("expected migrated builtIn favorite=true for builtin-gallery-white")
	}
}
