package main

import (
	"embed"
	"log"
	"os"
	"strings"

	"fisheye_lens/internal/frameserver"
	"fisheye_lens/internal/media"
	"fisheye_lens/internal/service"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/appicon.png
var appIcon []byte

func main() {
	frameHub, err := frameserver.NewHub()
	if err != nil {
		log.Fatalf("初始化二进制帧接收中心失败: %v", err)
	}
	defer frameHub.Close()

	recorder := media.NewRecorder()
	presetSvc := service.NewPresetService()
	deviceSvc := service.NewDeviceService(frameHub)
	vcamSvc := service.NewVirtualCamService(frameHub, recorder)
	recorderSvc := service.NewRecorderService(frameHub, recorder)

	// 直播防降频核心参数：当本软件最小化或被抖音直播伴侣、全屏游戏遮挡时，
	// 防止 WebView2 对后台定时器与渲染管线限速，确保虚拟摄像头稳定满帧推流。
	browserArgs := []string{
		"--disable-background-timer-throttling",
		"--disable-renderer-backgrounding",
		"--disable-backgrounding-occluded-windows",
	}
	if cdpPort := strings.TrimSpace(os.Getenv("FISHEYE_CDP_PORT")); cdpPort != "" {
		browserArgs = append(browserArgs, "--remote-debugging-port="+cdpPort)
	}
	if autoMedia := strings.TrimSpace(os.Getenv("FISHEYE_AUTO_MEDIA")); autoMedia == "1" || strings.EqualFold(autoMedia, "true") {
		browserArgs = append(browserArgs,
			"--use-fake-ui-for-media-stream",
			"--autoplay-policy=no-user-gesture-required",
		)
	}

	app := application.New(application.Options{
		Name:        "Fisheye Lens Studio",
		Description: "小圆镜光学鱼眼合成器与虚拟摄像头桌面工作台",
		Icon:        appIcon,
		Services: []application.Service{
			application.NewService(presetSvc),
			application.NewService(deviceSvc),
			application.NewService(vcamSvc),
			application.NewService(recorderSvc),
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

	// 创建无边框暗黑桌面主窗口，保留 Windows 原生阴影与边缘缩放体验。
	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             "studio-main",
		Title:            "Fisheye Lens Studio · 小圆镜鱼眼虚拟摄像头工作台",
		Width:            1440,
		Height:           900,
		MinWidth:         1120,
		MinHeight:        720,
		Frameless:        true,
		BackgroundColour: application.NewRGB(9, 9, 11), // zinc-950 深灰黑底色
		EnableFileDrop:   true,
		Windows: application.WindowsWindow{
			Theme: application.Dark,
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
