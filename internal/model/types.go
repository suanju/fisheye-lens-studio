package model

// FisheyeParams 定义所有光学鱼眼畸变、镜头质感、两侧留白背景及源画面变换参数，
// 默认数学参数与 obs-fisheye 参考实现保持完全一致。
type FisheyeParams struct {
	SrcAspect     float64 `json:"srcAspect"`     // 有效源画面宽高比（例如 9:16 = 0.5625）
	CircleR       float64 `json:"circleR"`       // 圆镜直径占画面短边比例（默认 0.98）
	Fisheye       float64 `json:"fisheye"`       // 指数径向鱼眼凸起强度（默认 1.45）
	Zoom          float64 `json:"zoom"`          // 圆内放大倍率（默认 1.12）
	Feather       float64 `json:"feather"`       // 圆周抗锯齿羽化宽度（默认 0.012）
	Vignette      float64 `json:"vignette"`      // 四次方径向中心暗角强度（默认 0.35）
	RimDark       float64 `json:"rimDark"`       // 外圈镜筒黑边压暗强度（默认 0.55）
	EdgeBlur      float64 `json:"edgeBlur"`      // 圆周径向边缘模糊强度（默认 0.45）
	Chroma        float64 `json:"chroma"`        // 径向红蓝光学色散强度（默认 0.00）
	Transparent   bool    `json:"transparent"`   // true 表示圆外 Alpha 透明，false 表示实色/合成背景
	SidesMode     string  `json:"sidesMode"`     // 两侧填充模式："blur" | "ambient" | "grid" | "black" | "white" | "custom"
	CustomBgColor string  `json:"customBgColor"` // 自定义/氛围/网格背景主色（十六进制）
	BgBlur        float64 `json:"bgBlur"`        // 两侧高斯模糊半径（像素，默认 26）
	BgDark        float64 `json:"bgDark"`        // 两侧背景压暗系数 0..0.9（默认 0.45）

	// OBS 风格源画面变换与色彩校正扩展参数
	CropMode    string  `json:"cropMode"`    // 源预裁剪比例："9:16" | "3:4" | "1:1" | "source"
	CircleScale float64 `json:"circleScale"` // 前景圆镜在输出画布中的整体缩放倍率（默认 1.0）
	PanX        float64 `json:"panX"`        // 源画面水平平移偏移（-0.5..0.5）
	PanY        float64 `json:"panY"`        // 源画面垂直平移偏移（-0.5..0.5）
	MirrorX     bool    `json:"mirrorX"`     // 水平镜像翻转（自拍视角）
	FlipY       bool    `json:"flipY"`       // 垂直倒置翻转
	RotateDeg   int     `json:"rotateDeg"`   // 顺时针象限旋转角度：0 / 90 / 180 / 270（默认 0）
	Brightness  float64 `json:"brightness"`  // 亮度调整 -0.5..0.5（默认 0.0）
	Contrast    float64 `json:"contrast"`    // 对比度调整 0.5..1.8（默认 1.0）
	Saturation  float64 `json:"saturation"`  // 饱和度调整 0.0..2.0（默认 1.0）
	Temperature  float64 `json:"temperature"`  // 冷暖色温微调 -0.5..0.5（默认 0.0）
	RimGlow      float64 `json:"rimGlow"`      // 镜圈边缘微光环强度 0.0..1.0（默认 0.0）
	RimStyle     string  `json:"rimStyle"`     // 镜圈边缘创意特效："cateye" | "classic" | "rainbow" | "manhole" | "lensbarrel" | "neon" | "filmburn" | "frost" | "radar"
	RimIntensity float64 `json:"rimIntensity"` // 镜圈特效强度 0.0..1.5（默认 1.0）
	RimWidth     float64 `json:"rimWidth"`     // 镜圈特效宽度倍率 0.35..1.85（默认 1.0）
	RimHue       float64 `json:"rimHue"`       // 镜圈色调/相位旋转 -180..180°（默认 0.0）
	RimSpeed     float64 `json:"rimSpeed"`     // 镜圈动态流速 0.0..2.0（默认 0.0）
}

// DefaultFisheyeParams 返回 1:1 复刻参考视频实体外置广角鱼眼（大猫眼）镜头的默认光学参数。
func DefaultFisheyeParams() FisheyeParams {
	return FisheyeParams{
		SrcAspect:     0.5625,
		CircleR:       1.38,
		Fisheye:       1.50,
		Zoom:          1.04,
		Feather:       0.026,
		Vignette:      0.14,
		RimDark:       0.14,
		EdgeBlur:      0.50,
		Chroma:        0.14,
		Transparent:   false,
		SidesMode:     "blur",
		CustomBgColor: "#09090b",
		BgBlur:        30,
		BgDark:        0.65,
		CropMode:      "9:16",
		CircleScale:   1.0,
		PanX:          0.0,
		PanY:          0.0,
		MirrorX:       false,
		FlipY:         false,
		RotateDeg:     0,
		Brightness:    0.0,
		Contrast:      1.0,
		Saturation:    1.0,
		Temperature:   0.0,
		RimGlow:       0.0,
		RimStyle:      "cateye",
		RimIntensity:  1.0,
		RimWidth:      1.0,
		RimHue:        0.0,
		RimSpeed:      0.0,
	}
}

// ClassicFisheyeParams 返回原版 obs-fisheye 标准 9:16 独立小圆镜基准光学参数。
func ClassicFisheyeParams() FisheyeParams {
	return FisheyeParams{
		SrcAspect:     0.5625,
		CircleR:       0.98,
		Fisheye:       1.45,
		Zoom:          1.12,
		Feather:       0.012,
		Vignette:      0.35,
		RimDark:       0.55,
		EdgeBlur:      0.45,
		Chroma:        0.00,
		Transparent:   false,
		SidesMode:     "blur",
		CustomBgColor: "#09090b",
		BgBlur:        26,
		BgDark:        0.45,
		CropMode:      "9:16",
		CircleScale:   1.0,
		PanX:          0.0,
		PanY:          0.0,
		MirrorX:       false,
		FlipY:         false,
		RotateDeg:     0,
		Brightness:    0.0,
		Contrast:      1.0,
		Saturation:    1.0,
		Temperature:   0.0,
		RimGlow:       0.0,
		RimStyle:      "classic",
		RimIntensity:  0.85,
		RimWidth:      1.0,
		RimHue:        0.0,
		RimSpeed:      0.0,
	}
}

// VideoOutputConfig 定义 OBS 等效的基础/输出画布分辨率、帧率、像素传输格式与画质增强参数。
type VideoOutputConfig struct {
	CanvasWidth  int     `json:"canvasWidth"`  // 画布宽度（如横屏 1920 或抖音竖屏 1080）
	CanvasHeight int     `json:"canvasHeight"` // 画布高度（如横屏 1080 或抖音竖屏 1920）
	FPS          int     `json:"fps"`          // 输出帧率：24 / 25 / 30 / 50 / 60
	PixelFormat  string  `json:"pixelFormat"`  // 像素格式："nv12"（OBS 虚拟摄像头原生）| "rgba"（UnityCapture 透明通道）
	ColorSpace   string  `json:"colorSpace"`   // YUV 色彩矩阵："rec709" | "rec601"
	ColorRange   string  `json:"colorRange"`   // 色彩动态范围："partial" | "full"
	Sharpness    float64 `json:"sharpness"`    // GPU CAS 对比度自适应锐化强度（0.0=关闭，0.45=默认清晰，1.0=极致锐利）
}

func DefaultVideoOutputConfig() VideoOutputConfig {
	return VideoOutputConfig{
		CanvasWidth:  1920,
		CanvasHeight: 1080,
		FPS:          30,
		PixelFormat:  "nv12",
		ColorSpace:   "rec709",
		ColorRange:   "partial",
		Sharpness:    0.45,
	}
}

// CaptureDecodeConfig 控制物理摄像头或采集卡的输入分辨率与解码协商策略。
type CaptureDecodeConfig struct {
	DeviceID        string `json:"deviceId"`
	DeviceName      string `json:"deviceName"`
	PreferredWidth  int    `json:"preferredWidth"`
	PreferredHeight int    `json:"preferredHeight"`
	PreferredFPS    int    `json:"preferredFps"`
	InputFormat     string `json:"inputFormat"`    // 采集格式："auto" | "mjpeg" | "yuy2" | "nv12" | "h264"
	HardwareDecode  string `json:"hardwareDecode"` // 硬件解码器："auto" | "d3d11va" | "nvdec" | "qsv" | "software"
}

func DefaultCaptureDecodeConfig() CaptureDecodeConfig {
	return CaptureDecodeConfig{
		PreferredWidth:  0, // 0 表示自适应当前输出画布方向（竖屏优先 1080×1920，横屏 1920×1080）
		PreferredHeight: 0,
		PreferredFPS:    0, // 0 表示自适应跟随输出帧率（最高 60 FPS）
		InputFormat:     "mjpeg",
		HardwareDecode:  "d3d11va",
	}
}

// EncoderRecordConfig 定义 OBS 风格的本地视频录制与硬件编码参数。
type EncoderRecordConfig struct {
	Encoder             string `json:"encoder"`             // 编码器："h264_nvenc" | "hevc_nvenc" | "h264_qsv" | "h264_amf" | "libx264"
	RateControl         string `json:"rateControl"`         // 码率控制："cbr" | "vbr" | "cqp"
	BitrateKbps         int    `json:"bitrateKbps"`         // 目标码率（Kbps，例如 8000）
	KeyframeIntervalSec int    `json:"keyframeIntervalSec"` // 关键帧间隔（秒，例如 2）
	Preset              string `json:"preset"`              // 编码预设："p4" / "veryfast" / "quality"
	Container           string `json:"container"`           // 封装格式："mp4" | "mkv"
	OutputDir           string `json:"outputDir"`
}

func DefaultEncoderRecordConfig() EncoderRecordConfig {
	return EncoderRecordConfig{
		Encoder:             "h264_nvenc",
		RateControl:         "cbr",
		BitrateKbps:         8000,
		KeyframeIntervalSec: 2,
		Preset:              "veryfast",
		Container:           "mp4",
		OutputDir:           "recordings",
	}
}

// Preset 存储命名后的光学参数快照，用于直播中一键切换镜头风格。
type Preset struct {
	ID          string        `json:"id"`
	Name        string        `json:"name"`
	Description string        `json:"description"`
	Category    string        `json:"category"` // 分类："classic" | "portrait" | "cinema" | "creative" | "overlay" | "custom"
	Tags        []string      `json:"tags"`
	Favorite    bool          `json:"favorite"`
	BuiltIn     bool          `json:"builtIn"`
	UpdatedAt   string        `json:"updatedAt"`
	Params      FisheyeParams `json:"params"`
}

// 视频采集设备类型常量，用于精准区分物理摄像头、硬件伴生虚拟源、第三方虚拟摄像头、系统隐私占位与本机虚拟输出回环。
const (
	DeviceKindPhysical           = "physical"
	DeviceKindCompanionVirtual   = "companion-virtual"
	DeviceKindThirdPartyVirtual  = "thirdparty-virtual"
	DeviceKindPrivacyPlaceholder = "privacy-placeholder"
	DeviceKindSelfOutput         = "self-output"
)

// DirectShowDevice 描述在主机上探测到的视频采集设备（含物理硬件与 DirectShow 虚拟滤镜元数据）。
type DirectShowDevice struct {
	Name            string `json:"name"`
	AlternativeName string `json:"alternativeName"`
	IsVirtual       bool   `json:"isVirtual"`
	DeviceKind      string `json:"deviceKind"`
	CLSID           string `json:"clsid,omitempty"`
	DriverPath      string `json:"driverPath,omitempty"`
	OutputBackend   string `json:"outputBackend,omitempty"`
}

// 虚拟摄像头 DirectShow 驱动注册作用域常量。
const (
	DriverScopeNone   = "none"   // 尚未在系统注册表中注册
	DriverScopeUser   = "user"   // 仅注册在 HKCU 当前用户下（管理员模式直播伴侣可能不可见）
	DriverScopeSystem = "system" // 已注册在 HKLM 系统全局下（含管理员模式在内的所有应用均可见）
)

// VirtualCamDriverStatus 报告 Windows DirectShow 虚拟摄像头滤镜的注册与就绪状态。
type VirtualCamDriverStatus struct {
	Backend            string `json:"backend"`                      // 后端标识："fisheye-vcam" | "obs-sharedmem" | "unity-capture"
	DisplayName        string `json:"displayName"`                  // 在抖音直播伴侣等软件中显示的摄像头名称（如 "Fisheye Lens Camera"）
	CLSID              string `json:"clsid"`                        // DirectShow 滤镜 CLSID
	Registered         bool   `json:"registered"`                   // 是否已在 Windows 注册表中完成有效注册（HKLM 或 HKCU 任一有效）
	SystemRegistered   bool   `json:"systemRegistered"`             // 是否已完成 HKLM 系统级注册（管理员模式直播伴侣可见）
	UserRegistered     bool   `json:"userRegistered"`               // 是否已完成 HKCU 当前用户级注册
	RegistrationScope  string `json:"registrationScope"`            // 注册作用域："system" | "user" | "none"
	Recommended        bool   `json:"recommended,omitempty"`        // 是否为应用首要推荐的专属虚拟摄像头
	NeedsAdminUpgrade  bool   `json:"needsAdminUpgrade,omitempty"`  // 是否建议/需要申请管理员权限完成系统级注册
	DLLPath            string `json:"dllPath"`                      // 探测到的 InprocServer32 DLL 路径或本地候选路径
	SupportsAlpha      bool   `json:"supportsAlpha"`                // 是否支持保留 RGBA 透明通道
	OccupiedExternally bool   `json:"occupiedExternally,omitempty"` // 是否被外部进程（如 OBS Studio）占用共享内存
	Notes              string `json:"notes"`
}

// VirtualCamPreflight 描述开启虚拟摄像头推流前的首选通道校验与系统权限诊断结果。
type VirtualCamPreflight struct {
	RequestedBackend    string                   `json:"requestedBackend"`    // 当前用户配置的后端
	RecommendedBackend  string                   `json:"recommendedBackend"`  // 应用首要推荐的后端（恒为 fisheye-vcam）
	TargetBackend       string                   `json:"targetBackend"`       // 推荐立即推流的目标后端
	TargetDisplayName   string                   `json:"targetDisplayName"`   // 目标虚拟摄像头显示名称
	IsPrimaryTarget     bool                     `json:"isPrimaryTarget"`     // 目标是否为首要专属虚拟摄像头（Fisheye Lens Camera）
	ShouldSwitchPrimary bool                     `json:"shouldSwitchPrimary"` // 当前非首选后端，建议优先切换至 Fisheye Lens Camera
	FallbackUnavailable bool                     `json:"fallbackUnavailable"` // 当前所选备用后端未注册或被外部进程占用
	NeedsPermission     bool                     `json:"needsPermission"`     // 是否需要申请 Windows 管理员系统级注册权限 (UAC)
	CanFallbackUserMode bool                     `json:"canFallbackUserMode"` // 若用户暂缓 UAC，当前是否具备 HKCU 用户级降级推流能力
	RegistrationScope   string                   `json:"registrationScope"`   // "system" | "user" | "none"
	DLLPath             string                   `json:"dllPath"`             // 需要提权注册的目标驱动 DLL 路径
	Reason              string                   `json:"reason"`              // 面向用户的清晰中文诊断说明
	Drivers             []VirtualCamDriverStatus `json:"drivers"`             // 最新实时探测的驱动列表
}

// VideoDeviceSnapshot 为高频热插拔检测与设置面板刷新提供的轻量级设备与虚拟驱动快照。
type VideoDeviceSnapshot struct {
	DirectShowDevices []DirectShowDevice       `json:"directShowDevices"`
	VirtualCamDrivers []VirtualCamDriverStatus `json:"virtualCamDrivers"`
	ProbedAt          string                   `json:"probedAt"`
}

// SystemCapabilities 汇总本机编解码器、FFmpeg、DirectShow 设备与高速二进制帧接入端点。
type SystemCapabilities struct {
	OS                string                   `json:"os"`
	FFmpegAvailable   bool                     `json:"ffmpegAvailable"`
	FFmpegPath        string                   `json:"ffmpegPath"`
	AvailableEncoders []string                 `json:"availableEncoders"`
	AvailableHwAccels []string                 `json:"availableHwAccels"`
	DirectShowDevices []DirectShowDevice       `json:"directShowDevices"`
	VirtualCamDrivers []VirtualCamDriverStatus `json:"virtualCamDrivers"`
	FrameStreamWSURL     string                   `json:"frameStreamWsUrl"`
	FrameStreamBridgeURL string                   `json:"frameStreamBridgeUrl"`
	FrameStreamHTTP      string                   `json:"frameStreamHttp"`
	FrameStreamToken     string                   `json:"frameStreamToken"`
}

// RuntimeTelemetry 为底部状态栏提供 1 Hz 实时运行健康度指标。
type RuntimeTelemetry struct {
	VirtualCamActive   bool    `json:"virtualCamActive"`
	VirtualCamBackend  string  `json:"virtualCamBackend"`
	VirtualCamDevice   string  `json:"virtualCamDevice"`
	RecordingActive    bool    `json:"recordingActive"`
	RecordingPath      string  `json:"recordingPath"`
	RecordingSeconds   int64   `json:"recordingSeconds"`
	TargetFPS          int     `json:"targetFps"`
	ActualFPS          float64 `json:"actualFps"`
	FramesSent         uint64  `json:"framesSent"`
	FramesDropped      uint64  `json:"framesDropped"`
	LastFrameLatencyMs float64 `json:"lastFrameLatencyMs"`
	CanvasWidth        int     `json:"canvasWidth"`
	CanvasHeight       int     `json:"canvasHeight"`
	LastError          string  `json:"lastError"`
}

// AppSettings 持久化工作台全部用户设置，退出自动落盘 SQLite 并在下次启动时完整恢复。
type AppSettings struct {
	Version             int                 `json:"version"`
	ActivePresetID      string              `json:"activePresetId"`
	Params              FisheyeParams       `json:"params"`
	VideoConfig         VideoOutputConfig   `json:"videoConfig"`
	CaptureConfig       CaptureDecodeConfig `json:"captureConfig"`
	EncoderConfig       EncoderRecordConfig `json:"encoderConfig"`
	VirtualCamBackend   string              `json:"virtualCamBackend"`
	ThemeMode           string              `json:"themeMode"`           // "dark" | "light" | "system"
	PresetDockOpen      bool                `json:"presetDockOpen"`
	HudVisible          bool                `json:"hudVisible"`
	CompareMode         bool                `json:"compareMode"`
	CompareSplit        float64             `json:"compareSplit"`
	SelectedCameraID    string              `json:"selectedCameraId"`
	SelectedCameraLabel string              `json:"selectedCameraLabel"`
	UpdatedAt           string              `json:"updatedAt,omitempty"`
}

// CurrentSettingsVersion 标识当前工作台设置架构版本（v2 引入内置应用专属虚拟摄像头 fisheye-vcam）。
const CurrentSettingsVersion = 2

func DefaultAppSettings() AppSettings {
	return AppSettings{
		Version:           CurrentSettingsVersion,
		ActivePresetID:    "builtin-clipon-cateye",
		Params:            DefaultFisheyeParams(),
		VideoConfig:       DefaultVideoOutputConfig(),
		CaptureConfig:     DefaultCaptureDecodeConfig(),
		EncoderConfig:     DefaultEncoderRecordConfig(),
		VirtualCamBackend: "fisheye-vcam",
		ThemeMode:         "dark",
		PresetDockOpen:    true,
		HudVisible:        true,
		CompareMode:       false,
		CompareSplit:      0.5,
	}
}
