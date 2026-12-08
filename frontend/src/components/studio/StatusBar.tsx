import { useEffect } from "react";
import { Cast, CircleDot, Radio, ShieldCheck } from "lucide-react";
import { TelemetrySparkline } from "@/components/fx";
import { ActionButton, StatusPill } from "@/components/ui/studio-primitives";
import { useStudioStore } from "@/store/useStudioStore";

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function StatusBar() {
  const telemetry = useStudioStore((s) => s.telemetry);
  const vcamTransitioning = useStudioStore((s) => s.vcamTransitioning);
  const vcamAuthorizing = useStudioStore((s) => s.vcamAuthorizing);
  const virtualCamBackend = useStudioStore((s) => s.virtualCamBackend);
  const capabilities = useStudioStore((s) => s.capabilities);
  const videoConfig = useStudioStore((s) => s.videoConfig);
  const fpsHistory = useStudioStore((s) => s.fpsHistory);
  const statusBanner = useStudioStore((s) => s.statusBanner);
  const toggleVirtualCam = useStudioStore((s) => s.toggleVirtualCam);
  const toggleRecording = useStudioStore((s) => s.toggleRecording);
  const pollTelemetry = useStudioStore((s) => s.pollTelemetry);

  const fisheyeDriver = capabilities?.virtualCamDrivers.find((d) => d.backend === "fisheye-vcam");
  const needsSystemPermission = Boolean(fisheyeDriver && !fisheyeDriver.systemRegistered);
  const vcamBusy = vcamTransitioning || vcamAuthorizing;

  useEffect(() => {
    const id = window.setInterval(() => {
      void pollTelemetry();
    }, 1000);
    return () => window.clearInterval(id);
  }, [pollTelemetry]);

  return (
    <footer className="h-12 shrink-0 border-t border-zinc-200/90 bg-white dark:border-zinc-800/90 dark:bg-zinc-950 px-4 flex items-center justify-between gap-4">
      {/* 左侧：核心播控与录制操作 */}
      <div className="flex items-center gap-2.5 shrink-0">
        <ActionButton
          data-testid="btn-toggle-vcam"
          size="md"
          tone={telemetry.virtualCamActive ? "live" : "primary"}
          disabled={vcamBusy}
          onClick={() => void toggleVirtualCam()}
          title={
            telemetry.virtualCamActive
              ? "点击停止当前虚拟摄像头推流 (快捷键 V)"
              : needsSystemPermission
                ? "开启推流前将申请 Windows 管理员系统级权限，确保优先推送至 Fisheye Lens Camera (快捷键 V)"
                : virtualCamBackend === "fisheye-vcam"
                  ? "优先向 Fisheye Lens Camera 开启高清虚拟摄像头推流 (快捷键 V)"
                  : "开启虚拟摄像头推流（启动前优先校验 Fisheye Lens Camera 首选通道 · 快捷键 V）"
          }
        >
          {vcamAuthorizing ? (
            <>
              <ShieldCheck className="w-4 h-4 shrink-0 animate-pulse" />
              <span>等待管理员权限授权...</span>
            </>
          ) : vcamTransitioning ? (
            <>
              <Radio className="w-4 h-4 shrink-0 animate-pulse" />
              <span>{telemetry.virtualCamActive ? "停止推流中..." : "校验通道并推流..."}</span>
            </>
          ) : telemetry.virtualCamActive ? (
            <>
              <Radio className="w-4 h-4 shrink-0 animate-pulse" />
              <span>虚拟摄像头推流中 · 点击停止</span>
            </>
          ) : needsSystemPermission ? (
            <>
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>授权并启动虚拟摄像头</span>
            </>
          ) : (
            <>
              <Cast className="w-4 h-4 shrink-0" />
              <span>启动虚拟摄像头 (Fisheye 首选)</span>
            </>
          )}
        </ActionButton>

        <ActionButton
          data-testid="btn-toggle-record"
          size="md"
          tone={telemetry.recordingActive ? "danger" : "neutral"}
          onClick={() => void toggleRecording()}
        >
          <CircleDot
            className={`w-4 h-4 ${
              telemetry.recordingActive
                ? "animate-pulse text-red-500 dark:text-red-300"
                : "text-zinc-500 dark:text-zinc-400"
            }`}
          />
          <span className={telemetry.recordingActive ? "tabular-nums" : undefined}>
            {telemetry.recordingActive
              ? `停止录制 (${formatDuration(telemetry.recordingSeconds)})`
              : "开始本地录制"}
          </span>
        </ActionButton>
      </div>

      {/* 中间：实时状态与操作提示 */}
      <div
        title={
          telemetry.lastError ||
          statusBanner ||
          "就绪 · 快捷键 [G] 导演框 · [C] A/B对比 · [V] 虚拟摄像头 · [T] 切换主题"
        }
        className="min-w-0 flex-1 text-center truncate text-xs text-zinc-500 dark:text-zinc-400"
      >
        {telemetry.lastError ? (
          <span className="text-red-600 dark:text-red-300">{telemetry.lastError}</span>
        ) : (
          statusBanner || "就绪 · 快捷键 [G] 导演框 · [C] A/B对比 · [V] 虚拟摄像头 · [T] 切换主题"
        )}
      </div>

      {/* 右侧：导播台实时性能指标与帧率曲线 */}
      <div className="flex items-center gap-2 shrink-0 tabular-nums">
        <TelemetrySparkline
          values={fpsHistory}
          maxValue={videoConfig.fps || 60}
          tone="mono"
          label="FPS 曲线"
          className="hidden xl:inline-flex"
        />
        <StatusPill
          tone={
            telemetry.virtualCamActive
              ? "live"
              : needsSystemPermission
                ? "warn"
                : "idle"
          }
          className="max-w-[180px]"
        >
          <span
            className="truncate"
            title={
              telemetry.virtualCamActive
                ? `LIVE · ${telemetry.virtualCamDevice}`
                : needsSystemPermission
                  ? "Fisheye Lens Camera 尚未完成 HKLM 系统级授权"
                  : "VCAM OFF · 首选 Fisheye Lens Camera"
            }
          >
            {telemetry.virtualCamActive
              ? `LIVE · ${telemetry.virtualCamDevice}`
              : needsSystemPermission
                ? "待系统授权"
                : "VCAM OFF"}
          </span>
        </StatusPill>
        <StatusPill tone="idle">
          FPS:{" "}
          {telemetry.virtualCamActive || telemetry.recordingActive
            ? telemetry.actualFps.toFixed(1)
            : videoConfig.fps.toFixed(1)}{" "}
          / {videoConfig.fps}
        </StatusPill>
        <StatusPill tone="idle" className="hidden xl:inline-flex">
          延迟: {telemetry.lastFrameLatencyMs.toFixed(2)} ms
        </StatusPill>
        <StatusPill tone={telemetry.framesDropped > 0 ? "warn" : "idle"}>
          已推帧: {telemetry.framesSent}
        </StatusPill>
      </div>
    </footer>
  );
}
