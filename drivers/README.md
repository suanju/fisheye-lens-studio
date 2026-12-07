# Windows DirectShow 虚拟摄像头驱动目录（`drivers/`）

Fisheye Lens Studio 会将实时渲染后的画面直接写入 Windows 命名共享内存。为了使**抖音直播伴侣**、**快手直播伴侣**、**B站直播姬**或**腾讯会议**能够将该共享内存流识别为可选摄像头设备，系统中需要注册对应的 DirectShow Filter DLL。

## 模式 1：免安装复用本机已有 OBS Virtual Camera（默认推荐）

如果电脑上已经安装了 **OBS Studio（>= 26.0）**（默认路径通常为 `C:\Program Files\obs-studio\data\obs-plugins\win-dshow\obs-virtualcam-module64.dll`），Windows 系统中已经注册了 `OBS Virtual Camera` 的 DirectShow CLSID `{A3FCE0F5-3493-419F-958A-ABA1250EC20B}`。
- **无需任何额外配置**：先关闭 OBS 自身的虚拟摄像头，在 Fisheye Lens Studio 中点击「启动虚拟摄像头」，再在直播伴侣中选择 **`OBS Virtual Camera`** 即可实时出画。

## 模式 2：独立分发打包（面向未安装 OBS 的用户）

当需要将 Fisheye Lens Studio 打包分发给未安装 OBS 的主播时，可将以下任一（或全部）开源 DirectShow 滤镜 DLL 放入本目录：

1. **OBS VirtualCam 模块（GPLv2）**：
   - `drivers/obs-virtualcam/obs-virtualcam-module64.dll`
   - `drivers/obs-virtualcam/obs-virtualcam-module32.dll`
2. **UnityCapture 滤镜（MIT 协议，支持 RGBA 透明圆镜与多开实例）**：
   - `drivers/unitycapture/UnityCaptureFilter64bit.dll`
   - `drivers/unitycapture/UnityCaptureFilter32bit.dll`

应用内置的 `VirtualCamService.RegisterDriver(dllPath)` 会通过 UAC 提权执行 `regsvr32 /s <dll_path>`，用户只需在软件内打开 **「音视频设置 → 虚拟摄像头驱动」** 即可一键完成注册。
