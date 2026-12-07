import { useEffect } from "react";
import { Cast, CircleDot, Radio } from "lucide-react";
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
  const videoConfig = useStudioStore((s) => s.videoConfig);
  const fpsHistory = useStudioStore((s) => s.fpsHistory);
  const statusBanner = useStudioStore((s) => s.statusBanner);
  const toggleVirtualCam = useStudioStore((s) => s.toggleVirtualCam);
  const toggleRecording = useStudioStore((s) => s.toggleRecording);
  const pollTelemetry = useStudioStore((s) => s.pollTelemetry);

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
          onClick={() => void toggleVirtualCam()}
          title="启动或停止虚拟摄像头共享内存推流 (快捷键 V)"
        >
          {telemetry.virtualCamActive ? (
            <>
              <Radio className="w-4 h-4 animate-pulse" />
              <span>虚拟摄像头推流中 · 点击停止</span>
            </>
          ) : (
            <>
              <Cast className="w-4 h-4" />
              <span>启动虚拟摄像头 (直出直播伴侣)</span>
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
      <div className="min-w-0 flex-1 text-center truncate text-xs text-zinc-500 dark:text-zinc-400">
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
        />
        <StatusPill tone={telemetry.virtualCamActive ? "live" : "idle"}>
          {telemetry.virtualCamActive ? `LIVE · ${telemetry.virtualCamDevice}` : "VCAM OFF"}
        </StatusPill>
        <StatusPill tone="idle">
          FPS:{" "}
          {telemetry.virtualCamActive || telemetry.recordingActive
            ? telemetry.actualFps.toFixed(1)
            : videoConfig.fps.toFixed(1)}{" "}
          / {videoConfig.fps}
        </StatusPill>
        <StatusPill tone="idle">延迟: {telemetry.lastFrameLatencyMs.toFixed(2)} ms</StatusPill>
        <StatusPill tone={telemetry.framesDropped > 0 ? "warn" : "idle"}>
          已推帧: {telemetry.framesSent}
        </StatusPill>
      </div>
    </footer>
  );
}
