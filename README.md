# Fisheye Lens Studio（小圆镜 · 鱼眼虚拟摄像头导播台）

[![Release](https://img.shields.io/github/v/release/suanju/fisheye-lens-studio?style=flat-square&color=18181b&labelColor=27272a)](https://github.com/suanju/fisheye-lens-studio/releases/latest)
[![License](https://img.shields.io/github/license/suanju/fisheye-lens-studio?style=flat-square&color=18181b&labelColor=27272a)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-18181b?style=flat-square&labelColor=27272a)](https://github.com/suanju/fisheye-lens-studio/releases/latest)
[![Pages](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-18181b?style=flat-square&labelColor=27272a)](https://suanju.github.io/fisheye-lens-studio/demo/)

> **项目官网**：[https://suanju.github.io/fisheye-lens-studio/](https://suanju.github.io/fisheye-lens-studio/)  
> **在线 WebGL2 体验台**：[https://suanju.github.io/fisheye-lens-studio/demo/](https://suanju.github.io/fisheye-lens-studio/demo/)  
> **Windows 二进制下载**：[GitHub Releases](https://github.com/suanju/fisheye-lens-studio/releases/latest)

基于 **Wails v3 (`v3.1.0`) + React 19 + TypeScript + Tailwind CSS + shadcn/ui** 构建的 Windows 桌面端实时鱼眼镜头导播工作台。参考并完整工程化升级自 `obs-fisheye`，无需手工配置 OBS 双层滤镜链，一键输出 **Windows DirectShow 虚拟摄像头**，供**抖音直播伴侣、快手直播伴侣、B站直播姬、视频号、腾讯会议、OBS Studio** 直接使用。

---

## 核心特性

- **极简单色无边框桌面工作台**：基于 Wails v3 无边框暗黑/亮色双主题主窗口（支持 GPU View Transitions 原子切换、标题栏拖拽、双击最大化与自定义系统控制键），统一采用中性灰阶导播视觉，并内嵌 [refinec/PingFangSC](https://github.com/refinec/PingFangSC) 苹果苹方 `woff2` 字体包优化中文与 `tabular-nums` 数字排版。
- **原汁原味小圆镜光学引擎 + 9 种创意镜框**：
  - 严格复刻指数径向鱼眼曲线（中心五官防四叶草畸变、圆周紧凑压缩），支持圆内变焦、径向边缘模糊、二次色散彩边、四次方中心暗角、圆周羽化与 GPU CAS 对比度自适应锐化。
  - 新增默认 **`实体猫眼`** 外置广角镜框（暖琥珀→冰蓝光学色散 + 玻璃斜边内反光 + 柔焦镜筒），并内置 `经典黑边`、`棱镜彩虹`、`铸铁井盖`、`金属镜筒`、`赛博流光`、`胶片漏光`、`冰晶霜华`、`战术目镜` 共 9 种实时镜框材质，支持 SQLite 本地持久化与 JSON 预设导入导出。
- **单画布多阶段 WebGL2 合成与高吞吐二进制帧管线**：
  - 内置 6 种两侧留白模式（高斯模糊 / 流光晕染 / 赛博暗格 / 纯黑 / 纯白画廊 / 自定义底色）与圆外 Alpha 透明通道模式。
  - 支持源画面 0°/90°/180°/270° 旋转、9:16 / 3:4 / 1:1 裁剪、水平/垂直镜像与亮度/对比度/饱和度/色温校正。
  - GPU 侧直接执行 `RGBA → BT.709 NV12` 双平面打包与双 PBO 异步读回，配合自定义高吞吐 RFC6455 回环 WebSocket、Worker 融合帧节拍器与 `--no-proxy-server` 直连，实现零 Base64 满帧低延迟送达 Go 端。
- **内置专属 Windows DirectShow 虚拟摄像头 + 兼容双后端**：
  - **Fisheye Lens Camera（默认首选 · 零冲突）**：应用自研独立 C++17 DirectShow 滤镜（`FisheyeLensCam64.dll` 已内嵌），独立版本化三槽环形共享内存，原生支持 `NV12` 与 `RGBA` 透明输出及横竖屏热切换；启动即自动 `HKCU` 免提权注册，并提供一键 `HKLM` 系统级 UAC 权限引导以兼容管理员模式直播伴侣。
  - **OBS Virtual Camera (`OBSVirtualCamVideo`) & UnityCapture (`UnityCapture_Data0`)**：完整保留第三方兼容备用通道。
  - 内置 WebView2 后台防降频参数与 Windows 高精度定时器（`timeBeginPeriod(1)`），最小化或被全屏游戏/直播伴侣遮挡后依然保持满帧稳定推流。
- **OBS 风格编解码录制与 `.shader` 导出**：
  - 支持横屏 `1920×1080` / 抖音竖屏 `1080×1920` / `2K` / `720p` 输出分辨率、`24~60 FPS` 帧率控制、`MJPEG / YUY2 / NV12 / H.264` 采集协商，以及基于 FFmpeg 的 `NVENC / QSV / AMF / libx264` 本地录制。
  - 一键导出完全兼容 `obs-shaderfilter` 插件的 HLSL `.shader` 文件。

## 下载使用（推荐）

前往 [GitHub Releases](https://github.com/suanju/fisheye-lens-studio/releases/latest) 下载 `fisheye-lens-studio-v*-windows-amd64.zip` 解压后直接双击 `fisheye-lens-studio.exe` 运行（无需安装环境，Windows 10/11 已自带 WebView2 Runtime）。

### 接入抖音直播伴侣 / B站直播姬

1. 启动 **Fisheye Lens Studio**，在顶部选择物理摄像头（或拖入本地图片/视频测试），在左右面板选择预设并微调鱼眼强度、镜框风格与留白背景。
2. 如需竖屏直播，点击顶部 **「音视频与编码设置」** 将输出分辨率切换为 `1080×1920 (9:16 竖屏)`。
3. 点击底部状态栏的 **「启动虚拟摄像头」**（或按快捷键 `V`），按首次弹窗提示完成一键系统级授权后状态灯显示 `LIVE`。
4. 打开 **抖音直播伴侣** → 添加素材 → **摄像头** → 选择 **`Fisheye Lens Camera`**（亦可兼容选用 `OBS Virtual Camera` / `Unity Video Capture`），即可直接使用实时小圆镜画面开播。

### 快捷键一览

| 快捷键 | 功能 |
| :--- | :--- |
| `V` | 启动 / 停止虚拟摄像头推流 |
| `C` | 开启 / 关闭原图与鱼眼 A/B 分屏对比 |
| `G` | 显示 / 隐藏光学导播 HUD 校准叠加层 |
| `T` | 切换暗黑 / 亮色导播主题 |

## 从源码构建

### 1. 环境准备

- Windows 10 / 11 (x64) + WebView2 Runtime
- Go `>= 1.24`（开启 `GOTOOLCHAIN=auto` 会自动解析并使用 `go1.26`）
- Node.js `>= 20` + `pnpm`
- （可选）`ffmpeg`（用于硬件编码本地录制与 `dshow` 高级采集探测）：`winget install Gyan.FFmpeg`

```powershell
# 可选：安装 Wails v3 CLI（用于热重载开发）
go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
```

### 2. 开发与生产构建

```powershell
# 安装前端依赖并构建静态产物
pnpm --dir frontend install
pnpm --dir frontend run build

# 开发运行（方式 A：Wails v3 热重载；方式 B：直接 Go 启动）
wails3 dev
go run .

# 校验 Go 单元测试与生产环境构建
go test ./...
go build -tags production -ldflags="-s -w -H windowsgui" -o bin/fisheye-lens-studio.exe .
go build -ldflags="-s -w" -o bin/vcam_verify.exe ./cmd/vcam_verify
```

## 文档导航

- [AGENTS.md](./AGENTS.md) — 开发规范与架构红线契约
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — 渲染管线与共享内存 IPC 详细设计
- [drivers/README.md](./drivers/README.md) — 独立打包分发 DirectShow 虚拟摄像头驱动指南

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
