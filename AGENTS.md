# AGENTS.md — Fisheye Lens Studio 开发规范与架构红线

本文件定义了 **Fisheye Lens Studio（小圆镜鱼眼虚拟摄像头工作台）** 的核心架构不变量、编码规范与常用工程命令，供 AI 编程助手与项目维护者共同遵循。

---

## 1. 项目定位与核心目标

**Fisheye Lens Studio** 是一款基于 **Wails v3 (`v3.1.0`) + React 19 + TypeScript + Tailwind CSS + shadcn/ui** 构建的 Windows 独立桌面端导播与虚拟摄像头工具。

它对 `obs-fisheye` 圆形鱼眼（“小圆镜”）着色器与 HTML 调参台进行了完整桌面端工程化升级，提供以下核心能力：
1. **实时圆形鱼眼与两侧模糊留白合成**：与 `fisheye-circle.shader` 保持 100% 数学公式一致。
2. **OBS 风格音视频管线控制**：支持物理采集设备选择、`MJPEG / YUY2 / NV12 / H.264` 采集解码协商、源画面裁剪/镜像/色彩校正、`1920×1080` 横屏与 `1080×1920` 竖屏输出分辨率、`24–60 FPS` 帧率节拍，以及 `NVENC / QSV / AMF / libx264` 本地录制。
3. **Windows DirectShow 虚拟摄像头直出**：基于 `OBSVirtualCamVideo`（NV12 共享内存）与 `UnityCapture`（RGBA 共享内存），可直接接入**抖音直播伴侣**、**快手直播伴侣**、**B站直播姬**、**腾讯会议**与 **OBS Studio**。

---

## 2. 技术栈与常用命令

### 后端（Go + Wails v3）
- **模块名**：`fisheye_lens`（`go 1.26.0`，由 `GOTOOLCHAIN=auto` 自动解析）
- **桌面框架**：`github.com/wailsapp/wails/v3 v3.1.0`（无边框暗黑主窗口 `Frameless: true`）
- **系统调用**：`golang.org/x/sys/windows`（纯 Go 实现 Win32 共享内存与注册表探测；**优先使用纯 Go 而非 CGO**，除非目标 C 库无对应 Win32 系统调用）
- **二进制帧通信**：`github.com/coder/websocket`（高吞吐本地回环二进制视频帧接入）

### 前端（`frontend/`）
- **构建与框架**：Vite 6 + React 19 + TypeScript 5
- **样式与组件**：Tailwind CSS + **shadcn/ui**（`Radix UI` 原语 + `class-variance-authority` + `clsx` + `tailwind-merge` + `lucide-react`），内置 `refinec/PingFangSC`（woff2）苹果苹方字体包
- **状态管理**：`zustand`（`frontend/src/store/useStudioStore.ts`）
- **Wails 运行时**：`@wailsio/runtime`

### 常用命令
```powershell
# 首次安装 Wails v3 CLI
go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0

# 校验 Go 后端编译与单元测试
go build ./...
go test ./...

# 安装前端依赖并执行类型检查与打包
pnpm --dir frontend install
pnpm --dir frontend run typecheck
pnpm --dir frontend run build

# 启动桌面端热重载开发模式
wails3 dev

# 构建生产环境 Windows 可执行文件
wails3 build
```

---

## 3. 不可妥协的架构红线

### 红线 1 — 着色器与导出器数学公式严格一致
圆形鱼眼指数径向曲线（`S = (exp(FISHEYE * tt) - 1.0) / (exp(FISHEYE) - 1.0) / ZOOM`）、径向三采样边缘模糊、二次径向色散、四次方中心暗角、镜筒黑边压暗以及圆周平滑羽化，必须在以下位置保持严格同步：
- `frontend/src/engine/shaders.ts`（WebGL2 `GLSL ES 3.00` 实时合成器）
- `internal/shader/exporter.go`（面向 `obs-shaderfilter` 的 HLSL `.shader` 导出器）
- `internal/model/types.go` 与 `frontend/src/types/studio.ts`（参数结构体与默认值）

切勿仅修改其中一处的参数名或数学语义而遗漏其余三处。

### 红线 2 — 严禁通过 JSON / Base64 RPC 传输视频帧
Wails v3 绑定的服务方法（`internal/service/*`）仅限用于**控制面 RPC**（预设读写、设备能力探测、启停虚拟摄像头或录制、1 Hz 运行遥测）。
- **严禁**把 `1920×1080` 或 `1080×1920` 视频帧编码为 Base64 字符串或 JSON `[]byte` 数组经由 Wails 方法调用传递。
- 高频视频帧必须完全以**原始二进制数据包**（`16 字节帧头 + NV12/RGBA 像素数据`）经由 `internal/frameserver/hub.go` 传输（本地回环二进制 WebSocket 或同源 `/api/frames/push` `application/octet-stream`）。

### 红线 3 — Win32 共享内存 ABI 二进制兼容
`internal/virtualcam/obs_sharedmem_windows.go` 直接与 `obs-virtualcam-module64.dll` / `obs-virtualcam-module32.dll` 内存对接：
- `obsQueueHeader` 结构体大小**必须严格为 80 字节**（`unsafe.Sizeof(obsQueueHeader{}) == 80`），保留 `Cy uint32` 与 `Interval uint64` 之间显式 4 字节对齐填充。
- 三个环形缓冲槽偏移量（`Offsets[0..2]`）**必须按 32 字节对齐**（`alignSize32`），且每个帧槽以 **32 字节帧头**起始（偏移 `+0` 处为 100ns 单位的 `uint64` 时间戳，偏移 `+32` 处起为 `NV12` 像素数据）。
- `NV12` 帧的宽高尺寸（`width`、`height`）必须强制修正为**偶数**（`w & ^1`、`h & ^1`）。

### 红线 4 — 面向直播伴侣用户的后台防降频机制
主播在使用**抖音直播伴侣**或全屏游戏时，通常会将本软件最小化到后台运行。
- **严禁移除** `main.go` 中 `WindowsOptions.AdditionalBrowserArgs` 里的 `--disable-background-timer-throttling`、`--disable-renderer-backgrounding` 与 `--disable-backgrounding-occluded-windows`。
- 当虚拟摄像头推流或本地录制处于激活状态时，必须由非节流定时器驱动渲染与推帧循环，而不能仅依赖前台 `requestAnimationFrame`。

### 红线 5 — UI / UX 视觉与交互标准（Tailwind + shadcn/ui）
- 保持克制单色调的暗黑导播台主题（`dark` 根节点、`zinc-950` 舞台背景、`zinc-900` 参数面板、细腻 `1px` `zinc-800` 边框、高对比黑白灰阶主按钮与状态徽章，避免花哨霓虹色）。
- 使用无边框自定义标题栏（`--wails-draggable: drag` 拖拽热区、双击最大化/还原、右上角极简窗口控制按钮），并隐藏预设画廊区域的冗余原生滚动条。
- 统一复用 `frontend/src/components/ui/` 下的 `shadcn/ui` 组件，不引入其他竞争性组件库（如 MUI、Ant Design）。
- 所有动态数字读数（滑块数值、FPS、码率、分辨率标识、录制计时）必须使用 `tabular-nums` 防止实时拖动或遥测刷新时产生排版抖动；全局使用打包内嵌的 `PingFang SC` 字体以消除 Windows 低清宋体回退。
- 始终保持浏览器独立运行（`pnpm dev` 无 Wails 宿主环境）下的优雅降级：通过 `wailsBridge.ts` 检测 `window._wails` 是否存在，避免直接崩溃。

---

## 4. 目录职责划分

| 路径 | 核心职责 |
| :--- | :--- |
| `main.go` | Wails v3 应用初始化、无边框暗黑主窗口配置、WebView2 摄像头权限与后台防降频参数、服务注册 |
| `internal/model/` | 鱼眼光学参数、OBS 画布/帧率配置、编解码配置、设备能力及实时遥测的权威 Go 结构体定义 |
| `internal/shader/` | 兼容 Exeldro `obs-shaderfilter` 插件的 HLSL `.shader` 生成器 |
| `internal/virtualcam/` | Windows DirectShow 虚拟摄像头共享内存驱动（`OBSVirtualCamVideo` NV12 与 `UnityCapture` RGBA）、注册表 CLSID 诊断与 `regsvr32` 提权注册助手 |
| `internal/media/` | FFmpeg 可执行文件解析、原生 Windows / DirectShow 设备与编码器探测、硬件/软件管道本地录制器 |
| `internal/frameserver/` | 零拷贝二进制帧接入中心（本地回环 WebSocket + AssetServer HTTP 推送处理） |
| `internal/service/` | 轻量化 Wails v3 控制面服务（`PresetService`、`VirtualCamService`、`DeviceService`、`RecorderService`） |
| `frontend/src/assets/fonts/` | 内嵌 `refinec/PingFangSC` 苹果苹方 `woff2` 字体文件（Regular / Medium / Semibold） |
| `frontend/src/engine/` | 单画布多阶段 WebGL2 渲染器、GLSL 着色器、GPU `RGBA->NV12` 打包器、双 PBO 异步读回、几何校准测试卡 |
| `frontend/src/components/ui/` | `shadcn/ui` 基础原子组件 |
| `frontend/src/components/studio/` | 导播工作台业务面板（无边框顶栏 `HeaderBar`、舞台预览 `PreviewStage`、参数面板 `InspectorPanel`、设置弹窗 `ObsSettingsDialog`、底部状态栏 `StatusBar`） |
