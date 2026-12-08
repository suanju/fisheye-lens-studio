# Windows DirectShow 虚拟摄像头驱动目录（`drivers/`）

Fisheye Lens Studio 会将实时渲染后的画面直接写入 Windows 命名共享内存，并通过 DirectShow Source Filter 暴露给**抖音直播伴侣**、**快手直播伴侣**、**B站直播姬**、**OBS Studio**与**腾讯会议**等任意标准摄像头消费端。

## 模式 1：内置应用专属虚拟摄像头 — `Fisheye Lens Camera`（默认首选 · 零冲突）

`drivers/fisheye-vcam/` 包含本应用完全独立的 C++17 DirectShow 虚拟摄像头滤镜源码与零依赖编译产物（`FisheyeLensCam64.dll`）：
- **CLSID**：`{F158E7E1-4C45-4E53-9A1B-7F8E2D3C4B01}`
- **设备名称**：`Fisheye Lens Camera`
- **独立 IPC 协议**：`FisheyeLensCam_Ctrl`（128 字节控制块）+ `FisheyeLensCam_Data_<generation>`（版本化三槽环形共享内存），与 `OBSVirtualCamVideo` 彻底隔离，永不与 OBS Studio 冲突；支持 `NV12 / YUY2 / I420 / RGB32` 协商、原生 `NV12` 与 `RGBA` 透明输入、横竖屏热切换以及写入端离线自动待机画面。
- **开箱即用**：该 DLL 已通过 `//go:embed` 内嵌进应用二进制，启动时自动释放至 `%APPDATA%\FisheyeLensStudio\drivers\FisheyeLensCam64.dll` 并在 `HKCU\Software\Classes` 免 UAC 提权完成注册；若下游直播伴侣以管理员身份运行，可在应用内「音视频设置 → 虚拟摄像头驱动」点击「系统级注册 (管理员)」写入 `HKLM`。
- **重新编译驱动**：
  ```powershell
  pwsh -NoProfile -ExecutionPolicy Bypass -File drivers\fisheye-vcam\build.ps1
  ```

## 模式 2：兼容备用后端（OBS Virtual Camera / UnityCapture）

如需兼容旧工作流，应用亦保留对以下第三方 DirectShow 虚拟摄像头共享内存协议的支持：
1. **OBS Virtual Camera**（CLSID `{A3FCE0F5-3493-419F-958A-ABA1250EC20B}`，`OBSVirtualCamVideo` NV12 共享内存）
2. **Unity Video Capture**（CLSID `{5C2CD55C-92AD-4999-8666-912BD3E70001}`，`UnityCapture_Data` RGBA 共享内存）
