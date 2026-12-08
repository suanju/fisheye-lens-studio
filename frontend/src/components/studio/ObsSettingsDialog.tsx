import { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Monitor,
  Moon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Star,
  Sun,
} from "lucide-react";
import { BrandLogo } from "@/components/studio/BrandLogo";
import {
  ActionButton,
  Label,
  ModalDialog,
  NumberInput,
  ParameterSlider,
  StatusPill,
  StudioSelect,
} from "@/components/ui/studio-primitives";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/useStudioStore";
import type { ThemeMode, VirtualCamBackend } from "@/types/studio";

const RESOLUTION_PRESETS = [
  { key: "1920x1080", label: "1920×1080 (16:9 横屏直播标准)", w: 1920, h: 1080 },
  { key: "1080x1920", label: "1080×1920 (9:16 抖音直播伴侣竖屏)", w: 1080, h: 1920 },
  { key: "1440x2560", label: "1440×2560 (9:16 2K 竖屏超清)", w: 1440, h: 2560 },
  { key: "2560x1440", label: "2560×1440 (16:9 2K 超清)", w: 2560, h: 1440 },
  { key: "1280x720", label: "1280×720 (16:9 720p 低负载)", w: 1280, h: 720 },
];

export function ObsSettingsDialog() {
  const open = useStudioStore((s) => s.settingsOpen);
  const setOpen = useStudioStore((s) => s.setSettingsOpen);
  const videoConfig = useStudioStore((s) => s.videoConfig);
  const captureConfig = useStudioStore((s) => s.captureConfig);
  const encoderConfig = useStudioStore((s) => s.encoderConfig);
  const virtualCamBackend = useStudioStore((s) => s.virtualCamBackend);
  const capabilities = useStudioStore((s) => s.capabilities);
  const themeMode = useStudioStore((s) => s.themeMode);
  const resolvedTheme = useStudioStore((s) => s.resolvedTheme);

  const setVideoConfig = useStudioStore((s) => s.setVideoConfig);
  const setCaptureConfig = useStudioStore((s) => s.setCaptureConfig);
  const setEncoderConfig = useStudioStore((s) => s.setEncoderConfig);
  const setVirtualCamBackend = useStudioStore((s) => s.setVirtualCamBackend);
  const setThemeMode = useStudioStore((s) => s.setThemeMode);
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const refreshVideoDevices = useStudioStore((s) => s.refreshVideoDevices);
  const requestDriverPermission = useStudioStore((s) => s.requestDriverPermission);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [section, setSection] = useState<"video" | "codec" | "vcam" | "appearance">("video");
  const [probingDrivers, setProbingDrivers] = useState(false);
  const [registeringBackend, setRegisteringBackend] = useState<VirtualCamBackend | null>(null);

  // 打开设置弹窗或停留在虚拟摄像头面板时，实时巡检驱动注册与外部共享内存占用状态
  useEffect(() => {
    if (!open) return;
    void refreshVideoDevices();
    if (section !== "vcam") return;
    const id = window.setInterval(() => {
      void refreshVideoDevices();
    }, 3500);
    return () => window.clearInterval(id);
  }, [open, refreshVideoDevices, section]);

  const handleRefreshDrivers = async () => {
    setProbingDrivers(true);
    try {
      await refreshVideoDevices();
      setStatusBanner("已刷新虚拟摄像头驱动与系统视频设备探测状态");
    } finally {
      window.setTimeout(() => setProbingDrivers(false), 320);
    }
  };

  const currentResKey = `${videoConfig.canvasWidth}x${videoConfig.canvasHeight}`;

  const handleRegisterDriver = async (backend: VirtualCamBackend, dllPath: string) => {
    if (registeringBackend) return;
    setRegisteringBackend(backend);
    setStatusBanner("正在申请 Windows 管理员权限以完成系统级驱动注册，请在 UAC 弹窗中确认...");
    try {
      const updated = await requestDriverPermission(backend, dllPath);
      await refreshVideoDevices();
      await bootstrap();
      setStatusBanner(
        `「${updated.displayName || "虚拟摄像头"}」已完成系统级 (HKLM) 授权注册，所有直播软件均可识别`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const clean = msg.replace(/^Error:\s*/i, "").trim();
      setStatusBanner(
        /取消|cancel/i.test(clean)
          ? "已取消 Windows 管理员权限授权"
          : `系统级驱动注册失败: ${clean}`
      );
    } finally {
      setRegisteringBackend(null);
    }
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={setOpen}
      title="OBS 音视频管线、编解码与虚拟摄像头设置"
      subtitle="配置输出画布分辨率、帧率、采集解码加速、NVENC 硬件编码器与直播伴侣虚拟摄像头驱动"
      maxWidthClass="max-w-3xl"
    >
      <div className="grid grid-cols-[170px_1fr] gap-4 min-h-[380px]">
        {/* 左侧分组导航 */}
        <nav
          role="tablist"
          aria-orientation="vertical"
          className="space-y-1 border-r border-zinc-200/90 dark:border-zinc-800/80 pr-3"
        >
          {[
            { id: "video" as const, label: "视频画布与帧率" },
            { id: "codec" as const, label: "采集解码与编码器" },
            { id: "vcam" as const, label: "虚拟摄像头驱动" },
            { id: "appearance" as const, label: "外观与主题" },
          ].map((tab) => {
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`settings-tab-${tab.id}`}
                onClick={() => setSection(tab.id)}
                className={cn(
                  "relative z-10 w-full text-left px-3 py-2 rounded-md text-xs font-medium transition-colors select-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400",
                  active
                    ? "text-zinc-950 dark:text-zinc-50"
                    : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                )}
              >
                {active && (
                  <motion.div
                    layoutId="obs-settings-nav-pill"
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className="pointer-events-none absolute inset-0 -z-10 rounded-md border border-zinc-200/90 bg-zinc-100 shadow-sm dark:border-zinc-700/90 dark:bg-zinc-800 dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]"
                  />
                )}
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* 右侧配置内容区 */}
        <div className="space-y-4 overflow-y-auto max-h-[min(430px,56vh)] pr-1">
          {section === "video" && (
            <div className="space-y-3.5">
              <StudioSelect
                label="基础 / 输出画布分辨率 (支持横屏与抖音竖屏)"
                value={currentResKey}
                options={RESOLUTION_PRESETS.map((r) => ({ value: r.key, label: r.label }))}
                onChange={(key) => {
                  const found = RESOLUTION_PRESETS.find((r) => r.key === key);
                  if (found) {
                    void setVideoConfig({ canvasWidth: found.w, canvasHeight: found.h });
                  }
                }}
              />

              <div className="grid grid-cols-2 gap-3">
                <StudioSelect
                  label="输出帧率 (FPS)"
                  value={videoConfig.fps}
                  options={[
                    { value: 24, label: "24 FPS (电影感)" },
                    { value: 25, label: "25 FPS (PAL)" },
                    { value: 30, label: "30 FPS (标准直播推荐)" },
                    { value: 50, label: "50 FPS" },
                    { value: 60, label: "60 FPS (高帧丝滑)" },
                  ]}
                  onChange={(fps) => void setVideoConfig({ fps })}
                />

                <StudioSelect
                  label="帧传输像素格式"
                  value={videoConfig.pixelFormat}
                  options={[
                    { value: "nv12", label: "NV12 (GPU 硬件直出 · 省 62.5% 带宽)" },
                    { value: "rgba", label: "RGBA (保留 Alpha 透明通道)" },
                  ]}
                  onChange={(pixelFormat) => void setVideoConfig({ pixelFormat })}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <StudioSelect
                  label="YUV 色彩矩阵"
                  value={videoConfig.colorSpace}
                  options={[
                    { value: "rec709", label: "Rec.709 (高清直播标准)" },
                    { value: "rec601", label: "Rec.601 (标清兼容)" },
                  ]}
                  onChange={(colorSpace) => void setVideoConfig({ colorSpace })}
                />

                <StudioSelect
                  label="色彩动态范围"
                  value={videoConfig.colorRange}
                  options={[
                    { value: "partial", label: "局部 Limited (16-235)" },
                    { value: "full", label: "全范围 Full (0-255)" },
                  ]}
                  onChange={(colorRange) => void setVideoConfig({ colorRange })}
                />
              </div>

              <div className="rounded-lg border border-zinc-200/90 bg-zinc-50/85 dark:border-zinc-800 dark:bg-zinc-900/50 p-3 space-y-2">
                <ParameterSlider
                  label="画质清晰度锐化 (GPU AMD CAS 无白边增强)"
                  value={Math.round(
                    (typeof videoConfig.sharpness === "number" && Number.isFinite(videoConfig.sharpness)
                      ? videoConfig.sharpness
                      : 0.45) * 100
                  )}
                  min={0}
                  max={100}
                  step={5}
                  defaultValue={45}
                  decimals={0}
                  unit="%"
                  onChange={(pct) => void setVideoConfig({ sharpness: Number((pct / 100).toFixed(2)) })}
                />
                <p className="text-[10.5px] text-zinc-500 leading-relaxed">
                  鱼眼镜头中心存在约 2.4× 光学放大，开启 4K 超采样采集 + 35%–55% GPU CAS 锐化可显著抵消放大柔化与 NV12 4:2:0 色度损失；如直播伴侣此前以横屏缓存了 OBS Virtual Camera，建议先启动本软件推流再在直播伴侣中重新添加摄像头源以锁死原生 1080×1920。
                </p>
              </div>
            </div>
          )}

          {section === "codec" && (
            <div className="space-y-4">
              <div className="rounded-lg border border-zinc-200/90 bg-zinc-50/85 dark:border-zinc-800 dark:bg-zinc-900/50 p-3 space-y-3">
                <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">物理摄像头 / 采集卡输入解码</div>
                <div className="grid grid-cols-2 gap-3">
                  <StudioSelect
                    label="首选采集分辨率"
                    value={
                      captureConfig.preferredWidth > 0 && captureConfig.preferredHeight > 0
                        ? `${captureConfig.preferredWidth}x${captureConfig.preferredHeight}`
                        : "0x0"
                    }
                    options={[
                      { value: "0x0", label: "自适应超采样高清 (推荐 · 优先 4K/1080p 原生竖屏)" },
                      { value: "2160x3840", label: "2160×3840 (9:16 4K 竖屏超采样)" },
                      { value: "1080x1920", label: "1080×1920 (9:16 竖屏高清)" },
                      { value: "3840x2160", label: "3840×2160 (16:9 4K 采集卡)" },
                      { value: "1920x1080", label: "1920×1080 (16:9 横屏高清)" },
                      { value: "1280x720", label: "1280×720 (720p 低负载)" },
                    ]}
                    onChange={(v) => {
                      const [w, h] = v.split("x").map(Number);
                      setCaptureConfig({ preferredWidth: w || 0, preferredHeight: h || 0 });
                    }}
                  />
                  <StudioSelect
                    label="首选采集帧率 (FPS)"
                    value={captureConfig.preferredFps || 0}
                    options={[
                      { value: 0, label: "自适应跟随输出帧率 (推荐)" },
                      { value: 60, label: "60 FPS (高帧丝滑)" },
                      { value: 30, label: "30 FPS (标准稳定)" },
                      { value: 25, label: "25 FPS (PAL)" },
                    ]}
                    onChange={(preferredFps) => setCaptureConfig({ preferredFps })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <StudioSelect
                    label="采集封装解码格式"
                    value={captureConfig.inputFormat}
                    options={[
                      { value: "mjpeg", label: "MJPEG (推荐 USB 采集卡高帧率)" },
                      { value: "nv12", label: "NV12 原生" },
                      { value: "yuy2", label: "YUY2 无压缩 4:2:2" },
                      { value: "h264", label: "H.264 硬件流" },
                      { value: "auto", label: "自动协商 (Auto)" },
                    ]}
                    onChange={(inputFormat) => setCaptureConfig({ inputFormat })}
                  />
                  <StudioSelect
                    label="硬件解码加速器 (HWAccel)"
                    value={captureConfig.hardwareDecode}
                    options={[
                      { value: "d3d11va", label: "Direct3D 11 (D3D11VA · Windows 首选)" },
                      { value: "nvdec", label: "NVIDIA NVDEC / CUDA" },
                      { value: "qsv", label: "Intel QuickSync" },
                      { value: "software", label: "CPU 软解回退" },
                    ]}
                    onChange={(hardwareDecode) => setCaptureConfig({ hardwareDecode })}
                  />
                </div>
                <p className="text-[10.5px] text-zinc-500 leading-relaxed">
                  提示：抖音 9:16 竖屏直播建议保持「自适应超采样高清」（支持 4K 的摄像头如 Insta360 将自动以 2176×3840 超采样采集，为鱼眼中心放大提供 4 倍像素储备，彻底消除放大发糊）。
                </p>
              </div>

              <div className="rounded-lg border border-zinc-200/90 bg-zinc-50/85 dark:border-zinc-800 dark:bg-zinc-900/50 p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">本地录制编码器 (FFmpeg 管道)</span>
                  <StatusPill tone={capabilities?.ffmpegAvailable ? "live" : "warn"}>
                    {capabilities?.ffmpegAvailable ? "FFmpeg 已就绪" : "未检测到 FFmpeg"}
                  </StatusPill>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <StudioSelect
                    label="视频编码器"
                    value={encoderConfig.encoder}
                    options={(
                      capabilities?.availableEncoders || [
                        "h264_nvenc",
                        "hevc_nvenc",
                        "h264_qsv",
                        "h264_amf",
                        "libx264",
                      ]
                    ).map((enc) => ({ value: enc, label: enc }))}
                    onChange={(encoder) => setEncoderConfig({ encoder })}
                  />
                  <StudioSelect
                    label="码率控制模式"
                    value={encoderConfig.rateControl}
                    options={[
                      { value: "cbr", label: "CBR 恒定码率 (直播录制标准)" },
                      { value: "vbr", label: "VBR 动态码率" },
                      { value: "cqp", label: "CQP 恒定质量" },
                    ]}
                    onChange={(rateControl) => setEncoderConfig({ rateControl })}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="block space-y-1">
                    <Label>目标码率 (Kbps)</Label>
                    <NumberInput
                      aria-label="目标码率"
                      min={1000}
                      max={80000}
                      step={500}
                      decimals={0}
                      unit="Kbps"
                      value={encoderConfig.bitrateKbps}
                      onChange={(bitrateKbps) =>
                        setEncoderConfig({ bitrateKbps: Math.round(bitrateKbps) || 8000 })
                      }
                      className="w-full"
                    />
                  </div>
                  <StudioSelect
                    label="封装容器"
                    value={encoderConfig.container}
                    options={[
                      { value: "mp4", label: "MP4 (+faststart)" },
                      { value: "mkv", label: "MKV (防断电损坏)" },
                    ]}
                    onChange={(container) => setEncoderConfig({ container })}
                  />
                </div>
              </div>
            </div>
          )}

          {section === "vcam" && (
            <div className="space-y-3.5">
              <div className="flex items-end justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <StudioSelect
                    label="当前使用的虚拟摄像头共享内存后端"
                    value={virtualCamBackend}
                    options={[
                      {
                        value: "fisheye-vcam" as VirtualCamBackend,
                        label: "Fisheye Lens Camera (应用专属虚拟摄像头 · 独立零冲突 · 推荐首选)",
                      },
                      {
                        value: "obs-sharedmem" as VirtualCamBackend,
                        label: "OBS Virtual Camera (兼容备用 · 与 OBS 共享通道)",
                      },
                      {
                        value: "unity-capture" as VirtualCamBackend,
                        label: "Unity Video Capture (兼容备用 · RGBA 多开)",
                      },
                    ]}
                    onChange={(b) => setVirtualCamBackend(b)}
                  />
                </div>
                <ActionButton
                  size="sm"
                  tone="neutral"
                  onClick={() => void handleRefreshDrivers()}
                  title="立即重新检测虚拟摄像头驱动注册状态、外部占用与系统视频源"
                  className="shrink-0"
                >
                  <RefreshCw
                    className={cn(
                      "w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400",
                      probingDrivers && "animate-spin text-zinc-900 dark:text-zinc-100"
                    )}
                  />
                  <span>刷新探测</span>
                </ActionButton>
              </div>

              {virtualCamBackend !== "fisheye-vcam" && (
                <div className="rounded-lg border border-zinc-300/90 bg-zinc-100/80 dark:border-zinc-700/80 dark:bg-zinc-900/90 px-3 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      当前为兼容备用后端 · 建议优先推送 Fisheye Lens Camera
                    </div>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      开启虚拟摄像头推流时将优先引导使用应用专属「Fisheye Lens Camera」以避免与 OBS 冲突。
                    </p>
                  </div>
                  <ActionButton
                    data-testid="btn-switch-primary-vcam"
                    size="xs"
                    tone="primary"
                    onClick={() => setVirtualCamBackend("fisheye-vcam")}
                    className="shrink-0"
                  >
                    <Star className="w-3 h-3 shrink-0" />
                    <span>切回首要目标</span>
                  </ActionButton>
                </div>
              )}

              <div className="space-y-2.5">
                {(capabilities?.virtualCamDrivers || []).map((drv) => {
                  const isSelected = virtualCamBackend === drv.backend;
                  const isPrimary = Boolean(drv.recommended || drv.backend === "fisheye-vcam");
                  const scope =
                    drv.registrationScope ||
                    (drv.systemRegistered ? "system" : drv.registered ? "user" : "none");
                  const isRegistering = registeringBackend === drv.backend;
                  const showRegisterBtn =
                    Boolean(drv.dllPath) && (!drv.systemRegistered || drv.backend === "fisheye-vcam");
                  const showSelectBtn =
                    !isSelected && (drv.registered || drv.backend === "fisheye-vcam");

                  const scopeLabel =
                    scope === "system"
                      ? "权限范围：HKLM 系统级（管理员模式直播伴侣可见）"
                      : scope === "user"
                        ? "权限范围：HKCU 当前用户（管理员应用不可见）"
                        : "权限范围：尚未写入 Windows DirectShow 注册表";

                  const registerBtnLabel = !drv.registered
                    ? "申请管理员注册"
                    : !drv.systemRegistered
                      ? "申请系统级权限"
                      : "修复系统级注册";

                  return (
                    <div
                      key={drv.backend}
                      data-testid={`driver-card-${drv.backend}`}
                      className={cn(
                        "rounded-lg border p-3.5 space-y-2.5 transition-colors",
                        isSelected
                          ? "border-zinc-400/90 bg-white shadow-sm dark:border-zinc-600/90 dark:bg-zinc-900/95"
                          : "border-zinc-200/90 bg-zinc-50/85 dark:border-zinc-800 dark:bg-zinc-900/55"
                      )}
                    >
                      {/* 第 1 层：驱动名称、首要标识与准确作用域徽章 */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {drv.displayName}
                          </span>
                          {isPrimary && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-zinc-900 text-zinc-50 dark:bg-zinc-100 dark:text-zinc-950 shrink-0 whitespace-nowrap">
                              首要推荐
                            </span>
                          )}
                          {isSelected && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border border-zinc-300 bg-zinc-100 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 shrink-0 whitespace-nowrap">
                              当前推流目标
                            </span>
                          )}
                        </div>
                        <StatusPill
                          tone={
                            drv.occupiedExternally
                              ? "warn"
                              : scope === "system"
                                ? "live"
                                : "warn"
                          }
                          className="shrink-0 whitespace-nowrap"
                        >
                          {drv.occupiedExternally ? (
                            <>
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>被外部进程占用</span>
                            </>
                          ) : scope === "system" ? (
                            <>
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>系统级已授权 · 就绪</span>
                            </>
                          ) : scope === "user" ? (
                            <>
                              <ShieldAlert className="w-3 h-3 shrink-0" />
                              <span>仅用户级 · 建议提权</span>
                            </>
                          ) : (
                            <>
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>未注册</span>
                            </>
                          )}
                        </StatusPill>
                      </div>

                      {/* 第 2 层：功能与状态说明 */}
                      <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                        {drv.notes}
                      </p>

                      {/* 第 3 层：独立整行 DLL 路径栏，彻底避免与右侧操作按钮相互挤压 */}
                      {drv.dllPath && (
                        <div
                          title={drv.dllPath}
                          className="rounded-md border border-zinc-200/80 bg-zinc-100/75 dark:border-zinc-800/90 dark:bg-zinc-950/75 px-2.5 py-1.5 font-mono text-[10.5px] text-zinc-500 dark:text-zinc-400 truncate"
                        >
                          {drv.dllPath}
                        </div>
                      )}

                      {/* 第 4 层：权限范围与单行不折行操作按钮栏 */}
                      {(drv.dllPath || showSelectBtn) && (
                        <div className="flex items-center justify-between gap-3 pt-2 border-t border-zinc-200/70 dark:border-zinc-800/70">
                          <span className="text-[10.5px] text-zinc-500 dark:text-zinc-400 truncate min-w-0">
                            {scopeLabel}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {showSelectBtn && (
                              <ActionButton
                                size="xs"
                                tone="ghost"
                                onClick={() => setVirtualCamBackend(drv.backend)}
                                className="shrink-0"
                              >
                                <span>{isPrimary ? "设为首要目标" : "切换此后端"}</span>
                              </ActionButton>
                            )}
                            {showRegisterBtn && (
                              <ActionButton
                                data-testid={`btn-register-driver-${drv.backend}`}
                                size="xs"
                                tone={drv.systemRegistered ? "neutral" : "primary"}
                                disabled={registeringBackend !== null}
                                onClick={() => void handleRegisterDriver(drv.backend, drv.dllPath)}
                                title={
                                  drv.systemRegistered
                                    ? "重新通过管理员权限写入 HKLM 系统级注册表以修复驱动关联"
                                    : "通过 Windows 管理员 UAC 授权写入 HKLM 系统级注册表，使管理员模式直播伴侣稳定识别"
                                }
                                className="shrink-0"
                              >
                                {isRegistering ? (
                                  <>
                                    <Loader2 className="w-3 h-3 shrink-0 animate-spin" />
                                    <span>等待 UAC 授权...</span>
                                  </>
                                ) : (
                                  <>
                                    <ShieldCheck className="w-3 h-3 shrink-0" />
                                    <span>{registerBtnLabel}</span>
                                  </>
                                )}
                              </ActionButton>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {(capabilities?.directShowDevices || []).length > 0 && (
                <div className="rounded-lg border border-zinc-200/90 bg-zinc-50/85 dark:border-zinc-800 dark:bg-zinc-900/50 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                      系统已探测视频设备（实时自动刷新）
                    </span>
                    <span className="text-[11px] text-zinc-500 tabular-nums">
                      共 {capabilities?.directShowDevices.length || 0} 项
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {(capabilities?.directShowDevices || []).map((dev) => {
                      const kindLabel =
                        dev.deviceKind === "physical"
                          ? "物理硬件"
                          : dev.deviceKind === "companion-virtual"
                            ? "伴生虚拟"
                            : dev.deviceKind === "self-output"
                              ? "本机输出"
                              : dev.deviceKind === "privacy-placeholder"
                                ? "隐私占位"
                                : "第三方虚拟";
                      return (
                        <div
                          key={`${dev.name}-${dev.clsid || dev.alternativeName}`}
                          className="flex items-center justify-between gap-2 text-[11px] py-1 border-t first:border-t-0 border-zinc-200/70 dark:border-zinc-800/70"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
                              {dev.name}
                            </div>
                            {(dev.driverPath || dev.alternativeName) && (
                              <div className="text-[10px] text-zinc-500 font-mono truncate">
                                {dev.driverPath || dev.alternativeName}
                              </div>
                            )}
                          </div>
                          <StatusPill
                            tone={dev.deviceKind === "physical" ? "live" : dev.deviceKind === "self-output" ? "warn" : "idle"}
                            className="shrink-0"
                          >
                            {kindLabel}
                          </StatusPill>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="rounded-lg border border-zinc-200/90 bg-zinc-50/90 dark:border-zinc-800 dark:bg-zinc-900/75 p-3 text-xs text-zinc-600 dark:text-zinc-300 space-y-1">
                <div className="font-semibold text-zinc-900 dark:text-zinc-100">抖音直播伴侣 / OBS / 会议软件接入步骤：</div>
                <div>1. 本软件优先推送至内置专属虚拟摄像头「Fisheye Lens Camera」（与 OBS 互不冲突、支持横竖屏热切换与透明通道）。</div>
                <div>2. 点击底部「启动虚拟摄像头」时，若尚未获得系统级权限，软件将自动弹出权限申请引导完成 Windows 管理员 (HKLM) 注册并接续推流。</div>
                <div>3. 授权推流后，在抖音直播伴侣 → 添加素材 → 摄像头 → 选择「Fisheye Lens Camera」即可实时高清出画（如直播伴侣此前已打开，重启一次即可刷新列表）。</div>
              </div>
            </div>
          )}

          {section === "appearance" && (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      工作台界面外观主题
                    </div>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      支持暗色 / 亮色 / 跟随系统三模式即时切换，并同步持久化至本地与桌面窗口底色
                    </p>
                  </div>
                  <StatusPill tone="idle" className="shrink-0 whitespace-nowrap">
                    当前生效：{resolvedTheme === "dark" ? "暗色模式" : "亮色模式"}
                  </StatusPill>
                </div>

                <div className="grid grid-cols-3 gap-2.5 pt-1">
                  {(
                    [
                      {
                        mode: "dark" as ThemeMode,
                        title: "暗色导播台",
                        desc: "低眩光深灰黑界面，适合暗房与长时间直播",
                        icon: Moon,
                      },
                      {
                        mode: "light" as ThemeMode,
                        title: "亮色工作台",
                        desc: "高对比纸白与精密灰阶，日间调参更通透",
                        icon: Sun,
                      },
                      {
                        mode: "system" as ThemeMode,
                        title: "跟随系统",
                        desc: "实时跟随 Windows 深浅色外观自动切换",
                        icon: Monitor,
                      },
                    ] as const
                  ).map((item) => {
                    const active = themeMode === item.mode;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.mode}
                        type="button"
                        data-testid={`btn-theme-mode-${item.mode}`}
                        onClick={() => setThemeMode(item.mode)}
                        className={cn(
                          "group flex flex-col justify-start text-left rounded-xl border p-2.5 transition-all space-y-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400",
                          active
                            ? "border-zinc-900 bg-zinc-100/80 ring-1 ring-zinc-900/15 dark:border-zinc-300 dark:bg-zinc-900 dark:ring-zinc-300/20"
                            : "border-zinc-200/90 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700"
                        )}
                      >
                        {/* 迷你导播台双色缩略预览 */}
                        <div className="h-16 w-full rounded-lg overflow-hidden border border-zinc-200/90 dark:border-zinc-800 relative">
                          {item.mode === "dark" && (
                            <div className="h-full w-full bg-zinc-950 p-1.5 flex flex-col gap-1">
                              <div className="h-2.5 rounded-sm bg-zinc-900 border border-zinc-800 flex items-center px-1 gap-1">
                                <span className="h-1 w-1 rounded-full bg-zinc-500" />
                                <span className="h-1 w-6 rounded-full bg-zinc-700" />
                              </div>
                              <div className="flex-1 flex gap-1">
                                <div className="w-6 rounded-sm bg-zinc-900 border border-zinc-800" />
                                <div className="flex-1 rounded-sm bg-black border border-zinc-800 flex items-center justify-center">
                                  <span className="h-5 w-5 rounded-full border border-zinc-500/70 bg-zinc-900" />
                                </div>
                                <div className="w-7 rounded-sm bg-zinc-900 border border-zinc-800" />
                              </div>
                            </div>
                          )}

                          {item.mode === "light" && (
                            <div className="h-full w-full bg-zinc-100 p-1.5 flex flex-col gap-1">
                              <div className="h-2.5 rounded-sm bg-white border border-zinc-200 flex items-center px-1 gap-1">
                                <span className="h-1 w-1 rounded-full bg-zinc-800" />
                                <span className="h-1 w-6 rounded-full bg-zinc-300" />
                              </div>
                              <div className="flex-1 flex gap-1">
                                <div className="w-6 rounded-sm bg-white border border-zinc-200" />
                                <div className="flex-1 rounded-sm bg-zinc-200/80 border border-zinc-300/80 flex items-center justify-center">
                                  <span className="h-5 w-5 rounded-full border border-zinc-700/70 bg-zinc-900" />
                                </div>
                                <div className="w-7 rounded-sm bg-white border border-zinc-200" />
                              </div>
                            </div>
                          )}

                          {item.mode === "system" && (
                            <div className="h-full w-full grid grid-cols-2">
                              <div className="bg-zinc-950 p-1.5 flex flex-col gap-1 border-r border-zinc-700/50">
                                <div className="h-2 rounded-sm bg-zinc-900 border border-zinc-800" />
                                <div className="flex-1 rounded-sm bg-black border border-zinc-800 flex items-center justify-end pr-0.5">
                                  <span className="h-4 w-2 rounded-l-full border-y border-l border-zinc-500/70 bg-zinc-900" />
                                </div>
                              </div>
                              <div className="bg-zinc-100 p-1.5 flex flex-col gap-1">
                                <div className="h-2 rounded-sm bg-white border border-zinc-200" />
                                <div className="flex-1 rounded-sm bg-zinc-200/80 border border-zinc-300/80 flex items-center justify-start pl-0.5">
                                  <span className="h-4 w-2 rounded-r-full border-y border-r border-zinc-700/70 bg-zinc-900" />
                                </div>
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              <Icon className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-400" />
                              <span>{item.title}</span>
                            </span>
                            {active && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100 shrink-0" />
                            )}
                          </div>
                          <p className="text-[10.5px] leading-snug text-zinc-500">{item.desc}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 品牌视觉与 SVG 光学徽标双主题预览 */}
              <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/85 dark:border-zinc-800 dark:bg-zinc-900/50 p-3.5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="p-1.5 rounded-lg bg-zinc-950 border border-zinc-800">
                      <BrandLogo size={32} variant="dark" />
                    </div>
                    <div className="p-1.5 rounded-lg bg-white border border-zinc-200/90 shadow-sm">
                      <BrandLogo size={32} variant="light" />
                    </div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      Fisheye Lens Studio · 定制光学 SVG 徽标
                    </div>
                    <p className="text-[11px] text-zinc-500 mt-0.5 leading-relaxed">
                      采用矢量卡口外环与指数径向鱼眼穹顶设计，高分屏与暗/亮双主题下均保持锐利细节。
                    </p>
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[10.5px] text-zinc-500 bg-white dark:bg-zinc-950 border border-zinc-200/90 dark:border-zinc-800 px-2 py-1 rounded-md">
                  快捷键 [T]
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 pt-4 mt-4 border-t border-zinc-200/90 dark:border-zinc-800/80">
        <span className="min-w-0 text-[11px] text-zinc-500 dark:text-zinc-400">
          所有参数与音视频配置均已接入本地 SQLite 自动持久化，退出时默认保存。
        </span>
        <ActionButton tone="primary" className="shrink-0" onClick={() => setOpen(false)}>
          完成配置
        </ActionButton>
      </div>
    </ModalDialog>
  );
}
