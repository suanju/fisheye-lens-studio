package media

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"fisheye_lens/internal/model"
)

var dshowDeviceRe = regexp.MustCompile(`"([^"]+)"\s+\(video\)`)

// ResolveFFmpegPath 在 ./bin/ 目录或系统 PATH 环境变量中查找 ffmpeg 可执行文件。
func ResolveFFmpegPath() (string, bool) {
	localCandidates := []string{
		filepath.Join("bin", "ffmpeg.exe"),
		filepath.Join("bin", "ffmpeg"),
	}
	for _, c := range localCandidates {
		if abs, err := filepath.Abs(c); err == nil {
			if st, statErr := os.Stat(abs); statErr == nil && !st.IsDir() {
				return abs, true
			}
		}
	}

	if path, err := exec.LookPath("ffmpeg"); err == nil {
		return path, true
	}
	return "", false
}

// ProbeNativeVideoDevices 通过 Windows 注册表 DeviceClasses 与 PnP 配置管理器
// 原生枚举当前在线的视频采集设备，无需依赖 FFmpeg。
func ProbeNativeVideoDevices() []model.DirectShowDevice {
	return DeduplicateDirectShowDevices(probeNativeVideoDevices())
}

// DeduplicateDirectShowDevices 按发现顺序对重复设备名去重，
// 并在后续条目存在更完整 AlternativeName 时自动补全。
func DeduplicateDirectShowDevices(devices []model.DirectShowDevice) []model.DirectShowDevice {
	if len(devices) == 0 {
		return nil
	}
	out := make([]model.DirectShowDevice, 0, len(devices))
	indexByKey := make(map[string]int, len(devices))
	for _, dev := range devices {
		name := strings.TrimSpace(dev.Name)
		if name == "" {
			continue
		}
		alt := strings.TrimSpace(dev.AlternativeName)
		key := strings.ToLower(name)
		if idx, exists := indexByKey[key]; exists {
			if out[idx].AlternativeName == "" && alt != "" {
				out[idx].AlternativeName = alt
			}
			continue
		}
		indexByKey[key] = len(out)
		out = append(out, model.DirectShowDevice{
			Name:            name,
			AlternativeName: alt,
		})
	}
	return out
}

// ProbeEncodersAndDevices 探测本机 FFmpeg 编码器、硬件解码加速器与 Windows DirectShow 视频采集设备。
func ProbeEncodersAndDevices() (ffmpegPath string, available bool, encoders []string, hwAccels []string, devices []model.DirectShowDevice) {
	nativeDevices := ProbeNativeVideoDevices()

	ffmpegPath, available = ResolveFFmpegPath()
	if !available {
		// 未安装 FFmpeg 时仍提供默认编码器列表及 Windows 原生摄像头探测结果
		return "", false,
			[]string{"h264_nvenc", "hevc_nvenc", "h264_qsv", "h264_amf", "libx264"},
			[]string{"d3d11va", "nvdec", "qsv", "software"},
			nativeDevices
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	// 1. 探测硬件与软件视频编码器
	candidateEncoders := []string{"h264_nvenc", "hevc_nvenc", "h264_qsv", "h264_amf", "libx264"}
	if out, err := exec.CommandContext(ctx, ffmpegPath, "-hide_banner", "-encoders").Output(); err == nil {
		text := string(out)
		for _, enc := range candidateEncoders {
			if strings.Contains(text, enc) {
				encoders = append(encoders, enc)
			}
		}
	}
	if len(encoders) == 0 {
		encoders = []string{"libx264"}
	}

	// 2. 探测硬件解码加速器
	if out, err := exec.CommandContext(ctx, ffmpegPath, "-hide_banner", "-hwaccels").Output(); err == nil {
		for _, line := range strings.Split(string(out), "\n") {
			t := strings.TrimSpace(line)
			if t == "" || strings.HasSuffix(t, ":") {
				continue
			}
			hwAccels = append(hwAccels, t)
		}
	}
	hwAccels = append(hwAccels, "software")

	// 3. 探测 Windows DirectShow 视频采集设备
	dshowCmd := exec.CommandContext(ctx, ffmpegPath, "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy")
	var stderr bytes.Buffer
	dshowCmd.Stderr = &stderr
	_ = dshowCmd.Run() // FFmpeg 对 `-i dummy` 会返回非零退出码，设备列表输出在 stderr 中

	matches := dshowDeviceRe.FindAllStringSubmatch(stderr.String(), -1)
	for _, m := range matches {
		if len(m) >= 2 {
			devices = append(devices, model.DirectShowDevice{
				Name: m[1],
			})
		}
	}
	devices = append(devices, nativeDevices...)
	devices = DeduplicateDirectShowDevices(devices)

	return ffmpegPath, true, encoders, hwAccels, devices
}
