package media

import (
	"regexp"
	"strings"

	"fisheye_lens/internal/model"
)

const (
	clsidFisheyeVirtualCam = "{F158E7E1-4C45-4E53-9A1B-7F8E2D3C4B01}"
	clsidOBSVirtualCam     = "{A3FCE0F5-3493-419F-958A-ABA1250EC20B}"
	clsidUnityPrefix       = "{5C2CD55C-92AD-4999-8666-912BD3E7000"
)

var (
	selfOutputFisheyeRe = regexp.MustCompile(`(?i)\bfisheye\s*lens\s*(virtual\s*)?camera\b`)
	selfOutputOBSRe     = regexp.MustCompile(`(?i)\bobs\s*virtual\s*camera\b`)
	selfOutputUnityRe   = regexp.MustCompile(`(?i)\bunity\s*video\s*capture\b|\bunitycapture\b`)

	privacyPlaceholderRe = regexp.MustCompile(
		`(?i)amd\s*privacy\s*view|eyeware[_\s-]*vcam|privacy\s*view|privacy\s*shutter|hp\s*privacy|lenovo\s*privacy`,
	)

	companionVirtualRe = regexp.MustCompile(
		`(?i)insta360\s*virtual|nvidia\s*broadcast|elgato\s*(virtual|camera\s*hub)|camo\b|reincubate|logi\s*(capture|tune)|epoccam|droidcam|iriun|ivcam|eos\s*webcam|imaging\s*edge\s*webcam|nikon\s*webcam|fujifilm\s*x\s*webcam|gopro\s*webcam|obsbot\s*virtual|dji\s*virtual`,
	)

	thirdPartyVirtualRe = regexp.MustCompile(
		`(?i)webcastmate|manycam|xsplit|snap\s*camera|splitcam|prism\s*live|finecam|bilibili\s*virtual|douyin.*virtual|virtual\s*cam(era)?|virtualcamera|vcam\b|虚拟摄像头|虚拟视频|虚拟相机`,
	)

	softwarePnPPrefixes = []string{
		`SWD\`,
		`ROOT\`,
		`VDEV\`,
		`VIRTUAL\`,
		`COMPOSITEBUS\`,
	}

	hardwarePnPPrefixes = []string{
		`USB\`,
		`PCI\`,
		`ACPI\`,
		`BTH\`,
		`BTHENUM\`,
		`HID\`,
		`DISPLAY\`,
		`1394\`,
		`SCSI\`,
	}
)

// IsHardwarePnPInstance 判断 PnP 设备实例路径是否归属真实物理硬件总线（如 USB/PCI/ACPI）。
func IsHardwarePnPInstance(deviceInstance string) bool {
	upper := strings.ToUpper(strings.TrimSpace(deviceInstance))
	for _, prefix := range hardwarePnPPrefixes {
		if strings.HasPrefix(upper, prefix) {
			return true
		}
	}
	return false
}

// IsSoftwarePnPInstance 判断 PnP 设备实例路径是否归属系统软件虚拟设备枚举器（如 SWD/ROOT）。
func IsSoftwarePnPInstance(deviceInstance string) bool {
	upper := strings.ToUpper(strings.TrimSpace(deviceInstance))
	for _, prefix := range softwarePnPPrefixes {
		if strings.HasPrefix(upper, prefix) {
			return true
		}
	}
	return false
}

// ClassifyVideoDevice 结合 DirectShow CLSID、驱动 DLL 路径、PnP 总线路径与设备名称，
// 对视频采集源进行精确分级：物理设备 / 硬件伴生虚拟源 / 第三方虚拟摄像头 / 隐私占位 / 本机虚拟输出。
func ClassifyVideoDevice(
	name string,
	deviceInstance string,
	clsid string,
	driverPath string,
	isDirectShowFilter bool,
) (isVirtual bool, deviceKind string, outputBackend string) {
	cleanName := strings.TrimSpace(name)
	upperCLSID := strings.ToUpper(strings.TrimSpace(clsid))
	lowerDriver := strings.ToLower(strings.TrimSpace(driverPath))

	// 1. 最高优先级：通过精确 CLSID 或名称识别本软件直接驱动的虚拟摄像头输出端（防止画面自回环）
	if upperCLSID == clsidFisheyeVirtualCam || selfOutputFisheyeRe.MatchString(cleanName) {
		return true, model.DeviceKindSelfOutput, "fisheye-vcam"
	}
	if upperCLSID == clsidOBSVirtualCam || selfOutputOBSRe.MatchString(cleanName) {
		return true, model.DeviceKindSelfOutput, "obs-sharedmem"
	}
	if strings.HasPrefix(upperCLSID, clsidUnityPrefix) || selfOutputUnityRe.MatchString(cleanName) {
		return true, model.DeviceKindSelfOutput, "unity-capture"
	}

	// 2. 系统隐私占位虚拟摄像头（如 AMD Privacy View，无实际拍摄画面）
	if privacyPlaceholderRe.MatchString(cleanName) || privacyPlaceholderRe.MatchString(lowerDriver) {
		return true, model.DeviceKindPrivacyPlaceholder, ""
	}

	// 3. 硬件伴生 / 手机桥接类虚拟摄像头（如 Insta360 Virtual Camera、NVIDIA Broadcast，适合作为输入源与占线回退）
	if companionVirtualRe.MatchString(cleanName) {
		return true, model.DeviceKindCompanionVirtual, ""
	}

	// 4. 明确由用户态 DirectShow 滤镜或软件虚拟 PnP 总线提供的第三方虚拟摄像头
	isWDMHardwareProxy := strings.HasSuffix(lowerDriver, `\ksproxy.ax`) || lowerDriver == "ksproxy.ax"
	if (isDirectShowFilter && !isWDMHardwareProxy) || IsSoftwarePnPInstance(deviceInstance) {
		return true, model.DeviceKindThirdPartyVirtual, ""
	}

	// 5. 名称特征兜底识别第三方虚拟摄像头（覆盖浏览器降级或无 CLSID 元数据条目）
	if thirdPartyVirtualRe.MatchString(cleanName) {
		return true, model.DeviceKindThirdPartyVirtual, ""
	}

	return false, model.DeviceKindPhysical, ""
}
