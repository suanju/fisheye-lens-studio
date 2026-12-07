# Fisheye Lens Studio — 技术架构与实现设计

## 1. 架构总览

**Fisheye Lens Studio** 将原有的 `obs-fisheye` 着色器与网页调参台全面升级为独立的广播级 Windows 桌面工作台，核心技术架构如下：

- **桌面运行时与后端**：基于 [Wails v3 (`v3.1.0`)](https://github.com/wailsapp/wails) 与 Go（`go >= 1.26.0`，由 `GOTOOLCHAIN=auto` 自动解析），采用无边框暗黑主窗口（`Frameless: true`）
- **前端界面**：React 19 + TypeScript + Vite + Tailwind CSS + [shadcn/ui](https://ui.shadcn.com/)，内嵌 `refinec/PingFangSC`（woff2）字体与单色调导播台视觉体系
- **实时图形合成引擎**：单画布多阶段 WebGL2（`GLSL ES 3.00`）渲染管线，支持 GPU 侧 `RGBA -> BT.709 NV12` 双平面打包与双缓冲 `PIXEL_PACK_BUFFER`（PBO）异步读回
- **虚拟摄像头输出**：纯 Go 实现的 Win32 命名共享内存 IPC 写入器，直接对接 **OBS Virtual Camera (`OBSVirtualCamVideo`)** 与 **UnityCapture (`UnityCapture_Data0`)**，可在**抖音直播伴侣**、**快手直播伴侣**、**B站直播姬**、**腾讯会议**与 **OBS Studio** 中直接作为摄像头源选用
- **OBS 风格编解码与录制引擎**：通过 FFmpeg 子进程原始帧标准输入管道实现硬件加速录制（`h264_nvenc`、`hevc_nvenc`、`h264_qsv`、`h264_amf`）与软编回退（`libx264`），同时支持采集格式与硬件解码器探测（`MJPEG`、`YUY2`、`NV12`、`H.264`）

---

## 2. 核心数据流设计

1. **控制面（`@wailsio/runtime` RPC 与窗口控制）**：
   - 仅承担低频控制操作：读写预设、查询 DirectShow/FFmpeg 系统能力、启停虚拟摄像头或录制、导出 `obs-shaderfilter` 兼容的 `.shader` 代码、1 Hz 遥测轮询，以及无边框窗口最小化/最大化/关闭控制。
2. **数据面（零 Base64 原始二进制帧高速通道）**：
   - 高频视频帧（`1920×1080` 或 `1080×1920` @ `30/60 FPS`）**绝不**经过 JSON/Base64 Wails 绑定通道。
   - WebGL2 渲染器第 3 阶段直接在 GPU 中打包 `NV12`（`宽 × 高 × 1.5` 字节）或输出原始 `RGBA`（`宽 × 高 × 4` 字节，用于 UnityCapture 圆外透明模式），以二进制包（`16 字节帧头 + 像素载荷`）经本地回环二进制 WebSocket（`ws://127.0.0.1:<port>/ws/frames?token=<session_token>`）或同源 AssetServer 接口（`POST /api/frames/push`）实时送达 Go 端。
3. **后台防降频保障**：
   - WebView2 启动时注入 `--disable-background-timer-throttling`、`--disable-renderer-backgrounding` 与 `--disable-backgrounding-occluded-windows`，确保主播将工作台最小化到直播伴侣后台后仍能持续稳定满帧推流。

---

## 3. 虚拟摄像头共享内存内存布局

### 3.1 OBS Virtual Camera（`OBSVirtualCamVideo`）
与 `obs-studio/plugins/win-dshow/shared-memory-queue.c` 保持逐字节 ABI 一致：
- 命名内存映射对象：`OBSVirtualCamVideo`
- 队列头大小：`80` 字节（在 `uint32 cy` 与 `uint64 interval` 之间显式保留 4 字节对齐填充），按 `32` 字节对齐后首帧槽偏移 `offset_frame[0] = 96`。
- 3 个环形帧槽，每个槽起始地址均按 `32` 字节对齐：
  - `32 字节` 帧头（偏移 `+0` 处为 100ns 精度的 `uint64` 时间戳）
  - `cx * cy * 3 / 2` 字节 `NV12` 像素数据（`Y` 亮度平面 `[cx*cy]` + 交错 `UV` 色度平面 `[cx*cy/2]`）。

### 3.2 UnityCapture（`UnityCapture_Data0`）
与 `schellingb/UnityCapture/Source/shared.inl` 保持一致：
- 命名同步与映射对象（实例 0）：`UnityCapture_Mutx`、`UnityCapture_Want`、`UnityCapture_Sent`、`UnityCapture_Data`
- 支持 `FORMAT_UINT8`（每通道 8-bit `RGBA`），可在下游直播软件中直接使用圆外透明叠加模式（`TRANSPARENT = 1`）。
