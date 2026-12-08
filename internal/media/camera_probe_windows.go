//go:build windows

package media

import (
	"bytes"
	"strings"
	"syscall"
	"unsafe"

	"fisheye_lens/internal/model"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	// Windows 内核流 / DirectShow 设备接口类别标准 GUID
	ksCategoryVideoCamera = "{e5323777-f976-4f5b-9b55-b94699c46e44}" // KSCATEGORY_VIDEO_CAMERA
	ksCategoryCapture     = "{65e8773d-8f56-11d0-a3b9-00a0c9223196}" // KSCATEGORY_CAPTURE
	clsidVideoInputCat    = "{860BB310-5D01-11D0-BD3B-00A0C911CE86}" // CLSID_VideoInputDeviceCategory

	deviceClassesRegPath = `SYSTEM\CurrentControlSet\Control\DeviceClasses`
	pnpEnumRegPath       = `SYSTEM\CurrentControlSet\Enum`

	// 摄像头与图像采集设备的 PnP 安装类标准 GUID
	classGUIDCamera = "{ca3e7ab9-b4c3-4ae6-8251-579ef933890f}"
	classGUIDImage  = "{6bdd1fc6-810f-11d0-bec7-08002be2092f}"

	// cfgmgr32 设备节点状态常量
	cmLocateDevNodeNormal uint32 = 0x00000000
	crSuccess             uint32 = 0x00000000
	dnStarted             uint32 = 0x00000008
)

// DirectShow MEDIATYPE_Video GUID {73646976-0000-0010-8000-00AA00389B71}（小端序 "vids"），
// 嵌入在 DirectShow REGFILTER2 FilterData 二进制配置块中。
var mediaTypeVideoGUID = []byte{
	0x76, 0x69, 0x64, 0x73,
	0x00, 0x00,
	0x10, 0x00,
	0x80, 0x00, 0x00, 0xaa, 0x00, 0x38, 0x9b, 0x71,
}

var (
	modCfgMgr32             = windows.NewLazySystemDLL("cfgmgr32.dll")
	procCMLocateDevNodeW    = modCfgMgr32.NewProc("CM_Locate_DevNodeW")
	procCMGetDevNodeStatus  = modCfgMgr32.NewProc("CM_Get_DevNode_Status")
)

func probeNativeVideoDevices() []model.DirectShowDevice {
	var found []model.DirectShowDevice

	categories := []struct {
		guid          string
		alwaysVideo   bool
	}{
		{guid: ksCategoryVideoCamera, alwaysVideo: true},
		{guid: ksCategoryCapture, alwaysVideo: false},
	}

	for _, cat := range categories {
		catPath := deviceClassesRegPath + `\` + cat.guid
		catKey, err := registry.OpenKey(registry.LOCAL_MACHINE, catPath, registry.ENUMERATE_SUB_KEYS|registry.QUERY_VALUE)
		if err != nil {
			continue
		}

		entryNames, err := catKey.ReadSubKeyNames(-1)
		if err != nil {
			_ = catKey.Close()
			continue
		}

		for _, entryName := range entryNames {
			if strings.EqualFold(entryName, "Properties") {
				continue
			}
			dev, ok := inspectDeviceClassEntry(catKey, entryName, cat.alwaysVideo)
			if ok {
				found = append(found, dev)
			}
		}
		_ = catKey.Close()
	}

	if len(found) == 0 {
		found = append(found, probeFallbackPnPCameras()...)
	}

	// 追加探测 Windows 注册表中所有用户态 DirectShow 虚拟摄像头滤镜（含 64/32 位与当前用户注册项），
	// 用于精准识别 OBS Virtual Camera、UnityCapture、Insta360 Virtual Camera、WebcastMate 等虚拟源。
	found = append(found, probeDirectShowVirtualFilters()...)

	return DeduplicateDirectShowDevices(found)
}

func inspectDeviceClassEntry(catKey registry.Key, entryName string, alwaysVideo bool) (model.DirectShowDevice, bool) {
	entryKey, err := registry.OpenKey(catKey, entryName, registry.ENUMERATE_SUB_KEYS|registry.QUERY_VALUE)
	if err != nil {
		return model.DirectShowDevice{}, false
	}
	defer entryKey.Close()

	deviceInstance, _, _ := entryKey.GetStringValue("DeviceInstance")
	deviceInstance = strings.TrimSpace(deviceInstance)

	if deviceInstance != "" {
		if !isPnPDeviceActive(deviceInstance) {
			return model.DirectShowDevice{}, false
		}
	} else if !isInterfaceLinked(entryKey) {
		return model.DirectShowDevice{}, false
	}

	friendlyName, filterData := readInterfaceDeviceParameters(entryKey)
	pnpName, pnpClass, pnpClassGUID, pnpService := readPnPEnumMetadata(deviceInstance)

	if friendlyName == "" {
		friendlyName = pnpName
	}
	friendlyName = strings.TrimSpace(friendlyName)
	if friendlyName == "" {
		return model.DirectShowDevice{}, false
	}

	if !alwaysVideo && !isVideoCaptureInterface(filterData, pnpClass, pnpClassGUID, pnpService) {
		return model.DirectShowDevice{}, false
	}

	isVirtual, kind, backend := ClassifyVideoDevice(friendlyName, deviceInstance, "", "", false)
	return model.DirectShowDevice{
		Name:            friendlyName,
		AlternativeName: deviceInstance,
		IsVirtual:       isVirtual,
		DeviceKind:      kind,
		OutputBackend:   backend,
	}, true
}

func readInterfaceDeviceParameters(entryKey registry.Key) (friendlyName string, filterData []byte) {
	// 优先读取 #GLOBAL\Device Parameters 与 #\GLOBAL\Device Parameters，
	// 随后扫描其他 #<ReferenceString>\Device Parameters 子项。
	candidates := []string{
		`#GLOBAL\Device Parameters`,
		`#\GLOBAL\Device Parameters`,
	}

	if subNames, err := entryKey.ReadSubKeyNames(-1); err == nil {
		for _, sub := range subNames {
			if strings.HasPrefix(sub, "#") && !strings.EqualFold(sub, "#GLOBAL") {
				candidates = append(candidates, sub+`\Device Parameters`)
			}
		}
	}

	for _, relPath := range candidates {
		dpKey, err := registry.OpenKey(entryKey, relPath, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		if friendlyName == "" {
			if fn, _, fnErr := dpKey.GetStringValue("FriendlyName"); fnErr == nil {
				friendlyName = strings.TrimSpace(fn)
			}
		}
		if len(filterData) == 0 {
			if fd, _, fdErr := dpKey.GetBinaryValue("FilterData"); fdErr == nil && len(fd) > 0 {
				filterData = fd
			}
		}
		_ = dpKey.Close()
		if friendlyName != "" && len(filterData) > 0 {
			break
		}
	}
	return friendlyName, filterData
}

func readPnPEnumMetadata(deviceInstance string) (friendlyName, class, classGUID, service string) {
	if deviceInstance == "" {
		return "", "", "", ""
	}
	enumKey, err := registry.OpenKey(registry.LOCAL_MACHINE, pnpEnumRegPath+`\`+deviceInstance, registry.QUERY_VALUE)
	if err != nil {
		return "", "", "", ""
	}
	defer enumKey.Close()

	friendlyName, _, _ = enumKey.GetStringValue("FriendlyName")
	friendlyName = strings.TrimSpace(friendlyName)
	if friendlyName == "" {
		if desc, _, descErr := enumKey.GetStringValue("DeviceDesc"); descErr == nil {
			friendlyName = cleanInfDeviceDesc(desc)
		}
	}
	class, _, _ = enumKey.GetStringValue("Class")
	classGUID, _, _ = enumKey.GetStringValue("ClassGUID")
	service, _, _ = enumKey.GetStringValue("Service")
	return friendlyName, strings.TrimSpace(class), strings.TrimSpace(classGUID), strings.TrimSpace(service)
}

func cleanInfDeviceDesc(desc string) string {
	desc = strings.TrimSpace(desc)
	if idx := strings.LastIndex(desc, ";"); idx >= 0 && idx+1 < len(desc) {
		return strings.TrimSpace(desc[idx+1:])
	}
	return desc
}

func isVideoCaptureInterface(filterData []byte, pnpClass, pnpClassGUID, pnpService string) bool {
	if len(filterData) > 0 && bytes.Contains(filterData, mediaTypeVideoGUID) {
		return true
	}
	if strings.EqualFold(pnpClass, "Camera") || strings.EqualFold(pnpClass, "Image") {
		return true
	}
	if strings.EqualFold(pnpClassGUID, classGUIDCamera) || strings.EqualFold(pnpClassGUID, classGUIDImage) {
		return true
	}
	if strings.EqualFold(pnpService, "usbvideo") {
		return true
	}
	return false
}

// isPnPDeviceActive 调用 Windows 配置管理器（cfgmgr32.dll），
// 校验目标 PnP 设备节点当前处于已连接且已启动状态。
func isPnPDeviceActive(deviceInstance string) bool {
	instPtr, err := windows.UTF16PtrFromString(deviceInstance)
	if err != nil {
		return false
	}

	var devInst uint32
	r0, _, _ := syscall.SyscallN(
		procCMLocateDevNodeW.Addr(),
		uintptr(unsafe.Pointer(&devInst)),
		uintptr(unsafe.Pointer(instPtr)),
		uintptr(cmLocateDevNodeNormal),
	)
	if uint32(r0) != crSuccess {
		return false
	}

	var status, problem uint32
	r1, _, _ := syscall.SyscallN(
		procCMGetDevNodeStatus.Addr(),
		uintptr(unsafe.Pointer(&status)),
		uintptr(unsafe.Pointer(&problem)),
		uintptr(devInst),
		0,
	)
	if uint32(r1) != crSuccess {
		return false
	}
	return (status & dnStarted) != 0
}

func isInterfaceLinked(entryKey registry.Key) bool {
	paths := []string{`Control`, `#GLOBAL\Control`, `#\GLOBAL\Control`}
	for _, p := range paths {
		ctrlKey, err := registry.OpenKey(entryKey, p, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		linked, _, valErr := ctrlKey.GetIntegerValue("Linked")
		_ = ctrlKey.Close()
		if valErr == nil && linked != 0 {
			return true
		}
	}
	return false
}

func probeFallbackPnPCameras() []model.DirectShowDevice {
	var out []model.DirectShowDevice
	usbKey, err := registry.OpenKey(registry.LOCAL_MACHINE, pnpEnumRegPath+`\USB`, registry.ENUMERATE_SUB_KEYS)
	if err != nil {
		return nil
	}
	defer usbKey.Close()

	hwIDs, err := usbKey.ReadSubKeyNames(-1)
	if err != nil {
		return nil
	}
	for _, hw := range hwIDs {
		hwKey, err := registry.OpenKey(usbKey, hw, registry.ENUMERATE_SUB_KEYS)
		if err != nil {
			continue
		}
		instIDs, _ := hwKey.ReadSubKeyNames(-1)
		_ = hwKey.Close()
		for _, inst := range instIDs {
			deviceInstance := `USB\` + hw + `\` + inst
			if !isPnPDeviceActive(deviceInstance) {
				continue
			}
			name, class, classGUID, service := readPnPEnumMetadata(deviceInstance)
			if name != "" && isVideoCaptureInterface(nil, class, classGUID, service) {
				isVirtual, kind, backend := ClassifyVideoDevice(name, deviceInstance, "", "", false)
				out = append(out, model.DirectShowDevice{
					Name:            name,
					AlternativeName: deviceInstance,
					IsVirtual:       isVirtual,
					DeviceKind:      kind,
					OutputBackend:   backend,
				})
			}
		}
	}
	return out
}

// probeDirectShowVirtualFilters 枚举 Windows CLSID_VideoInputDeviceCategory 下注册的 DirectShow 视频输入滤镜，
// 提取 FriendlyName、CLSID 与 InprocServer32 DLL 路径，以 OS 级确定性区分各类虚拟摄像头。
func probeDirectShowVirtualFilters() []model.DirectShowDevice {
	type regRoot struct {
		base registry.Key
		path string
	}
	roots := []regRoot{
		{base: registry.LOCAL_MACHINE, path: `SOFTWARE\Classes\CLSID\` + clsidVideoInputCat + `\Instance`},
		{base: registry.LOCAL_MACHINE, path: `SOFTWARE\WOW6432Node\Classes\CLSID\` + clsidVideoInputCat + `\Instance`},
		{base: registry.CURRENT_USER, path: `Software\Classes\CLSID\` + clsidVideoInputCat + `\Instance`},
	}

	var out []model.DirectShowDevice
	for _, root := range roots {
		catKey, err := registry.OpenKey(root.base, root.path, registry.ENUMERATE_SUB_KEYS|registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		subNames, err := catKey.ReadSubKeyNames(-1)
		if err != nil {
			_ = catKey.Close()
			continue
		}
		for _, sub := range subNames {
			instKey, openErr := registry.OpenKey(catKey, sub, registry.QUERY_VALUE)
			if openErr != nil {
				continue
			}
			friendlyName, _, _ := instKey.GetStringValue("FriendlyName")
			clsid, _, _ := instKey.GetStringValue("CLSID")
			_ = instKey.Close()

			friendlyName = strings.TrimSpace(friendlyName)
			clsid = strings.TrimSpace(clsid)
			if clsid == "" && strings.HasPrefix(sub, "{") && strings.HasSuffix(sub, "}") {
				clsid = sub
			}
			if friendlyName == "" {
				continue
			}

			driverPath := lookupCLSIDDriverPath(clsid)
			lowerDriver := strings.ToLower(driverPath)
			if strings.HasSuffix(lowerDriver, `\ksproxy.ax`) || lowerDriver == "ksproxy.ax" {
				// ksproxy.ax 为 WDM 物理设备代理，由 PnP 分支负责探测
				continue
			}

			isVirtual, kind, backend := ClassifyVideoDevice(friendlyName, "", clsid, driverPath, true)
			out = append(out, model.DirectShowDevice{
				Name:            friendlyName,
				AlternativeName: clsid,
				IsVirtual:       isVirtual,
				DeviceKind:      kind,
				CLSID:           clsid,
				DriverPath:      driverPath,
				OutputBackend:   backend,
			})
		}
		_ = catKey.Close()
	}
	return out
}

func lookupCLSIDDriverPath(clsid string) string {
	if clsid == "" {
		return ""
	}
	candidates := []struct {
		base registry.Key
		path string
	}{
		{base: registry.CLASSES_ROOT, path: `CLSID\` + clsid + `\InprocServer32`},
		{base: registry.LOCAL_MACHINE, path: `SOFTWARE\WOW6432Node\Classes\CLSID\` + clsid + `\InprocServer32`},
		{base: registry.CURRENT_USER, path: `Software\Classes\CLSID\` + clsid + `\InprocServer32`},
	}
	for _, c := range candidates {
		k, err := registry.OpenKey(c.base, c.path, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		val, _, valErr := k.GetStringValue("")
		_ = k.Close()
		val = strings.TrimSpace(val)
		if valErr == nil && val != "" {
			return val
		}
	}
	return ""
}
