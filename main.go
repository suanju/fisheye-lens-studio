package main

import (
	"embed"
	"log"
	"net/http"
	"os"
	"strings"

	"fisheye_lens/internal/frameserver"
	"fisheye_lens/internal/media"
	"fisheye_lens/internal/service"
	"fisheye_lens/internal/storage"
	"fisheye_lens/internal/virtualcam"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var appIcon []byte

// settingsBeaconServer 将 SettingsService 的 HTTP sendBeacon 保底落盘处理器
// 挂载到独立 AssetServer 路由 `/api/settings`，与 Wails RPC 服务互不干扰。
type settingsBeaconServer struct {
	svc *service.SettingsService
}

func (s *settingsBeaconServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if s.svc != nil {
		s.svc.ServeHTTP(w, r)
		return
	}
	w.WriteHeader(http.StatusServiceUnavailable)
}

func main() {
	store, err := storage.OpenDefault()
	if err != nil {
		log.Printf("警告：初始化 SQLite 持久化数据库失败，将回退至内存模式: %v", err)
	}
	if store != nil {
		defer store.Close()
	}

	frameHub, err := frameserver.NewHub()
	if err != nil {
		log.Fatalf("初始化二进制帧接收中心失败: %v", err)
	}
	defer frameHub.Close()

	recorder := media.NewRecorder()
	settingsSvc := service.NewSettingsService(store)
	presetSvc := service.NewPresetServiceWithStore(store)
	vcamSvc := service.NewVirtualCamService(frameHub, recorder)
	deviceSvc := service.NewDeviceService(frameHub, vcamSvc.ActiveBackend)
	recorderSvc := service.NewRecorderService(frameHub, recorder)

	// 启动即自动释放并注册应用专属虚拟摄像头驱动（Fisheye Lens Camera，HKCU 免提权，毫秒级幂等）
	if dllPath, drvErr := virtualcam.EnsureDedicatedDriverReady(); drvErr != nil {
		log.Printf("警告：初始化专属虚拟摄像头驱动失败: %v", drvErr)
	} else {
		log.Printf("专属虚拟摄像头「Fisheye Lens Camera」已就绪: %s", dllPath)
	}

	// 启动即应用 SQLite 中保存的输出分辨率/帧率并同步专属与 OBS 虚拟摄像头配置
	initialSettings := settingsSvc.LoadSettings()
	vcamSvc.ApplyInitialVideoConfig(initialSettings.VideoConfig)

	// 直播防降频与本地直连核心参数：
	// 1. 当本软件最小化或被抖音直播伴侣、全屏游戏遮挡时，防止 WebView2 对后台定时器与渲染管线限速；
	// 2. 允许无手势视频自动播放，保障进入应用后摄像头实时预览即刻启动；
	// 3. 禁用系统代理（--no-proxy-server）：当用户开启 Clash/v2ray/Fiddler 等包含 `<-loopback>` 规则的
	//    系统代理时，Chromium 默认会把 ws://127.0.0.1 二进制帧流也绕道本地代理转发，导致 1080p60 NV12 被限速至 ~19 FPS；
	//    本应用为纯本地离线桌面工作台，直连回环网卡可彻底消除代理转发瓶颈。
	browserArgs := []string{
		"--disable-background-timer-throttling",
		"--disable-renderer-backgrounding",
		"--disable-backgrounding-occluded-windows",
		"--autoplay-policy=no-user-gesture-required",
		"--no-proxy-server",
	}
	if cdpPort := strings.TrimSpace(os.Getenv("FISHEYE_CDP_PORT")); cdpPort != "" {
		browserArgs = append(browserArgs, "--remote-debugging-port="+cdpPort)
	}
	if autoMedia := strings.TrimSpace(os.Getenv("FISHEYE_AUTO_MEDIA")); autoMedia == "1" || strings.EqualFold(autoMedia, "true") {
		browserArgs = append(browserArgs,
			"--use-fake-ui-for-media-stream",
		)
	}

	app := application.New(application.Options{
		Name:        "Fisheye Lens Studio",
		Description: "小圆镜光学鱼眼合成器与虚拟摄像头桌面工作台",
		Icon:        appIcon,
		Services: []application.Service{
			application.NewService(settingsSvc),
			application.NewService(presetSvc),
			application.NewService(deviceSvc),
			application.NewService(vcamSvc),
			application.NewService(recorderSvc),
			application.NewServiceWithOptions(&settingsBeaconServer{svc: settingsSvc}, application.ServiceOptions{
				Name:  "SettingsBeaconServer",
				Route: "/api/settings",
			}),
			application.NewServiceWithOptions(frameHub, application.ServiceOptions{
				Name:  "FrameIngestServer",
				Route: "/api/frames",
			}),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Windows: application.WindowsOptions{
			AdditionalBrowserArgs: browserArgs,
		},
	})

	initialBg := application.NewRGB(9, 9, 11) // zinc-950 深灰黑底色
	initialTheme := application.Dark
	if strings.EqualFold(initialSettings.ThemeMode, "light") {
		initialBg = application.NewRGB(250, 250, 250) // zinc-50 亮色底色
		initialTheme = application.Light
	}

	// 创建无边框桌面主窗口，保留 Windows 原生阴影与边缘缩放体验。
	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             "studio-main",
		Title:            "Fisheye Lens Studio · 小圆镜鱼眼虚拟摄像头工作台",
		Width:            1440,
		Height:           900,
		MinWidth:         1120,
		MinHeight:        720,
		Frameless:        true,
		BackgroundColour: initialBg,
		EnableFileDrop:   true,
		Windows: application.WindowsWindow{
			Theme: initialTheme,
		},
		Permissions: map[application.PermissionType]application.Permission{
			application.PermissionCamera:     application.PermissionAllow,
			application.PermissionMicrophone: application.PermissionAllow,
		},
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
