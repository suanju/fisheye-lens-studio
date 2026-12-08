package service

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"fisheye_lens/internal/model"
	"fisheye_lens/internal/shader"
	"fisheye_lens/internal/storage"
)

type presetStoreFileV2 struct {
	Version          int             `json:"version"`
	BuiltInFavorites map[string]bool `json:"builtInFavorites,omitempty"`
	UserPresets      []model.Preset  `json:"userPresets"`
}

// PresetExportEnvelope 封装导出的预设集合及导出时间元数据，便于备份与跨机分享。
type PresetExportEnvelope struct {
	Version    int            `json:"version"`
	ExportedAt string         `json:"exportedAt"`
	Presets    []model.Preset `json:"presets"`
}

// PresetService 负责管理内置与自定义光学预设、JSON 导入导出、OBS .shader 生成以及 PNG 快照保存。
type PresetService struct {
	mu                sync.RWMutex
	store             *storage.Store
	ownsStore         bool
	storagePath       string
	legacyStoragePath string
	presets           []model.Preset
	idSeq             uint64
}

func NewPresetService() *PresetService {
	return newPresetServiceWithDir(storage.DefaultConfigDir())
}

// NewPresetServiceWithStore 复用应用共享的 SQLite 数据库实例管理光学预设与收藏状态。
func NewPresetServiceWithStore(store *storage.Store) *PresetService {
	dir := storage.DefaultConfigDir()
	if store != nil && store.Dir() != "" {
		dir = store.Dir()
	}
	svc := &PresetService{
		store:             store,
		ownsStore:         false,
		storagePath:       filepath.Join(dir, "presets_v2.json"),
		legacyStoragePath: filepath.Join(dir, "presets.json"),
		presets:           builtInPresets(),
	}
	svc.loadPersistedState()
	return svc
}

func newPresetServiceWithDir(dir string) *PresetService {
	_ = os.MkdirAll(dir, 0o755)
	st, _ := storage.OpenDir(dir)

	svc := &PresetService{
		store:             st,
		ownsStore:         st != nil,
		storagePath:       filepath.Join(dir, "presets_v2.json"),
		legacyStoragePath: filepath.Join(dir, "presets.json"),
		presets:           builtInPresets(),
	}
	svc.loadPersistedState()
	return svc
}

func (s *PresetService) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ownsStore && s.store != nil {
		err := s.store.Close()
		s.store = nil
		return err
	}
	return nil
}

func builtInPresets() []model.Preset {
	cateyeDefault := model.DefaultFisheyeParams()
	base := model.ClassicFisheyeParams()

	galleryWhite := base
	galleryWhite.SidesMode = "white"
	galleryWhite.CircleR = 0.92
	galleryWhite.Fisheye = 1.38
	galleryWhite.RimDark = 0.72
	galleryWhite.Contrast = 1.06

	closeupDome := base
	closeupDome.Fisheye = 1.68
	closeupDome.Zoom = 1.22
	closeupDome.CircleScale = 1.16
	closeupDome.Temperature = 0.08
	closeupDome.Brightness = 0.03
	closeupDome.BgBlur = 36
	closeupDome.BgDark = 0.55

	softPortrait := base
	softPortrait.Fisheye = 0.85
	softPortrait.Zoom = 1.06
	softPortrait.CircleR = 1.02
	softPortrait.EdgeBlur = 0.22
	softPortrait.Vignette = 0.20

	squareDesk := base
	squareDesk.CropMode = "1:1"
	squareDesk.SrcAspect = 1.0
	squareDesk.CircleScale = 1.04
	squareDesk.CircleR = 0.96
	squareDesk.Fisheye = 1.50

	vintageOptic := base
	vintageOptic.Fisheye = 1.55
	vintageOptic.Chroma = 0.36
	vintageOptic.Temperature = 0.16
	vintageOptic.Contrast = 1.10
	vintageOptic.Saturation = 0.90
	vintageOptic.Vignette = 0.50
	vintageOptic.RimDark = 0.65
	vintageOptic.EdgeBlur = 0.55

	noirPeephole := base
	noirPeephole.SidesMode = "black"
	noirPeephole.Fisheye = 1.85
	noirPeephole.Zoom = 1.25
	noirPeephole.Temperature = -0.16
	noirPeephole.Contrast = 1.18
	noirPeephole.Saturation = 0.84
	noirPeephole.Vignette = 0.62
	noirPeephole.RimDark = 0.80
	noirPeephole.Chroma = 0.22

	crystalSphere := base
	crystalSphere.SidesMode = "ambient"
	crystalSphere.CustomBgColor = "#1d4ed8"
	crystalSphere.Fisheye = 2.32
	crystalSphere.Zoom = 1.05
	crystalSphere.CircleR = 0.95
	crystalSphere.EdgeBlur = 0.62
	crystalSphere.Chroma = 0.40
	crystalSphere.RimGlow = 0.52

	cyberGrid := base
	cyberGrid.SidesMode = "grid"
	cyberGrid.CustomBgColor = "#2563eb"
	cyberGrid.Fisheye = 1.56
	cyberGrid.Zoom = 1.14
	cyberGrid.RimGlow = 0.70
	cyberGrid.Temperature = -0.10
	cyberGrid.Saturation = 1.14
	cyberGrid.Contrast = 1.08

	alphaOverlay := base
	alphaOverlay.Transparent = true
	alphaOverlay.CropMode = "1:1"
	alphaOverlay.SrcAspect = 1.0
	alphaOverlay.SidesMode = "black"
	alphaOverlay.Fisheye = 1.48
	alphaOverlay.Zoom = 1.15
	alphaOverlay.Feather = 0.018

	prismRainbow := base
	prismRainbow.RimStyle = "rainbow"
	prismRainbow.RimIntensity = 1.05
	prismRainbow.RimWidth = 1.08
	prismRainbow.RimHue = 0.0
	prismRainbow.RimSpeed = 0.20
	prismRainbow.Fisheye = 1.54
	prismRainbow.Zoom = 1.10
	prismRainbow.CircleR = 0.96
	prismRainbow.Chroma = 0.24
	prismRainbow.RimDark = 0.62
	prismRainbow.Vignette = 0.36
	prismRainbow.BgDark = 0.58

	ironManhole := base
	ironManhole.RimStyle = "manhole"
	ironManhole.RimIntensity = 1.05
	ironManhole.RimWidth = 1.08
	ironManhole.RimHue = 0.0
	ironManhole.RimSpeed = 0.0
	ironManhole.Fisheye = 1.72
	ironManhole.Zoom = 1.12
	ironManhole.CircleR = 0.93
	ironManhole.Contrast = 1.10
	ironManhole.Saturation = 0.92
	ironManhole.Temperature = -0.04
	ironManhole.Vignette = 0.42
	ironManhole.RimDark = 0.45
	ironManhole.BgDark = 0.62

	leicaBarrel := base
	leicaBarrel.RimStyle = "lensbarrel"
	leicaBarrel.RimIntensity = 0.95
	leicaBarrel.RimWidth = 1.00
	leicaBarrel.RimHue = 0.0
	leicaBarrel.RimSpeed = 0.0
	leicaBarrel.Fisheye = 1.42
	leicaBarrel.Zoom = 1.10
	leicaBarrel.CircleR = 0.94
	leicaBarrel.Contrast = 1.08
	leicaBarrel.Saturation = 0.94
	leicaBarrel.Temperature = 0.06
	leicaBarrel.Vignette = 0.38
	leicaBarrel.RimDark = 0.50
	leicaBarrel.BgDark = 0.52

	cyberNeonRim := base
	cyberNeonRim.RimStyle = "neon"
	cyberNeonRim.RimIntensity = 1.00
	cyberNeonRim.RimWidth = 1.02
	cyberNeonRim.RimHue = 0.0
	cyberNeonRim.RimSpeed = 0.65
	cyberNeonRim.SidesMode = "black"
	cyberNeonRim.Fisheye = 1.62
	cyberNeonRim.Zoom = 1.14
	cyberNeonRim.CircleR = 0.95
	cyberNeonRim.Contrast = 1.08
	cyberNeonRim.Saturation = 1.12
	cyberNeonRim.Temperature = -0.08
	cyberNeonRim.RimDark = 0.52

	lomoFilmBurn := base
	lomoFilmBurn.RimStyle = "filmburn"
	lomoFilmBurn.RimIntensity = 0.95
	lomoFilmBurn.RimWidth = 1.10
	lomoFilmBurn.RimHue = 0.0
	lomoFilmBurn.RimSpeed = 0.35
	lomoFilmBurn.Fisheye = 1.58
	lomoFilmBurn.Zoom = 1.12
	lomoFilmBurn.CircleR = 0.96
	lomoFilmBurn.Chroma = 0.28
	lomoFilmBurn.Temperature = 0.14
	lomoFilmBurn.Contrast = 1.08
	lomoFilmBurn.Saturation = 0.96
	lomoFilmBurn.Vignette = 0.44
	lomoFilmBurn.RimDark = 0.58
	lomoFilmBurn.BgDark = 0.58

	glacierFrost := base
	glacierFrost.RimStyle = "frost"
	glacierFrost.RimIntensity = 0.96
	glacierFrost.RimWidth = 1.06
	glacierFrost.RimHue = 0.0
	glacierFrost.RimSpeed = 0.28
	glacierFrost.SidesMode = "ambient"
	glacierFrost.CustomBgColor = "#38bdf8"
	glacierFrost.Fisheye = 1.40
	glacierFrost.Zoom = 1.10
	glacierFrost.CircleR = 0.96
	glacierFrost.Temperature = -0.14
	glacierFrost.Brightness = 0.02
	glacierFrost.Contrast = 1.04
	glacierFrost.Vignette = 0.28
	glacierFrost.RimDark = 0.35
	glacierFrost.BgDark = 0.42

	tacticalScope := base
	tacticalScope.RimStyle = "radar"
	tacticalScope.RimIntensity = 0.96
	tacticalScope.RimWidth = 1.00
	tacticalScope.RimHue = 0.0
	tacticalScope.RimSpeed = 0.45
	tacticalScope.SidesMode = "grid"
	tacticalScope.CustomBgColor = "#10b981"
	tacticalScope.Fisheye = 1.54
	tacticalScope.Zoom = 1.14
	tacticalScope.CircleR = 0.93
	tacticalScope.Temperature = -0.10
	tacticalScope.Contrast = 1.12
	tacticalScope.Saturation = 0.90
	tacticalScope.Vignette = 0.40
	tacticalScope.RimDark = 0.52
	tacticalScope.BgDark = 0.55

	now := time.Now().Format(time.RFC3339)
	return []model.Preset{
		{
			ID:          "builtin-clipon-cateye",
			Name:        "抖音外置大猫眼鱼眼",
			Description: "1:1 复刻实体外置广角鱼眼镜头：超大满幅圆径、暖琥珀→冰蓝光学色散、玻璃斜边内反光与柔焦暗调镜筒",
			Category:    "classic",
			Tags:        []string{"默认推荐", "实体猫眼", "9:16", "光学色散"},
			Favorite:    true,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      cateyeDefault,
		},
		{
			ID:          "builtin-classic-circle",
			Name:        "标准 9:16 小圆镜",
			Description: "复刻 obs-fisheye 默认手感：1.45 指数凸起 + 两侧高斯模糊压暗留白",
			Category:    "classic",
			Tags:        []string{"原版复刻", "9:16", "模糊底"},
			Favorite:    true,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      base,
		},
		{
			ID:          "builtin-gallery-white",
			Name:        "极简画廊白底圆镜",
			Description: "纯白画廊留白背景搭配加深镜筒暗边，呈现干净明亮的杂志画册质感",
			Category:    "classic",
			Tags:        []string{"纯白留白", "杂志感"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      galleryWhite,
		},
		{
			ID:          "builtin-closeup-dome",
			Name:        "抖音半身大圆镜特写",
			Description: "更强中心凸起与画布放大倍率，叠加微暖肤色提亮，适合直播伴侣半身主讲",
			Category:    "portrait",
			Tags:        []string{"人像特写", "大圆镜", "暖肤"},
			Favorite:    true,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      closeupDome,
		},
		{
			ID:          "builtin-soft-portrait",
			Name:        "自然微广角人像镜",
			Description: "温和 0.85 低畸变球面曲线与轻柔暗角，兼顾小圆镜构图与自然五官比例",
			Category:    "portrait",
			Tags:        []string{"轻畸变", "颜值直播"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      softPortrait,
		},
		{
			ID:          "builtin-square-desk",
			Name:        "1:1 满圆桌面好物秀",
			Description: "1:1 方画幅裁切配合满圆比例放大，适合手播开箱、数码桌搭与好物微距展示",
			Category:    "portrait",
			Tags:        []string{"1:1", "手播好物", "大满圆"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      squareDesk,
		},
		{
			ID:          "builtin-vintage-optic",
			Name:        "复古胶片色散猫眼",
			Description: "叠加 0.36 径向红蓝光学色散与暖调低饱和胶片暗角，营造经典老镜头猫眼感",
			Category:    "cinema",
			Tags:        []string{"色散彩边", "暖调胶片"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      vintageOptic,
		},
		{
			ID:          "builtin-noir-peephole",
			Name:        "暗房冷调电影窥视镜",
			Description: "纯黑遮罩搭配强烈球面凸起、冷青色温与高反差重暗角，呈现电影感窥视视角",
			Category:    "cinema",
			Tags:        []string{"高反差", "冷调纯黑"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      noirPeephole,
		},
		{
			ID:          "builtin-crystal-sphere",
			Name:        "超广角水晶球流光",
			Description: "2.32 极限水晶球凸起畸变，配合边缘折射色散、玻璃光环与深蓝氛围晕染背景",
			Category:    "creative",
			Tags:        []string{"极限凸起", "氛围晕染"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      crystalSphere,
		},
		{
			ID:          "builtin-cyber-grid",
			Name:        "赛博霓虹导播暗格",
			Description: "科技感导播暗格背景叠加高强度霓虹镜圈光环与冷调高饱和色彩，适合电竞与科技播客",
			Category:    "creative",
			Tags:        []string{"科技网格", "霓虹光环"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      cyberGrid,
		},
		{
			ID:          "builtin-alpha-overlay",
			Name:        "圆外透明游戏悬浮挂件",
			Description: "1:1 圆外 Alpha 透明通道直出，配合 UnityCapture 在直播伴侣或 OBS 中直接叠加于游戏画面",
			Category:    "overlay",
			Tags:        []string{"Alpha透明", "UnityCapture"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      alphaOverlay,
		},
		{
			ID:          "builtin-prism-rainbow",
			Name:        "棱镜彩虹光学圆镜",
			Description: "复刻经典广角玻璃边缘分光色散：暖红金内晕自然过渡至青靛紫七彩光谱环",
			Category:    "creative",
			Tags:        []string{"棱镜彩虹", "光学色散", "镜圈特效"},
			Favorite:    true,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      prismRainbow,
		},
		{
			ID:          "builtin-iron-manhole",
			Name:        "街头铸铁井盖鱼眼",
			Description: "重工业立体防滑铸铁井盖镜框：含交错凸齿、锈蚀包浆、撬孔与内沿投影",
			Category:    "creative",
			Tags:        []string{"铸铁井盖", "街头嘻哈", "工业质感"},
			Favorite:    true,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      ironManhole,
		},
		{
			ID:          "builtin-leica-barrel",
			Name:        "徕卡金属滚花镜筒",
			Description: "拉丝阳极氧化黑铝镜筒叠加精密滚花、装饰红金细环与光学镀膜反光",
			Category:    "cinema",
			Tags:        []string{"金属镜筒", "滚花质感", "镀膜反光"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      leicaBarrel,
		},
		{
			ID:          "builtin-cyber-neon-rim",
			Name:        "赛博双色等离子霓虹",
			Description: "纯黑舞台背景叠加旋转青粉双色霓虹核心与悬浮科技弧段，适合电竞与音乐直播",
			Category:    "creative",
			Tags:        []string{"赛博流光", "双色霓虹", "动态光弧"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      cyberNeonRim,
		},
		{
			ID:          "builtin-lomo-filmburn",
			Name:        "复古 Lomo 漏光胶片镜",
			Description: "模拟 16mm 复古玩具鱼眼相机红橙漏光晕染与胶片颗粒，营造浓郁氛围感",
			Category:    "cinema",
			Tags:        []string{"胶片漏光", "Lomo", "暖调氛围"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      lomoFilmBurn,
		},
		{
			ID:          "builtin-glacier-frost",
			Name:        "冰晶霜华雪境圆镜",
			Description: "半透明结晶冰脉沿圆周自然向内蔓延，叠加微光雪晶闪烁与冰蓝氛围背景",
			Category:    "creative",
			Tags:        []string{"冰晶霜华", "冬日氛围", "半透明霜边"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      glacierFrost,
		},
		{
			ID:          "builtin-tactical-scope",
			Name:        "战术取景目镜刻度圈",
			Description: "直出虚拟摄像头的 72 格方位刻度目镜、四向测距括号与柔和雷达扫频微光",
			Category:    "creative",
			Tags:        []string{"战术目镜", "刻度环", "科幻取景"},
			Favorite:    false,
			BuiltIn:     true,
			UpdatedAt:   now,
			Params:      tacticalScope,
		},
	}
}

func normalizeCategory(cat string) string {
	switch strings.ToLower(strings.TrimSpace(cat)) {
	case "classic", "portrait", "cinema", "creative", "overlay", "custom":
		return strings.ToLower(strings.TrimSpace(cat))
	default:
		return "custom"
	}
}

func sanitizeTags(tags []string) []string {
	if len(tags) == 0 {
		return []string{}
	}
	out := make([]string, 0, len(tags))
	seen := make(map[string]bool, len(tags))
	for _, raw := range tags {
		t := strings.TrimSpace(raw)
		if t == "" {
			continue
		}
		key := strings.ToLower(t)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, t)
	}
	return out
}

func clampFloat(v, lo, hi float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return lo
	}
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func normalizeFisheyeParams(p model.FisheyeParams) model.FisheyeParams {
	defaults := model.DefaultFisheyeParams()

	if p.SrcAspect <= 0.05 || math.IsNaN(p.SrcAspect) {
		p.SrcAspect = defaults.SrcAspect
	} else {
		p.SrcAspect = clampFloat(p.SrcAspect, 0.2, 4.0)
	}
	if p.CircleR <= 0.05 || math.IsNaN(p.CircleR) {
		p.CircleR = defaults.CircleR
	} else {
		p.CircleR = clampFloat(p.CircleR, 0.1, 2.5)
	}
	if p.Zoom <= 0.05 || math.IsNaN(p.Zoom) {
		p.Zoom = defaults.Zoom
	} else {
		p.Zoom = clampFloat(p.Zoom, 0.2, 4.0)
	}
	if p.CircleScale <= 0.05 || math.IsNaN(p.CircleScale) {
		p.CircleScale = defaults.CircleScale
	} else {
		p.CircleScale = clampFloat(p.CircleScale, 0.2, 3.0)
	}
	if p.Contrast <= 0.05 || math.IsNaN(p.Contrast) {
		p.Contrast = defaults.Contrast
	} else {
		p.Contrast = clampFloat(p.Contrast, 0.2, 3.0)
	}

	p.Fisheye = clampFloat(p.Fisheye, 0.0, 4.0)
	p.Feather = clampFloat(p.Feather, 0.0, 0.5)
	p.Vignette = clampFloat(p.Vignette, 0.0, 1.0)
	p.RimDark = clampFloat(p.RimDark, 0.0, 1.0)
	p.EdgeBlur = clampFloat(p.EdgeBlur, 0.0, 1.0)
	p.Chroma = clampFloat(p.Chroma, 0.0, 1.0)
	p.BgBlur = clampFloat(p.BgBlur, 0.0, 120.0)
	p.BgDark = clampFloat(p.BgDark, 0.0, 0.98)
	p.PanX = clampFloat(p.PanX, -1.0, 1.0)
	p.PanY = clampFloat(p.PanY, -1.0, 1.0)
	p.Brightness = clampFloat(p.Brightness, -0.8, 0.8)
	p.Saturation = clampFloat(p.Saturation, 0.0, 3.0)
	p.Temperature = clampFloat(p.Temperature, -0.5, 0.5)
	p.RimGlow = clampFloat(p.RimGlow, 0.0, 1.0)

	rawRimStyle := strings.ToLower(strings.TrimSpace(p.RimStyle))
	switch rawRimStyle {
	case "cateye", "classic", "rainbow", "manhole", "lensbarrel", "neon", "filmburn", "frost", "radar":
		p.RimStyle = rawRimStyle
	default:
		p.RimStyle = defaults.RimStyle
	}

	if math.IsNaN(p.RimIntensity) || (rawRimStyle == "" && p.RimIntensity == 0) {
		p.RimIntensity = defaults.RimIntensity
	} else {
		p.RimIntensity = clampFloat(p.RimIntensity, 0.0, 1.5)
	}
	if p.RimWidth <= 0.05 || math.IsNaN(p.RimWidth) {
		p.RimWidth = defaults.RimWidth
	} else {
		p.RimWidth = clampFloat(p.RimWidth, 0.35, 1.85)
	}
	p.RimHue = clampFloat(p.RimHue, -180.0, 180.0)
	p.RimSpeed = clampFloat(p.RimSpeed, 0.0, 2.0)

	rot := ((p.RotateDeg % 360) + 360) % 360
	switch rot {
	case 0, 90, 180, 270:
		p.RotateDeg = rot
	default:
		p.RotateDeg = 0
	}

	switch strings.ToLower(strings.TrimSpace(p.SidesMode)) {
	case "blur", "ambient", "grid", "black", "white", "custom":
		p.SidesMode = strings.ToLower(strings.TrimSpace(p.SidesMode))
	default:
		p.SidesMode = defaults.SidesMode
	}

	switch strings.ToLower(strings.TrimSpace(p.CropMode)) {
	case "9:16", "3:4", "1:1", "source":
		p.CropMode = strings.ToLower(strings.TrimSpace(p.CropMode))
	default:
		p.CropMode = defaults.CropMode
	}

	if strings.TrimSpace(p.CustomBgColor) == "" {
		p.CustomBgColor = defaults.CustomBgColor
	}

	return p
}

func clonePreset(p model.Preset) model.Preset {
	tags := make([]string, len(p.Tags))
	copy(tags, p.Tags)
	p.Tags = tags
	return p
}

func (s *PresetService) nextUserPresetIDLocked() string {
	existing := make(map[string]bool, len(s.presets))
	for _, p := range s.presets {
		existing[p.ID] = true
	}
	ms := time.Now().UnixMilli()
	candidate := fmt.Sprintf("user-%d", ms)
	if !existing[candidate] && s.idSeq == 0 {
		s.idSeq++
		return candidate
	}
	for {
		s.idSeq++
		candidate = fmt.Sprintf("user-%d-%d", ms, s.idSeq)
		if !existing[candidate] {
			return candidate
		}
	}
}

func (s *PresetService) loadPersistedState() {
	if s.store != nil {
		_, _ = s.store.MigrateLegacyPresetFiles(s.storagePath, s.legacyStoragePath)
		if favs, users, err := s.store.LoadPresetsState(); err == nil {
			for i := range s.presets {
				if s.presets[i].BuiltIn {
					if fav, ok := favs[s.presets[i].ID]; ok {
						s.presets[i].Favorite = fav
					}
				}
			}
			for _, p := range users {
				if p.BuiltIn {
					continue
				}
				if p.ID == "" {
					p.ID = s.nextUserPresetIDLocked()
				}
				p.Category = normalizeCategory(p.Category)
				p.Tags = sanitizeTags(p.Tags)
				p.Params = normalizeFisheyeParams(p.Params)
				s.presets = append(s.presets, p)
			}
			return
		}
	}

	if raw, err := os.ReadFile(s.storagePath); err == nil {
		var store presetStoreFileV2
		if jsonErr := json.Unmarshal(raw, &store); jsonErr == nil {
			for i := range s.presets {
				if s.presets[i].BuiltIn {
					if fav, ok := store.BuiltInFavorites[s.presets[i].ID]; ok {
						s.presets[i].Favorite = fav
					}
				}
			}
			for _, p := range store.UserPresets {
				if p.BuiltIn {
					continue
				}
				if p.ID == "" {
					p.ID = s.nextUserPresetIDLocked()
				}
				p.Category = normalizeCategory(p.Category)
				p.Tags = sanitizeTags(p.Tags)
				p.Params = normalizeFisheyeParams(p.Params)
				s.presets = append(s.presets, p)
			}
			return
		}
	}

	// 若 presets_v2.json 尚不存在，则兼容迁移旧版 presets.json 中的自定义预设
	if s.legacyStoragePath != "" {
		if raw, err := os.ReadFile(s.legacyStoragePath); err == nil {
			var legacyList []model.Preset
			if jsonErr := json.Unmarshal(raw, &legacyList); jsonErr == nil {
				for _, p := range legacyList {
					if p.BuiltIn {
						continue
					}
					if p.ID == "" {
						p.ID = s.nextUserPresetIDLocked()
					}
					p.Category = normalizeCategory(p.Category)
					p.Tags = sanitizeTags(p.Tags)
					p.Params = normalizeFisheyeParams(p.Params)
					s.presets = append(s.presets, p)
				}
			}
		}
	}
}

func (s *PresetService) persistLocked() error {
	builtInFavorites := make(map[string]bool)
	userPresets := make([]model.Preset, 0)
	for _, p := range s.presets {
		if p.BuiltIn {
			builtInFavorites[p.ID] = p.Favorite
		} else {
			userPresets = append(userPresets, clonePreset(p))
		}
	}
	if s.store != nil {
		return s.store.SavePresetsState(builtInFavorites, userPresets)
	}
	store := presetStoreFileV2{
		Version:          2,
		BuiltInFavorites: builtInFavorites,
		UserPresets:      userPresets,
	}
	raw, err := json.MarshalIndent(store, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(s.storagePath, raw, 0o644)
}

func (s *PresetService) listPresetsLocked() []model.Preset {
	out := make([]model.Preset, len(s.presets))
	for i, p := range s.presets {
		out[i] = clonePreset(p)
	}
	return out
}

func (s *PresetService) ListPresets() []model.Preset {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.listPresetsLocked()
}

func (s *PresetService) SavePreset(name, description, category string, tags []string, params model.FisheyeParams) (model.Preset, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" {
		trimmedName = fmt.Sprintf("自定义预设 %s", time.Now().Format("15:04:05"))
	}

	p := model.Preset{
		ID:          s.nextUserPresetIDLocked(),
		Name:        trimmedName,
		Description: strings.TrimSpace(description),
		Category:    normalizeCategory(category),
		Tags:        sanitizeTags(tags),
		Favorite:    false,
		BuiltIn:     false,
		UpdatedAt:   time.Now().Format(time.RFC3339),
		Params:      normalizeFisheyeParams(params),
	}
	s.presets = append(s.presets, p)
	if err := s.persistLocked(); err != nil {
		return clonePreset(p), err
	}
	return clonePreset(p), nil
}

func (s *PresetService) UpdatePreset(id, name, description, category string, tags []string, params model.FisheyeParams) (model.Preset, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	targetID := strings.TrimSpace(id)
	for i := range s.presets {
		if s.presets[i].ID != targetID {
			continue
		}
		if s.presets[i].BuiltIn {
			return model.Preset{}, fmt.Errorf("built-in preset %q cannot be modified directly", targetID)
		}
		trimmedName := strings.TrimSpace(name)
		if trimmedName == "" {
			trimmedName = s.presets[i].Name
		}
		s.presets[i].Name = trimmedName
		s.presets[i].Description = strings.TrimSpace(description)
		s.presets[i].Category = normalizeCategory(category)
		s.presets[i].Tags = sanitizeTags(tags)
		s.presets[i].UpdatedAt = time.Now().Format(time.RFC3339)
		s.presets[i].Params = normalizeFisheyeParams(params)

		updated := clonePreset(s.presets[i])
		if err := s.persistLocked(); err != nil {
			return updated, err
		}
		return updated, nil
	}

	return model.Preset{}, fmt.Errorf("preset %q not found", targetID)
}

func (s *PresetService) DuplicatePreset(id string) (model.Preset, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	targetID := strings.TrimSpace(id)
	for _, src := range s.presets {
		if src.ID != targetID {
			continue
		}
		dupCategory := src.Category
		if src.BuiltIn || dupCategory == "" {
			dupCategory = "custom"
		}
		dup := model.Preset{
			ID:          s.nextUserPresetIDLocked(),
			Name:        fmt.Sprintf("%s 副本", src.Name),
			Description: src.Description,
			Category:    normalizeCategory(dupCategory),
			Tags:        sanitizeTags(src.Tags),
			Favorite:    false,
			BuiltIn:     false,
			UpdatedAt:   time.Now().Format(time.RFC3339),
			Params:      normalizeFisheyeParams(src.Params),
		}
		s.presets = append(s.presets, dup)
		if err := s.persistLocked(); err != nil {
			return clonePreset(dup), err
		}
		return clonePreset(dup), nil
	}

	return model.Preset{}, fmt.Errorf("preset %q not found", targetID)
}

func (s *PresetService) ToggleFavoritePreset(id string) ([]model.Preset, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	targetID := strings.TrimSpace(id)
	for i := range s.presets {
		if s.presets[i].ID != targetID {
			continue
		}
		s.presets[i].Favorite = !s.presets[i].Favorite
		if !s.presets[i].BuiltIn {
			s.presets[i].UpdatedAt = time.Now().Format(time.RFC3339)
		}
		if err := s.persistLocked(); err != nil {
			return s.listPresetsLocked(), err
		}
		return s.listPresetsLocked(), nil
	}

	return nil, fmt.Errorf("preset %q not found", targetID)
}

func (s *PresetService) DeletePreset(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	targetID := strings.TrimSpace(id)
	idx := -1
	for i, p := range s.presets {
		if p.ID == targetID {
			if p.BuiltIn {
				return fmt.Errorf("built-in preset %q cannot be deleted", targetID)
			}
			idx = i
			break
		}
	}
	if idx < 0 {
		return fmt.Errorf("preset %q not found", targetID)
	}

	s.presets = append(s.presets[:idx], s.presets[idx+1:]...)
	return s.persistLocked()
}

func (s *PresetService) ExportPresetsJSON(ids []string) (string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	selected := make([]model.Preset, 0)
	if len(ids) == 0 {
		for _, p := range s.presets {
			if !p.BuiltIn {
				selected = append(selected, clonePreset(p))
			}
		}
	} else {
		want := make(map[string]bool, len(ids))
		for _, id := range ids {
			if t := strings.TrimSpace(id); t != "" {
				want[t] = true
			}
		}
		for _, p := range s.presets {
			if want[p.ID] {
				selected = append(selected, clonePreset(p))
			}
		}
		if len(selected) == 0 {
			return "", errors.New("no matching presets found for export")
		}
	}

	envelope := PresetExportEnvelope{
		Version:    1,
		ExportedAt: time.Now().Format(time.RFC3339),
		Presets:    selected,
	}
	raw, err := json.MarshalIndent(envelope, "", "  ")
	if err != nil {
		return "", fmt.Errorf("failed to marshal presets export JSON: %w", err)
	}
	return string(raw), nil
}

func (s *PresetService) ImportPresetsJSON(rawJSON string) ([]model.Preset, error) {
	cleaned := strings.TrimSpace(strings.TrimPrefix(rawJSON, "\uFEFF"))
	if cleaned == "" {
		return nil, errors.New("import JSON is empty")
	}

	var rawItems []json.RawMessage
	if strings.HasPrefix(cleaned, "[") {
		if err := json.Unmarshal([]byte(cleaned), &rawItems); err != nil {
			return nil, fmt.Errorf("invalid preset JSON array: %w", err)
		}
	} else if strings.HasPrefix(cleaned, "{") {
		var env struct {
			Presets []json.RawMessage `json:"presets"`
		}
		if err := json.Unmarshal([]byte(cleaned), &env); err != nil {
			return nil, fmt.Errorf("invalid preset JSON object: %w", err)
		}
		if env.Presets != nil {
			rawItems = env.Presets
		} else {
			// 兼容直接导入单个 Preset JSON 对象
			rawItems = []json.RawMessage{json.RawMessage(cleaned)}
		}
	} else {
		return nil, errors.New("invalid preset JSON: expected object envelope or array")
	}

	if len(rawItems) == 0 {
		return nil, errors.New("no presets found in imported JSON")
	}

	parsed := make([]model.Preset, 0, len(rawItems))
	for idx, rawItem := range rawItems {
		// 先填充默认光学参数，确保导入不完整字段的 JSON 时仍保持有效光学默认值
		item := model.Preset{
			Params: model.DefaultFisheyeParams(),
		}
		if err := json.Unmarshal(rawItem, &item); err != nil {
			return nil, fmt.Errorf("invalid preset at index %d: %w", idx, err)
		}
		parsed = append(parsed, item)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now().Format(time.RFC3339)
	for i, item := range parsed {
		name := strings.TrimSpace(item.Name)
		if name == "" {
			name = fmt.Sprintf("导入预设 #%d", i+1)
		}
		cat := item.Category
		if strings.TrimSpace(cat) == "" {
			cat = "custom"
		}
		imported := model.Preset{
			ID:          s.nextUserPresetIDLocked(),
			Name:        name,
			Description: strings.TrimSpace(item.Description),
			Category:    normalizeCategory(cat),
			Tags:        sanitizeTags(item.Tags),
			Favorite:    item.Favorite,
			BuiltIn:     false,
			UpdatedAt:   now,
			Params:      normalizeFisheyeParams(item.Params),
		}
		s.presets = append(s.presets, imported)
	}

	if err := s.persistLocked(); err != nil {
		return s.listPresetsLocked(), err
	}
	return s.listPresetsLocked(), nil
}

// GenerateOBSShaderText 根据当前实时参数生成对应的 HLSL .shader 着色器文本。
func (s *PresetService) GenerateOBSShaderText(params model.FisheyeParams) string {
	return shader.GenerateOBSShader(params)
}

// SaveSnapshotPNG 解码 "data:image/png;base64,..." 数据 URL，
// 将高清快照保存至当前工作目录下的 snapshots/fisheye_<YYYYMMDD_HHMMSS>.png 并返回绝对路径。
func (s *PresetService) SaveSnapshotPNG(dataURL string) (string, error) {
	trimmed := strings.TrimSpace(dataURL)
	if trimmed == "" {
		return "", errors.New("snapshot data URL is empty")
	}

	const pngPrefix = "data:image/png;base64,"
	rawB64 := trimmed
	if len(trimmed) >= len(pngPrefix) && strings.EqualFold(trimmed[:len(pngPrefix)], pngPrefix) {
		rawB64 = strings.TrimSpace(trimmed[len(pngPrefix):])
	} else if strings.HasPrefix(strings.ToLower(trimmed), "data:") {
		return "", errors.New("unsupported snapshot data URL: expected data:image/png;base64, prefix")
	}

	if rawB64 == "" {
		return "", errors.New("snapshot base64 payload is empty")
	}

	pngBytes, err := base64.StdEncoding.DecodeString(rawB64)
	if err != nil {
		// 兼容未补齐 "=" 填充符的 Base64 字符串
		pngBytes, err = base64.RawStdEncoding.DecodeString(strings.TrimRight(rawB64, "="))
		if err != nil {
			return "", fmt.Errorf("failed to decode snapshot PNG base64: %w", err)
		}
	}
	if len(pngBytes) == 0 {
		return "", errors.New("decoded snapshot PNG is empty")
	}

	absDir, err := filepath.Abs("snapshots")
	if err != nil {
		return "", fmt.Errorf("failed to resolve snapshots directory: %w", err)
	}
	if err := os.MkdirAll(absDir, 0o755); err != nil {
		return "", fmt.Errorf("failed to create snapshots directory: %w", err)
	}

	filename := fmt.Sprintf("fisheye_%s.png", time.Now().Format("20060102_150405"))
	fullPath := filepath.Join(absDir, filename)
	if err := os.WriteFile(fullPath, pngBytes, 0o644); err != nil {
		return "", fmt.Errorf("failed to write snapshot PNG: %w", err)
	}

	return fullPath, nil
}
