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
	RimStyle     string  `json:"rimStyle"`     // 镜圈边缘创意特效："classic" | "rainbow" | "manhole" | "lensbarrel" | "neon" | "filmburn" | "frost" | "radar"
	RimIntensity float64 `json:"rimIntensity"` // 镜圈特效强度 0.0..1.5（默认 0.85）
	RimWidth     float64 `json:"rimWidth"`     // 镜圈特效宽度倍率 0.35..1.85（默认 1.0）
	RimHue       float64 `json:"rimHue"`       // 镜圈色调/相位旋转 -180..180°（默认 0.0）
	RimSpeed     float64 `json:"rimSpeed"`     // 镜圈动态流速 0.0..2.0（默认 0.0）
}

// DefaultFisheyeParams 返回与 obs-fisheye 参考版一致的默认光学参数。
func DefaultFisheyeParams() FisheyeParams {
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

// VideoOutputConfig 定义 OBS 等效的基础/输出画布分辨率、帧率及像素传输格式。
type VideoOutputConfig struct {
	CanvasWidth  int    `json:"canvasWidth"`  // 画布宽度（如横屏 1920 或抖音竖屏 1080）
	CanvasHeight int    `json:"canvasHeight"` // 画布高度（如横屏 1080 或抖音竖屏 1920）
	FPS          int    `json:"fps"`          // 输出帧率：24 / 25 / 30 / 50 / 60
	PixelFormat  string `json:"pixelFormat"`  // 像素格式："nv12"（OBS 虚拟摄像头原生）| "rgba"（UnityCapture 透明通道）
	ColorSpace   string `json:"colorSpace"`   // YUV 色彩矩阵："rec709" | "rec601"
	ColorRange   string `json:"colorRange"`   // 色彩动态范围："partial" | "full"
}

func DefaultVideoOutputConfig() VideoOutputConfig {
	return VideoOutputConfig{
		CanvasWidth:  1920,
		CanvasHeight: 1080,
		FPS:          30,
		PixelFormat:  "nv12",
		ColorSpace:   "rec709",
		ColorRange:   "partial",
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
		PreferredWidth:  1920,
		PreferredHeight: 1080,
		PreferredFPS:    30,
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

// DirectShowDevice 描述在主机上探测到的物理视频采集设备。
type DirectShowDevice struct {
	Name            string `json:"name"`
	AlternativeName string `json:"alternativeName"`
}

// VirtualCamDriverStatus 报告 Windows DirectShow 虚拟摄像头滤镜的注册与就绪状态。
type VirtualCamDriverStatus struct {
	Backend       string `json:"backend"`       // 后端标识："obs-sharedmem" | "unity-capture"
	DisplayName   string `json:"displayName"`   // 在抖音直播伴侣等软件中显示的摄像头名称（如 "OBS Virtual Camera"）
	CLSID         string `json:"clsid"`         // DirectShow 滤镜 CLSID
	Registered    bool   `json:"registered"`    // 是否已在 Windows 注册表中完成注册
	DLLPath       string `json:"dllPath"`       // 探测到的 InprocServer32 DLL 路径或本地候选路径
	SupportsAlpha bool   `json:"supportsAlpha"` // 是否支持保留 RGBA 透明通道
	Notes         string `json:"notes"`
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
	FrameStreamWSURL  string                   `json:"frameStreamWsUrl"`
	FrameStreamHTTP   string                   `json:"frameStreamHttp"`
	FrameStreamToken  string                   `json:"frameStreamToken"`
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
