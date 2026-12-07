import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  Camera,
  Columns2,
  Crosshair,
  Grid,
  ImagePlus,
  Pause,
  Play,
  RefreshCw,
  RotateCwSquare,
  Sparkles,
  VideoOff,
} from "lucide-react";
import { BorderBeam, ShutterFlash, StageDirectorHud } from "@/components/fx";
import { SNAPSHOT_TRIGGER_EVENT } from "@/components/studio/HeaderBar";
import { RimStyleGlyph } from "@/components/studio/RimStyleGlyph";
import {
  ActionButton,
  FileTriggerButton,
  Separator,
  SplitCompareSlider,
  StatusPill,
  StudioSelect,
} from "@/components/ui/studio-primitives";
import { FisheyeStudioRenderer } from "@/engine/fisheyeRenderer";
import { createCalibrationTestCard } from "@/engine/testCard";
import { cn } from "@/lib/utils";
import { backendApi } from "@/lib/wailsBridge";
import { useStudioStore } from "@/store/useStudioStore";
import { RIM_STYLE_CATALOG, RIM_STYLE_META_MAP } from "@/types/studio";

interface BrowserCameraOption {
  deviceId: string;
  label: string;
}

const ROTATION_STEPS: Array<0 | 90 | 180 | 270> = [0, 90, 180, 270];

function isVirtualCameraDevice(label: string): boolean {
  if (!label) return false;
  // 屏蔽本软件自身的虚拟输出回环与系统隐私占位设备，
  // 同时放行如 "Insta360 Virtual Camera" 或 "NVIDIA Broadcast" 等硬件伴生源。
  return /obs\s*virtual\s*camera|unity\s*video\s*capture|unitycapture|webcastmate|manycam|xsplit|snap\s*camera|amd\s*privacy\s*view/i.test(
    label
  );
}

function cameraPriorityScore(label: string): number {
  if (isVirtualCameraDevice(label)) return 3;
  if (/insta360\s*virtual|nvidia\s*broadcast|elgato\s*virtual|camo/i.test(label)) return 1;
  if (/virtual/i.test(label)) return 2;
  return 0;
}

function prioritizePhysicalCameras(devices: BrowserCameraOption[]): BrowserCameraOption[] {
  return [...devices].sort((a, b) => cameraPriorityScore(a.label) - cameraPriorityScore(b.label));
}

export function PreviewStage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<FisheyeStudioRenderer | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const testCardRef = useRef<HTMLCanvasElement | null>(null);
  const camReqIdRef = useRef(0);

  const [cameras, setCameras] = useState<BrowserCameraOption[]>([]);
  const [selectedCamId, setSelectedCamId] = useState<string>("");
  const [refreshingCameras, setRefreshingCameras] = useState(false);
  const userSelectedCamRef = useRef(false);
  const [dragActive, setDragActive] = useState(false);
  const [glError, setGlError] = useState<string>("");

  const params = useStudioStore((s) => s.params);
  const videoConfig = useStudioStore((s) => s.videoConfig);
  const captureConfig = useStudioStore((s) => s.captureConfig);
  const sourceKind = useStudioStore((s) => s.sourceKind);
  const sourceLabel = useStudioStore((s) => s.sourceLabel);
  const telemetry = useStudioStore((s) => s.telemetry);
  const hudVisible = useStudioStore((s) => s.hudVisible);
  const compareMode = useStudioStore((s) => s.compareMode);
  const compareSplit = useStudioStore((s) => s.compareSplit);
  const shutterCount = useStudioStore((s) => s.shutterCount);
  const lastSnapshotPath = useStudioStore((s) => s.lastSnapshotPath);
  const resolvedTheme = useStudioStore((s) => s.resolvedTheme);

  const setRotateDeg = useStudioStore((s) => s.setRotateDeg);
  const setParam = useStudioStore((s) => s.setParam);
  const setRimStyle = useStudioStore((s) => s.setRimStyle);
  const toggleHud = useStudioStore((s) => s.toggleHud);
  const toggleCompareMode = useStudioStore((s) => s.toggleCompareMode);
  const setSourceMeta = useStudioStore((s) => s.setSourceMeta);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);
  const setCompareSplit = useStudioStore((s) => s.setCompareSplit);
  const recordSnapshot = useStudioStore((s) => s.recordSnapshot);

  // 将最新渲染输入缓存在 ref 中，确保高帧率渲染循环不会因状态变更重建 WebGL 上下文
  const renderStateRef = useRef({
    params,
    videoConfig,
    shouldStream: false,
    compareSplitArg: 0,
  });
  renderStateRef.current = {
    params,
    videoConfig,
    shouldStream: telemetry.virtualCamActive || telemetry.recordingActive,
    compareSplitArg: compareMode ? compareSplit : 0,
  };

  const stopActiveCameraStream = useCallback(() => {
    camReqIdRef.current += 1;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoElRef.current) {
      videoElRef.current.pause();
      videoElRef.current.srcObject = null;
    }
  }, []);

  const refreshCameraDevices = useCallback(async (): Promise<BrowserCameraOption[]> => {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const rawInputs = list
        .filter((d) => d.kind === "videoinput")
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `物理摄像头设备 #${idx + 1}`,
        }));
      const ordered = prioritizePhysicalCameras(rawInputs);
      setCameras(ordered);
      if (ordered.length > 0) {
        setSelectedCamId((prev) => {
          const existing = ordered.find((d) => d.deviceId === prev);
          if (existing && !isVirtualCameraDevice(existing.label)) {
            return prev;
          }
          const preferredPhysical = ordered.find((d) => !isVirtualCameraDevice(d.label));
          if (preferredPhysical) {
            return preferredPhysical.deviceId;
          }
          return existing ? prev : ordered[0].deviceId;
        });
      }
      return ordered;
    } catch {
      return [];
    }
  }, []);

  const switchToTestCard = useCallback(() => {
    stopActiveCameraStream();
    if (!testCardRef.current) {
      testCardRef.current = createCalibrationTestCard();
    }
    rendererRef.current?.setSource(testCardRef.current, false);
    setSourceMeta("testcard", "校准网格 1080×1920", 1080, 1920);
  }, [setSourceMeta, stopActiveCameraStream]);

  const startCameraCapture = useCallback(
    async (targetDeviceId?: string) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatusBanner("当前环境不支持 WebRTC 摄像头采集");
        return;
      }

      stopActiveCameraStream();
      const reqId = ++camReqIdRef.current;

      const openStreamForDevice = async (exactDeviceId: string): Promise<MediaStream> => {
        try {
          return await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              ...(exactDeviceId ? { deviceId: { exact: exactDeviceId } } : {}),
              width: { ideal: captureConfig.preferredWidth },
              height: { ideal: captureConfig.preferredHeight },
              frameRate: { ideal: captureConfig.preferredFps },
            },
          });
        } catch {
          // 若驱动拒绝指定分辨率/帧率约束，则平滑回退到默认协商参数
          return navigator.mediaDevices.getUserMedia({
            audio: false,
            video: exactDeviceId ? { deviceId: { exact: exactDeviceId } } : true,
          });
        }
      };

      try {
        const preList = await refreshCameraDevices();
        if (reqId !== camReqIdRef.current) return;

        // 构建有序容错候选列表：当原始 USB 摄像头（如 Insta360 Link 2 Pro）被配套软件独占时，
        // 自动切换至可用的伴生摄像头（如 Insta360 Virtual Camera）。
        const candidateIds: string[] = [];
        if (targetDeviceId) {
          candidateIds.push(targetDeviceId);
        }
        for (const d of preList) {
          if (
            d.deviceId &&
            !isVirtualCameraDevice(d.label) &&
            !candidateIds.includes(d.deviceId)
          ) {
            candidateIds.push(d.deviceId);
          }
        }
        if (candidateIds.length === 0) {
          candidateIds.push("");
        }

        let stream: MediaStream | null = null;
        let lastOpenErr: unknown = null;
        for (const candId of candidateIds) {
          try {
            stream = await openStreamForDevice(candId);
            break;
          } catch (openErr) {
            lastOpenErr = openErr;
            // 即使由用户手动下拉选中，遇到 NotReadableError 设备占用异常时仍尝试回退
            const msg =
              openErr instanceof Error
                ? `${openErr.name} ${openErr.message}`
                : String(openErr);
            if (
              targetDeviceId &&
              userSelectedCamRef.current &&
              !/NotReadableError|Could not start/i.test(msg)
            ) {
              throw openErr;
            }
          }
        }
        if (!stream) {
          throw lastOpenErr || new Error("未找到可用的物理摄像头信号源");
        }

        if (reqId !== camReqIdRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }

        // 拿到 getUserMedia 授权后立即刷新一次设备名称，补齐完整设备标签
        const postList = await refreshCameraDevices();
        if (reqId !== camReqIdRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }

        // 防止意外采入 OBS Virtual Camera / Unity Video Capture 造成画面自回环
        const initialTrack = stream.getVideoTracks()[0];
        const initialLabel = initialTrack?.label || "";
        if (!targetDeviceId && isVirtualCameraDevice(initialLabel)) {
          for (const d of postList) {
            if (d.deviceId && !isVirtualCameraDevice(d.label)) {
              try {
                const betterStream = await openStreamForDevice(d.deviceId);
                for (const t of stream.getTracks()) t.stop();
                stream = betterStream;
                break;
              } catch {
                // 继续尝试下一个非回环摄像头
              }
            }
          }
        }

        streamRef.current = stream;
        const activeTrack = stream.getVideoTracks()[0];
        const activeDeviceId = activeTrack?.getSettings?.().deviceId;
        if (activeDeviceId) {
          setSelectedCamId(activeDeviceId);
        }

        const vid = document.createElement("video");
        vid.srcObject = stream;
        vid.muted = true;
        vid.playsInline = true;
        videoElRef.current = vid;

        await new Promise<void>((resolve) => {
          if (vid.readyState >= 1) {
            resolve();
            return;
          }
          vid.onloadedmetadata = () => resolve();
        });
        await vid.play();

        if (reqId !== camReqIdRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }

        const trackLabel = activeTrack?.label || "USB 物理摄像头";
        rendererRef.current?.setSource(vid, true);
        setSourceMeta(
          "camera",
          `${trackLabel} (${vid.videoWidth}×${vid.videoHeight})`,
          vid.videoWidth,
          vid.videoHeight
        );
        setStatusBanner(`已接入摄像头：${trackLabel}`);
      } catch (err) {
        if (reqId !== camReqIdRef.current) return;
        setStatusBanner(`打开摄像头失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [
      captureConfig.preferredFps,
      captureConfig.preferredHeight,
      captureConfig.preferredWidth,
      refreshCameraDevices,
      setSourceMeta,
      setStatusBanner,
      stopActiveCameraStream,
    ]
  );

  const startCameraCaptureRef = useRef(startCameraCapture);
  startCameraCaptureRef.current = startCameraCapture;

  const loadLocalFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      stopActiveCameraStream();
      const url = URL.createObjectURL(file);

      if (file.type.startsWith("video/")) {
        const vid = document.createElement("video");
        vid.src = url;
        vid.loop = true;
        vid.muted = true;
        vid.playsInline = true;
        videoElRef.current = vid;
        vid.onloadedmetadata = () => {
          void vid.play();
          rendererRef.current?.setSource(vid, true);
          setSourceMeta(
            "video",
            `视频 ${file.name} (${vid.videoWidth}×${vid.videoHeight})`,
            vid.videoWidth,
            vid.videoHeight
          );
        };
        return;
      }

      if (file.type.startsWith("image/")) {
        const img = new Image();
        img.onload = () => {
          rendererRef.current?.setSource(img, false);
          setSourceMeta(
            "image",
            `图片 ${file.name} (${img.width}×${img.height})`,
            img.width,
            img.height
          );
        };
        img.src = url;
      }
    },
    [setSourceMeta, stopActiveCameraStream]
  );

  const handleTakeSnapshot = useCallback(async () => {
    const renderer = rendererRef.current;
    if (!renderer) {
      setStatusBanner("WebGL2 渲染器尚未就绪，无法抓拍快照");
      return;
    }
    try {
      const st = renderStateRef.current;
      renderer.renderFrame(st.params, st.videoConfig, false, st.compareSplitArg);
      const dataUrl = renderer.captureSnapshotDataUrl();
      if (!dataUrl) {
        setStatusBanner("快照抓拍失败：无法读取当前帧数据");
        return;
      }
      const savedPath = await backendApi.saveSnapshotPng(dataUrl);
      recordSnapshot(savedPath);
    } catch (err) {
      setStatusBanner(`保存快照失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, [recordSnapshot, setStatusBanner]);

  useEffect(() => {
    const onSnapshotTrigger = () => {
      void handleTakeSnapshot();
    };
    window.addEventListener(SNAPSHOT_TRIGGER_EVENT, onSnapshotTrigger);
    return () => window.removeEventListener(SNAPSHOT_TRIGGER_EVENT, onSnapshotTrigger);
  }, [handleTakeSnapshot]);

  // 组件挂载时初始化一次 WebGL2 鱼眼渲染器（支持 ?autocam=1 自动开启摄像头）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    try {
      const renderer = new FisheyeStudioRenderer(canvas);
      rendererRef.current = renderer;
      testCardRef.current = createCalibrationTestCard();
      renderer.setSource(testCardRef.current, false);
      void refreshCameraDevices();

      if (typeof window !== "undefined" && window.location.search.includes("autocam=1")) {
        void startCameraCaptureRef.current();
      }
    } catch (err) {
      setGlError(err instanceof Error ? err.message : String(err));
      return;
    }

    return () => {
      stopActiveCameraStream();
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, [refreshCameraDevices, stopActiveCameraStream]);

  // 渲染驱动循环：推流或录制期间切换为非节流定时节拍器，
  // 确保窗口最小化至抖音直播伴侣后方时依然稳定持续出帧。
  useEffect(() => {
    const isStreaming = telemetry.virtualCamActive || telemetry.recordingActive;
    const targetFps = Math.max(15, Math.min(60, videoConfig.fps || 30));

    if (isStreaming) {
      const intervalMs = Math.round(1000 / targetFps);
      const timerId = window.setInterval(() => {
        const st = renderStateRef.current;
        rendererRef.current?.renderFrame(
          st.params,
          st.videoConfig,
          true,
          st.compareSplitArg
        );
      }, intervalMs);
      return () => window.clearInterval(timerId);
    }

    let rafId = 0;
    const tick = () => {
      const st = renderStateRef.current;
      rendererRef.current?.renderFrame(
        st.params,
        st.videoConfig,
        false,
        st.compareSplitArg
      );
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [telemetry.recordingActive, telemetry.virtualCamActive, videoConfig.fps]);

  const handleManualRefreshCameras = useCallback(async () => {
    setRefreshingCameras(true);
    try {
      const list = await refreshCameraDevices();
      setStatusBanner(
        list.length > 0
          ? `已刷新采集设备列表，共检测到 ${list.length} 个视频输入源`
          : "已刷新采集设备列表，暂未检测到可用摄像头"
      );
    } finally {
      window.setTimeout(() => setRefreshingCameras(false), 360);
    }
  }, [refreshCameraDevices, setStatusBanner]);

  const handleStepRotate = useCallback(() => {
    const next = (((params.rotateDeg % 360) + 90) % 360) as 0 | 90 | 180 | 270;
    setRotateDeg(next);
  }, [params.rotateDeg, setRotateDeg]);

  const shortSidePx = Math.round(
    (params.srcAspect <= 1
      ? videoConfig.canvasHeight * params.srcAspect
      : videoConfig.canvasWidth / params.srcAspect) *
      params.circleR *
      params.circleScale
  );

  const isPortraitCanvas = videoConfig.canvasHeight > videoConfig.canvasWidth;
  const isBroadcasting = telemetry.virtualCamActive || telemetry.recordingActive;

  return (
    <section className="flex-1 min-w-0 flex flex-col bg-zinc-100/80 dark:bg-zinc-950/60 p-3 gap-2.5">
      {/* 舞台顶部独立工具栏（完全位于画面之外，零遮挡） */}
      <div className="shrink-0 rounded-xl border border-zinc-200/90 bg-white/95 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-zinc-800/90 dark:bg-zinc-900/60 dark:shadow-none px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
        {/* 左侧：实时信号源与圆镜直径读数 */}
        <div className="flex items-center gap-2 min-w-0">
          <StatusPill tone={sourceKind === "camera" ? "live" : "idle"} className="max-w-[260px]">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                sourceKind === "camera"
                  ? "bg-white dark:bg-zinc-100 animate-pulse"
                  : "bg-zinc-400 dark:bg-zinc-500"
              }`}
            />
            <span className="truncate">{sourceLabel}</span>
          </StatusPill>
          <StatusPill tone="idle">圆镜直径 ≈ {shortSidePx} px</StatusPill>
        </div>

        {/* 右侧：源画面旋转角度 + 导演 HUD / A/B 对比 / 快照抓拍 */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div
            aria-label="源画面旋转角度"
            className="inline-flex h-7 items-center gap-0.5 rounded-md border border-zinc-200/90 bg-zinc-100/95 p-0.5 shadow-inner dark:border-zinc-800/90 dark:bg-zinc-950/90"
          >
            <button
              type="button"
              data-testid="btn-rotate-step"
              onClick={handleStepRotate}
              title={`顺时针步进旋转 +90°（当前 ${params.rotateDeg}°）`}
              aria-label="顺时针旋转 90 度"
              className="inline-flex h-full w-6 shrink-0 items-center justify-center rounded-[4px] text-zinc-500 transition-colors hover:bg-zinc-200/80 hover:text-zinc-900 active:scale-95 dark:text-zinc-400 dark:hover:bg-zinc-800/90 dark:hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400"
            >
              <RotateCwSquare className="h-3.5 w-3.5" />
            </button>

            <Separator orientation="vertical" className="mx-0.5 h-3.5" />

            <div
              role="radiogroup"
              aria-label="源画面旋转角度选项"
              className="inline-flex h-full items-center gap-0.5"
            >
              {ROTATION_STEPS.map((deg) => {
                const active = params.rotateDeg === deg;
                return (
                  <button
                    key={deg}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`btn-rotate-${deg}`}
                    onClick={() => setRotateDeg(deg)}
                    title={`源画面顺时针旋转 ${deg}°`}
                    className={cn(
                      "relative z-10 inline-flex h-full items-center justify-center rounded-[4px] px-2 font-mono text-[11px] font-medium tabular-nums select-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400",
                      active
                        ? "text-zinc-950 dark:text-zinc-50"
                        : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                    )}
                  >
                    {active && (
                      <motion.div
                        layoutId="stage-rotate-pill"
                        transition={{ type: "spring", stiffness: 420, damping: 32 }}
                        className="pointer-events-none absolute inset-0 -z-10 rounded-[4px] border border-zinc-200/90 bg-white shadow-sm dark:border-zinc-700/90 dark:bg-zinc-800 dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]"
                      />
                    )}
                    <span>{deg}°</span>
                  </button>
                );
              })}
            </div>
          </div>

          <Separator orientation="vertical" className="mx-0.5 h-4" />

          <ActionButton
            data-testid="btn-toggle-hud"
            size="xs"
            tone={hudVisible ? "glow" : "neutral"}
            onClick={toggleHud}
            title="导演安全框与圆镜标尺 HUD (快捷键 G)"
          >
            <Crosshair
              className={`w-3.5 h-3.5 ${hudVisible ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-500"}`}
            />
            <span>导演 HUD</span>
          </ActionButton>

          <ActionButton
            data-testid="btn-toggle-compare"
            size="xs"
            tone={compareMode ? "glow" : "neutral"}
            onClick={toggleCompareMode}
            title="A/B 原画与鱼眼实时分屏擦除对比 (快捷键 C)"
          >
            <Columns2
              className={`w-3.5 h-3.5 ${compareMode ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-500"}`}
            />
            <span>A/B 对比</span>
          </ActionButton>

          <ActionButton
            data-testid="btn-take-snapshot"
            size="xs"
            tone="neutral"
            onClick={() => void handleTakeSnapshot()}
            title="抓拍当前合成画布高清 PNG 快照"
          >
            <Camera className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
            <span>快照抓拍</span>
          </ActionButton>
        </div>
      </div>

      {/* 最大化无遮挡 WebGL2 实时舞台视口 */}
      <div
        data-file-drop-target
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          loadLocalFile(e.dataTransfer.files?.[0]);
        }}
        className={`relative flex-1 min-h-0 rounded-xl border ${
          dragActive
            ? "border-zinc-500 bg-zinc-200/90 dark:border-zinc-400 dark:bg-zinc-900/70"
            : isBroadcasting
              ? "border-zinc-400/90 bg-zinc-200/80 dark:border-zinc-700/90 dark:bg-black/95"
              : "border-zinc-200/95 bg-zinc-200/65 dark:border-zinc-800/90 dark:bg-black/90"
        } flex items-center justify-center overflow-hidden p-3 shadow-inner`}
      >
        <BorderBeam
          active={isBroadcasting}
          tone={telemetry.recordingActive ? "rose" : "mono"}
          durationSec={4.6}
        />

        {glError ? (
          <div className="text-sm text-red-700 bg-red-50 border border-red-200 dark:text-red-300 dark:bg-red-950/40 dark:border-red-900/70 px-4 py-3 rounded-lg">
            {glError}
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            style={{
              aspectRatio: `${videoConfig.canvasWidth} / ${videoConfig.canvasHeight}`,
              backgroundImage: params.transparent
                ? resolvedTheme === "dark"
                  ? "conic-gradient(#1f1f23 25%, #121215 0 50%, #1f1f23 0 75%, #121215 0)"
                  : "conic-gradient(#d4d4d8 25%, #f4f4f5 0 50%, #d4d4d8 0 75%, #f4f4f5 0)"
                : undefined,
              backgroundSize: params.transparent ? "20px 20px" : undefined,
            }}
            className={`${
              isPortraitCanvas ? "h-full w-auto max-w-full" : "w-full h-auto max-h-full"
            } rounded-lg shadow-xl dark:shadow-2xl ring-1 ring-black/10 dark:ring-white/10`}
          />
        )}

        {/* 导演安全框与光学刻度 HUD 叠加层 */}
        <StageDirectorHud
          visible={hudVisible}
          isLive={telemetry.virtualCamActive}
          isRecording={telemetry.recordingActive}
          isPortrait={isPortraitCanvas}
          circleDiameterPx={shortSidePx}
          fisheyeStrength={params.fisheye}
          zoom={params.zoom}
          compareSplit={compareMode ? compareSplit : null}
        />

        {/* 高清快照抓拍闪光与浮层提示 */}
        <ShutterFlash
          triggerKey={shutterCount}
          savedLabel={
            lastSnapshotPath
              ? `已保存快照 · ${lastSnapshotPath.split(/[\\/]/).pop() || lastSnapshotPath}`
              : undefined
          }
        />

        {/* A/B 原画与鱼眼实时分屏擦除交互层 */}
        {compareMode && (
          <SplitCompareSlider
            data-testid="compare-split-slider"
            min={0.1}
            max={0.9}
            step={0.01}
            value={compareSplit}
            onChange={setCompareSplit}
          />
        )}

        {/* 校准网格空闲态拖放导入提示条（居左下角，与右下角光学读数对称错开不重叠） */}
        {sourceKind === "testcard" && !compareMode && (
          <div className="absolute bottom-4 left-5 z-10 rounded-md bg-white/90 border border-zinc-300/90 text-zinc-600 shadow-sm dark:bg-zinc-950/90 dark:border-zinc-800 dark:text-zinc-400 px-3 py-1 text-[11px] backdrop-blur-md pointer-events-none whitespace-nowrap">
            拖入 <strong className="text-zinc-900 dark:text-zinc-200 font-medium">图片 / 视频</strong>，或下方一键开启摄像头
          </div>
        )}
      </div>

      {/* 镜圈边缘特效一键快捷切换栏 */}
      <div className="shrink-0 rounded-xl border border-zinc-200/90 bg-white/95 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-zinc-800/90 dark:bg-zinc-900/60 dark:shadow-none px-2 py-1.5 flex items-center gap-1.5">
        <div className="flex items-center gap-1 shrink-0 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 pl-0.5">
          <Sparkles className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" />
          <span className="hidden xl:inline">镜圈特效</span>
        </div>

        <div className="h-4 w-px bg-zinc-200 dark:bg-zinc-800 shrink-0" />

        <div
          role="radiogroup"
          aria-label="镜圈边缘特效快捷切换"
          className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar"
        >
          {RIM_STYLE_CATALOG.map((item) => {
            const active = (params.rimStyle || "classic") === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`quick-rim-${item.value}`}
                onClick={() => setRimStyle(item.value)}
                title={`${item.label}：${item.tagline}`}
                className={cn(
                  "shrink-0 inline-flex items-center gap-1 2xl:gap-1.5 h-7 px-1.5 2xl:px-2 rounded-lg border text-[11px] font-medium transition-colors select-none whitespace-nowrap",
                  active
                    ? "border-zinc-400 bg-zinc-100 text-zinc-950 shadow-sm dark:border-zinc-500/90 dark:bg-zinc-800 dark:text-zinc-50 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                    : "border-zinc-200/90 bg-zinc-50/80 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800/80 dark:bg-zinc-950/60 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100"
                )}
              >
                <RimStyleGlyph style={item.value} size={14} className="shrink-0" />
                <span className="2xl:hidden">{item.shortLabel}</span>
                <span className="hidden 2xl:inline">{item.label}</span>
              </button>
            );
          })}
        </div>

        {params.rimStyle !== "classic" && (
          <>
            <div className="h-4 w-px bg-zinc-200 dark:bg-zinc-800 shrink-0" />
            <button
              type="button"
              data-testid="btn-toggle-rim-motion"
              onClick={() => {
                const meta = RIM_STYLE_META_MAP[params.rimStyle || "classic"];
                const fallbackSpeed = meta.defaultSpeed > 0 ? meta.defaultSpeed : 0.45;
                setParam("rimSpeed", params.rimSpeed > 0.01 ? 0 : fallbackSpeed);
              }}
              title={params.rimSpeed > 0.01 ? "点击暂停镜圈动态流光（静态摄影模式）" : "点击开启镜圈柔和动态流光"}
              className={cn(
                "shrink-0 inline-flex items-center gap-1 h-7 px-1.5 rounded-lg border text-[11px] font-medium transition-colors select-none",
                params.rimSpeed > 0.01
                  ? "border-zinc-300 bg-zinc-100 text-zinc-900 hover:bg-zinc-200/80 dark:border-zinc-600/80 dark:bg-zinc-800/90 dark:text-zinc-100 dark:hover:bg-zinc-700/80"
                  : "border-zinc-200/90 bg-zinc-50/80 text-zinc-500 hover:border-zinc-300 hover:text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
              )}
            >
              {params.rimSpeed > 0.01 ? (
                <>
                  <Pause className="w-3 h-3 text-zinc-700 dark:text-zinc-200" />
                  <span>动态</span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3 text-zinc-500 dark:text-zinc-400" />
                  <span>静态</span>
                </>
              )}
            </button>
          </>
        )}
      </div>

      {/* 底部信号源输入控制条 */}
      <div className="shrink-0 rounded-xl border border-zinc-200/90 bg-white/95 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-zinc-800/90 dark:bg-zinc-900/60 dark:shadow-none px-3 py-2 flex flex-wrap items-center gap-2">
        <div className="w-60">
          <StudioSelect
            data-testid="select-camera-device"
            value={selectedCamId}
            options={
              cameras.length > 0
                ? cameras.map((c) => ({
                    value: c.deviceId,
                    label: isVirtualCameraDevice(c.label) ? `${c.label} [虚拟输出]` : c.label,
                  }))
                : [{ value: "", label: "默认物理摄像头 (点击右侧开启探测)" }]
            }
            onChange={(id) => {
              userSelectedCamRef.current = true;
              setSelectedCamId(id);
              if (sourceKind === "camera") {
                void startCameraCapture(id);
              }
            }}
          />
        </div>

        <ActionButton
          data-testid="btn-enable-camera"
          size="sm"
          tone={sourceKind === "camera" ? "glow" : "primary"}
          onClick={() => {
            const currentCam = cameras.find((c) => c.deviceId === selectedCamId);
            const targetId =
              selectedCamId &&
              (userSelectedCamRef.current || !isVirtualCameraDevice(currentCam?.label || ""))
                ? selectedCamId
                : undefined;
            void startCameraCapture(targetId);
          }}
        >
          <Camera className="w-3.5 h-3.5" />
          <span>{sourceKind === "camera" ? "重新连接摄像头" : "启用摄像头"}</span>
        </ActionButton>

        {sourceKind === "camera" && (
          <ActionButton size="sm" tone="neutral" onClick={switchToTestCard}>
            <VideoOff className="w-3.5 h-3.5" />
            <span>关闭摄像头</span>
          </ActionButton>
        )}

        <ActionButton
          data-testid="btn-refresh-cameras"
          size="sm"
          tone="neutral"
          className="w-8 px-0 shrink-0"
          onClick={() => void handleManualRefreshCameras()}
          title="刷新物理摄像头设备列表"
          aria-label="刷新物理摄像头设备列表"
        >
          <RefreshCw
            className={cn(
              "w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 transition-transform",
              refreshingCameras && "animate-spin text-zinc-900 dark:text-zinc-100"
            )}
          />
        </ActionButton>

        <Separator orientation="vertical" className="mx-0.5 h-4" />

        <FileTriggerButton
          size="sm"
          tone="neutral"
          accept="image/*,video/*"
          onFileSelect={loadLocalFile}
        >
          <ImagePlus className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
          <span>导入图片 / 视频</span>
        </FileTriggerButton>

        <ActionButton
          data-testid="btn-testcard"
          size="sm"
          tone={sourceKind === "testcard" ? "glow" : "neutral"}
          onClick={switchToTestCard}
        >
          <Grid className="w-3.5 h-3.5" />
          <span className="tabular-nums">1080×1920 校准网格</span>
        </ActionButton>
      </div>
    </section>
  );
}
