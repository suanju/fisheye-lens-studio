package virtualcam

import (
	"errors"
	"fmt"
	"image"
	"math"
	"time"

	"fisheye_lens/internal/model"
)

const (
	BackendFisheyeDedicated = "fisheye-vcam"
	BackendOBSSharedMem     = "obs-sharedmem"
	BackendUnityCapture     = "unity-capture"

	FisheyeVirtualCamDisplayName = "Fisheye Lens Camera"

	// Windows DirectShow 虚拟摄像头滤镜标准 CLSID
	CLSIDFisheyeVirtualCam = "{F158E7E1-4C45-4E53-9A1B-7F8E2D3C4B01}"
	CLSIDOBSVirtualCam     = "{A3FCE0F5-3493-419F-958A-ABA1250EC20B}"
	CLSIDUnityCapture      = "{5C2CD55C-92AD-4999-8666-912BD3E70001}"
)

// ErrWriterClosed 表示写入发生在虚拟摄像头已停止/关闭之后，调用方不应将其视为故障错误。
var ErrWriterClosed = errors.New("virtual camera writer is closed")

// ErrUACDeclined 表示用户在 Windows UAC 提权对话框中取消了管理员权限授权。
var ErrUACDeclined = errors.New("已取消 Windows 管理员权限授权")

// 像素格式标识，与二进制帧数据包 16 字节帧头中的 Format 字段一致。
const (
	FrameFormatNV12 uint8 = 1
	FrameFormatRGBA uint8 = 2
)

// Writer 抽象系统级虚拟摄像头共享内存写入器。
type Writer interface {
	Backend() string
	DeviceName() string
	Open(width, height, fps int) error
	WriteFrame(payload []byte, format uint8, timestamp100ns uint64) error
	Close() error
}

// NewWriter 根据指定后端名称创建对应的虚拟摄像头共享内存写入器。
func NewWriter(backend string) (Writer, error) {
	switch backend {
	case "", BackendFisheyeDedicated:
		return newFisheyeSharedMemWriter(), nil
	case BackendOBSSharedMem:
		return newOBSSharedMemWriter(), nil
	case BackendUnityCapture:
		return newUnityCaptureWriter(0), nil
	default:
		return nil, fmt.Errorf("不支持的虚拟摄像头后端: %s", backend)
	}
}

// ConvertRGBAToNV12BT709 将紧排 RGBA8（width*height*4）转换为双平面 BT.709 局部动态范围 NV12（width*height*3/2），
// 当输入帧未在 GPU 侧打包为 NV12 时作为 CPU 侧兜底转换方案。
func ConvertRGBAToNV12BT709(rgba []byte, width, height int, dst []byte) error {
	expectedRGBA := width * height * 4
	expectedNV12 := width * height * 3 / 2
	if len(rgba) < expectedRGBA {
		return fmt.Errorf("rgba 缓冲区过小: 当前 %d，期望 %d", len(rgba), expectedRGBA)
	}
	if len(dst) < expectedNV12 {
		return fmt.Errorf("nv12 目标缓冲区过小: 当前 %d，期望 %d", len(dst), expectedNV12)
	}

	yPlane := dst[:width*height]
	uvPlane := dst[width*height : expectedNV12]

	// BT.709 广播级局部动态范围定点转换系数（右移 8 位）
	for y := 0; y < height; y++ {
		rowRGBA := y * width * 4
		rowY := y * width
		for x := 0; x < width; x++ {
			idx := rowRGBA + x*4
			r := int(rgba[idx])
			g := int(rgba[idx+1])
			b := int(rgba[idx+2])

			yv := ((47*r + 157*g + 16*b + 128) >> 8) + 16
			if yv < 16 {
				yv = 16
			} else if yv > 235 {
				yv = 235
			}
			yPlane[rowY+x] = byte(yv)

			if (y&1) == 0 && (x&1) == 0 {
				uvIdx := (y/2)*width + x
				u := ((-26*r - 87*g + 112*b + 128) >> 8) + 128
				v := ((112*r - 102*g - 10*b + 128) >> 8) + 128
				if u < 16 {
					u = 16
				} else if u > 240 {
					u = 240
				}
				if v < 16 {
					v = 16
				} else if v > 240 {
					v = 240
				}
				uvPlane[uvIdx] = byte(u)
				uvPlane[uvIdx+1] = byte(v)
			}
		}
	}
	return nil
}

// VerifyReport 记录从 OBSVirtualCamVideo 共享内存中采集到的头部元数据、实时写指针推进及解码亮度统计。
type VerifyReport struct {
	MappingName        string    `json:"mappingName"`
	State              uint32    `json:"state"`
	Width              int       `json:"width"`
	Height             int       `json:"height"`
	Interval100ns      uint64    `json:"interval100ns"`
	TargetFPS          float64   `json:"targetFps"`
	ObservedFPS        float64   `json:"observedFps"`
	InitialWriteIdx    uint32    `json:"initialWriteIdx"`
	FinalWriteIdx      uint32    `json:"finalWriteIdx"`
	FramesAdvanced     uint32    `json:"framesAdvanced"`
	ReadIdx            uint32    `json:"readIdx"`
	Offsets            [3]uint32 `json:"offsets"`
	SlotIndex          int       `json:"slotIndex"`
	SlotOffset         uint32    `json:"slotOffset"`
	Timestamp100ns     uint64    `json:"timestamp100ns"`
	ObservationMs      float64   `json:"observationMs"`
	NonBlackRatio      float64   `json:"nonBlackRatio"`
	CenterMeanLuma     float64   `json:"centerMeanLuma"`
	CornerSideMeanLuma float64   `json:"cornerSideMeanLuma"`
	RimMeanLuma        float64   `json:"rimMeanLuma"`
	LiveStreamValid    bool      `json:"liveStreamValid"`
	OutputPNG          string    `json:"outputPng,omitempty"`
}

func clampByte(v int) byte {
	if v < 0 {
		return 0
	}
	if v > 255 {
		return 255
	}
	return byte(v)
}

// ConvertNV12ToRGBABT709 将双平面 BT.709 广播级 NV12（width*height*3/2）解码为 *image.RGBA 图像。
func ConvertNV12ToRGBABT709(nv12 []byte, width, height int) (*image.RGBA, error) {
	if width <= 0 || height <= 0 || (width&1) != 0 || (height&1) != 0 {
		return nil, fmt.Errorf("非法的 NV12 分辨率: %dx%d（必须为正偶数）", width, height)
	}
	expectedNV12 := width * height * 3 / 2
	if len(nv12) < expectedNV12 {
		return nil, fmt.Errorf("nv12 缓冲区过小: 当前 %d，期望 %d", len(nv12), expectedNV12)
	}

	img := image.NewRGBA(image.Rect(0, 0, width, height))
	yPlane := nv12[:width*height]
	uvPlane := nv12[width*height:expectedNV12]

	for y := 0; y < height; y++ {
		rowY := y * width
		rowUV := (y / 2) * width
		rowPix := y * img.Stride
		for x := 0; x < width; x++ {
			yv := int(yPlane[rowY+x])
			uvIdx := rowUV + (x & ^1)
			u := int(uvPlane[uvIdx])
			v := int(uvPlane[uvIdx+1])

			c := yv - 16
			if c < 0 {
				c = 0
			}
			d := u - 128
			e := v - 128

			pixIdx := rowPix + x*4
			img.Pix[pixIdx] = clampByte((298*c + 459*e + 128) >> 8)
			img.Pix[pixIdx+1] = clampByte((298*c - 55*d - 136*e + 128) >> 8)
			img.Pix[pixIdx+2] = clampByte((298*c + 541*d + 128) >> 8)
			img.Pix[pixIdx+3] = 255
		}
	}
	return img, nil
}

// ComputeFrameStats 计算解码后 RGBA 帧的圆形鱼眼空间像素统计特征：
// - NonBlackRatio：整帧中非纯黑像素占比
// - CenterMeanLuma：中心球面区域（r <= 0.35 * shortRadius）的 BT.709 sRGB 平均亮度 [0..255]
// - CornerSideMeanLuma：圆外两侧留白与四角区域（r >= 1.05 * shortRadius）的平均亮度
// - RimMeanLuma：外圈镜筒黑边环带（0.88 <= r/shortRadius <= 0.97）的平均亮度
func ComputeFrameStats(img *image.RGBA) (nonBlackRatio, centerMeanLuma, cornerSideMeanLuma, rimMeanLuma float64) {
	if img == nil {
		return 0, 0, 0, 0
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= 0 || h <= 0 {
		return 0, 0, 0, 0
	}

	shortSide := w
	if h < shortSide {
		shortSide = h
	}
	shortRadius := 0.5 * float64(shortSide)
	cx := 0.5 * float64(w)
	cy := 0.5 * float64(h)

	var (
		totalPixels     = w * h
		nonBlackCount   int
		centerSum       float64
		centerCount     int
		cornerSideSum   float64
		cornerSideCount int
		rimSum          float64
		rimCount        int
	)

	for y := 0; y < h; y++ {
		dy := (float64(y) + 0.5) - cy
		rowPix := y * img.Stride
		for x := 0; x < w; x++ {
			dx := (float64(x) + 0.5) - cx
			pixIdx := rowPix + x*4
			r := img.Pix[pixIdx]
			g := img.Pix[pixIdx+1]
			bl := img.Pix[pixIdx+2]

			luma := 0.2126*float64(r) + 0.7152*float64(g) + 0.0722*float64(bl)
			if luma > 8.0 || r > 8 || g > 8 || bl > 8 {
				nonBlackCount++
			}

			normR := math.Hypot(dx, dy) / shortRadius
			switch {
			case normR <= 0.35:
				centerSum += luma
				centerCount++
			case normR >= 0.88 && normR <= 0.97:
				rimSum += luma
				rimCount++
			case normR >= 1.05:
				cornerSideSum += luma
				cornerSideCount++
			}
		}
	}

	nonBlackRatio = float64(nonBlackCount) / float64(totalPixels)
	if centerCount > 0 {
		centerMeanLuma = centerSum / float64(centerCount)
	}
	if cornerSideCount > 0 {
		cornerSideMeanLuma = cornerSideSum / float64(cornerSideCount)
	}
	if rimCount > 0 {
		rimMeanLuma = rimSum / float64(rimCount)
	}
	return
}

// ProbeDrivers 返回本机支持的 DirectShow 虚拟摄像头驱动注册状态。
func ProbeDrivers() []model.VirtualCamDriverStatus {
	return ProbeDriversWithActiveBackend("")
}

// ProbeDriversWithActiveBackend 探测虚拟摄像头驱动注册状态，并在未由本应用占用时
// 额外检测共享内存是否被外部进程占用。
func ProbeDriversWithActiveBackend(activeBackend string) []model.VirtualCamDriverStatus {
	drivers := probePlatformDrivers()
	for i := range drivers {
		switch drivers[i].Backend {
		case BackendFisheyeDedicated:
			if activeBackend != BackendFisheyeDedicated && isFisheyeSharedMemOccupiedExternally() {
				drivers[i].OccupiedExternally = true
				drivers[i].Notes = "检测到 Fisheye Lens Camera 正被另一个 Fisheye Lens Studio 实例占用"
			}
		case BackendOBSSharedMem:
			if activeBackend != BackendOBSSharedMem && isOBSSharedMemActive() {
				drivers[i].OccupiedExternally = true
				drivers[i].Notes = "检测到 OBSVirtualCamVideo 正被外部进程（如 OBS Studio）占用，建议优先使用「Fisheye Lens Camera」独立专属虚拟摄像头"
			}
		}
	}
	return drivers
}

// EnsureDedicatedDriverReady 释放内置的 FisheyeLensCam64.dll 并在当前用户注册表中自动免提权注册，
// 使专属虚拟摄像头「Fisheye Lens Camera」在启动后即刻可用。
func EnsureDedicatedDriverReady() (string, error) {
	return ensurePlatformDedicatedDriverReady()
}

// RegisterDriverDLL 通过管理员 UAC 提权同步注册指定的 DirectShow 虚拟摄像头 DLL（写入 HKLM，供管理员模式直播伴侣识别）。
func RegisterDriverDLL(dllPath string) error {
	return registerPlatformDriverDLL(dllPath)
}

// IsCurrentProcessElevated 返回当前桌面端进程是否已经拥有 Windows 管理员权限。
func IsCurrentProcessElevated() bool {
	return isPlatformProcessElevated()
}

// SyncOBSVirtualCamConfigFile 将当前输出分辨率与帧率写入 %APPDATA%\obs-virtualcam.txt，
// 确保 OBS Virtual Camera DirectShow 滤镜在下游直播软件提前连接时也能直接协商到原生高清格式。
func SyncOBSVirtualCamConfigFile(width, height, fps int) error {
	return syncPlatformOBSVirtualCamConfig(width, height, fps)
}

// SyncFisheyeVirtualCamConfigFile 将当前输出分辨率与帧率写入 %APPDATA%\FisheyeLensStudio\vcam_config.txt，
// 供应用专属 Fisheye Lens Camera DirectShow 滤镜预协商原生横/竖屏分辨率与帧率。
func SyncFisheyeVirtualCamConfigFile(width, height, fps int) error {
	return syncPlatformFisheyeVirtualCamConfig(width, height, fps)
}

// ReadVirtualCamSample 按后端读取实时虚拟摄像头共享内存样本，backend 为 "auto" 或空时优先检查专属虚拟摄像头。
func ReadVirtualCamSample(backend string, timeout time.Duration) (VerifyReport, *image.RGBA, error) {
	switch backend {
	case BackendFisheyeDedicated:
		return ReadFisheyeVirtualCamSample(timeout)
	case BackendOBSSharedMem:
		return ReadOBSVirtualCamSample(timeout)
	default:
		if r, img, err := ReadFisheyeVirtualCamSample(timeout); err == nil {
			return r, img, nil
		}
		return ReadOBSVirtualCamSample(timeout)
	}
}
