import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  ShieldAlert,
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
import { StreamingFramePacer } from "@/engine/framePacer";
import { createCalibrationTestCard } from "@/engine/testCard";
import {
  buildOrderedCameraList,
  classifyCameraLabel,
  computeCameraListSignature,
  getCameraKindBadge,
  isAutoSelectableCamera,
  isSelfLoopbackConflict,
  pickBestCameraCandidate,
  readPreferredCameraLabel,
  savePreferredCameraLabel,
  type BrowserCameraOption,
} from "@/lib/cameraDevices";
import { cn } from "@/lib/utils";
import { backendApi } from "@/lib/wailsBridge";
import { useStudioStore } from "@/store/useStudioStore";
import {
  RIM_STYLE_CATALOG,
  RIM_STYLE_META_MAP,
  type CameraPermissionState,
  type DirectShowDevice,
  type SourceKind,
} from "@/types/studio";

const ROTATION_STEPS: Array<0 | 90 | 180 | 270> = [0, 90, 180, 270];
const DEVICE_POLL_INTERVAL_MS = 3500;
const DEVICE_CHANGE_DEBOUNCE_MS = 260;

function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = String((err as { name?: unknown }).name || "");
  const msg = String((err as { message?: unknown }).message || "");
  return /NotAllowedError|PermissionDeniedError|SecurityError/i.test(`${name} ${msg}`);
}

function isDeviceNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = String((err as { name?: unknown }).name || "");
  const msg = String((err as { message?: unknown }).message || "");
  return /NotFoundError|DevicesNotFoundError|OverconstrainedError/i.test(`${name} ${msg}`);
}

function summarizeCameraCounts(devices: BrowserCameraOption[]): string {
  const physicalCount = devices.filter((d) => d.hasRealLabel && d.deviceKind === "physical").length;
  const companionCount = devices.filter((d) => d.hasRealLabel && d.deviceKind === "companion-virtual").length;
  const otherVirtualCount = devices.filter(
    (d) =>
      d.hasRealLabel &&
      (d.deviceKind === "thirdparty-virtual" ||
        d.deviceKind === "privacy-placeholder" ||
        d.deviceKind === "self-output")
  ).length;
  const totalVirtual = companionCount + otherVirtualCount;
  if (physicalCount > 0 && totalVirtual > 0) {
    return `${physicalCount} 个物理摄像头、${totalVirtual} 个虚拟设备`;
  }
  if (physicalCount > 0) {
    return `${physicalCount} 个物理摄像头`;
  }
  if (totalVirtual > 0) {
    return `${totalVirtual} 个虚拟设备（暂未检测到物理摄像头）`;
  }
  return `${devices.length} 个视频输入源`;
}

export function PreviewStage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<FisheyeStudioRenderer | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const localObjectUrlRef = useRef<string | null>(null);
  const activeTrackCleanupRef = useRef<(() => void) | null>(null);
  const testCardRef = useRef<HTMLCanvasElement | null>(null);
  const activeSourceElRef = useRef<{
    el: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement;
    isVideo: boolean;
  } | null>(null);
  const camReqIdRef = useRef(0);
  const deviceRefreshInFlightRef = useRef(false);
  const cameraSignatureRef = useRef("");
  const knownPhysicalIdsRef = useRef<Set<string>>(new Set());
  const knownAutoSelectableIdsRef = useRef<Set<string>>(new Set());
  const isMountedRef = useRef(true);
  const activeCamDeviceIdRef = useRef<string>("");
  const activeCamLabelRef = useRef<string>("");
  const lastReportedVideoSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });

  const [cameras, setCameras] = useState<BrowserCameraOption[]>([]);
  const [selectedCamId, setSelectedCamId] = useState<string>("");
  const [cameraPermission, setCameraPermission] = useState<CameraPermissionState>("checking");
  const [refreshingCameras, setRefreshingCameras] = useState(false);
  const userPinnedCamRef = useRef(false);
  const userStoppedCameraRef = useRef(false);
  const autoRecoverCameraRef = useRef(false);
  const [dragActive, setDragActive] = useState(false);
  const [glError, setGlError] = useState<string>("");

  const params = useStudioStore((s) => s.params);
  const videoConfig = useStudioStore((s) => s.videoConfig);
  const captureConfig = useStudioStore((s) => s.captureConfig);
  const virtualCamBackend = useStudioStore((s) => s.virtualCamBackend);
  const capabilities = useStudioStore((s) => s.capabilities);
  const settingsHydrated = useStudioStore((s) => s.settingsHydrated);
  const savedCameraLabel = useStudioStore((s) => s.selectedCameraLabel);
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
  const setSelectedCamera = useStudioStore((s) => s.setSelectedCamera);
  const recordSnapshot = useStudioStore((s) => s.recordSnapshot);
  const refreshVideoDevices = useStudioStore((s) => s.refreshVideoDevices);

  const savedCameraLabelRef = useRef(savedCameraLabel);
  savedCameraLabelRef.current = savedCameraLabel;
  const startupCameraTriggeredRef = useRef(false);

  const activeBroadcastBackend = telemetry.virtualCamActive
    ? telemetry.virtualCamBackend || virtualCamBackend
    : "";

  const activeBroadcastBackendRef = useRef(activeBroadcastBackend);
  activeBroadcastBackendRef.current = activeBroadcastBackend;

  const backendDevicesRef = useRef<DirectShowDevice[]>(capabilities?.directShowDevices || []);
  backendDevicesRef.current = capabilities?.directShowDevices || [];

  const sourceKindRef = useRef<SourceKind>(sourceKind);
  sourceKindRef.current = sourceKind;

  const cameraPermissionRef = useRef<CameraPermissionState>(cameraPermission);
  cameraPermissionRef.current = cameraPermission;

  const camerasRef = useRef<BrowserCameraOption[]>(cameras);
  camerasRef.current = cameras;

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

  const applyRendererSource = useCallback(
    (el: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement, isVideo: boolean) => {
      activeSourceElRef.current = { el, isVideo };
      rendererRef.current?.setSource(el, isVideo);
    },
    []
  );

  const stopActiveCameraStream = useCallback(() => {
    camReqIdRef.current += 1;
    if (activeTrackCleanupRef.current) {
      activeTrackCleanupRef.current();
      activeTrackCleanupRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoElRef.current) {
      videoElRef.current.pause();
      videoElRef.current.srcObject = null;
      if (videoElRef.current.src) {
        videoElRef.current.removeAttribute("src");
        videoElRef.current.load();
      }
      videoElRef.current = null;
    }
    if (localObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(localObjectUrlRef.current);
      } catch {
        // 忽略释放异常
      }
      localObjectUrlRef.current = null;
    }
    activeCamDeviceIdRef.current = "";
    activeCamLabelRef.current = "";
    lastReportedVideoSizeRef.current = { w: 0, h: 0 };
  }, []);

  const refreshCameraDevices = useCallback(
    async (opts?: { syncBackend?: boolean }): Promise<BrowserCameraOption[]> => {
      if (!navigator.mediaDevices?.enumerateDevices) return [];
      try {
        let latestBackendDevices = backendDevicesRef.current;
        if (opts?.syncBackend) {
          const snap = await refreshVideoDevices();
          if (snap) {
            latestBackendDevices = snap.directShowDevices || [];
            backendDevicesRef.current = latestBackendDevices;
          }
        }

        const list = await navigator.mediaDevices.enumerateDevices();
        const ordered = buildOrderedCameraList(list, latestBackendDevices);
        const broadcastBackend = activeBroadcastBackendRef.current;
        const nextSignature = computeCameraListSignature(ordered, broadcastBackend);

        if (ordered.some((d) => d.hasRealLabel) && cameraPermissionRef.current !== "granted") {
          setCameraPermission("granted");
        }

        if (nextSignature !== cameraSignatureRef.current) {
          cameraSignatureRef.current = nextSignature;
          setCameras(ordered);
        }

        if (ordered.length > 0) {
          setSelectedCamId((prev) => {
            const existing = ordered.find((d) => d.deviceId === prev);
            if (existing && !isSelfLoopbackConflict(existing, broadcastBackend)) {
              if (userPinnedCamRef.current || isAutoSelectableCamera(existing, broadcastBackend)) {
                return prev;
              }
            }
            const preferred = pickBestCameraCandidate(
              ordered,
              savedCameraLabelRef.current || readPreferredCameraLabel(),
              broadcastBackend
            );
            if (preferred) {
              return preferred.deviceId;
            }
            const firstNonLoopback = ordered.find(
              (d) => !isSelfLoopbackConflict(d, broadcastBackend)
            );
            return firstNonLoopback ? firstNonLoopback.deviceId : ordered[0].deviceId;
          });
        } else {
          setSelectedCamId("");
        }

        return ordered;
      } catch {
        return [];
      }
    },
    [refreshVideoDevices]
  );

  const switchToTestCard = useCallback(
    (markUserStopped = false) => {
      if (markUserStopped) {
        userStoppedCameraRef.current = true;
        autoRecoverCameraRef.current = false;
      }
      stopActiveCameraStream();
      if (!testCardRef.current) {
        testCardRef.current = createCalibrationTestCard();
      }
      applyRendererSource(testCardRef.current, false);
      setSourceMeta("testcard", "校准网格 1080×1920", 1080, 1920);
    },
    [applyRendererSource, setSourceMeta, stopActiveCameraStream]
  );

  const startCameraCaptureRef = useRef<
    (targetDeviceId?: string, opts?: { auto?: boolean; preopenedStream?: MediaStream }) => Promise<boolean>
  >(async () => false);

  const attachCameraStream = useCallback(
    async (stream: MediaStream, reqId: number, currentDevices: BrowserCameraOption[]): Promise<boolean> => {
      if (reqId !== camReqIdRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return false;
      }

      const activeTrack = stream.getVideoTracks()[0];
      if (!activeTrack) {
        for (const t of stream.getTracks()) t.stop();
        throw new Error("摄像头视频轨道不可用");
      }

      const activeDeviceId = activeTrack.getSettings?.().deviceId || "";
      const trackLabel = (activeTrack.label || "").trim() || "物理摄像头";
      const matchedCam =
        currentDevices.find((d) => d.deviceId && d.deviceId === activeDeviceId) ||
        currentDevices.find((d) => d.hasRealLabel && d.label === trackLabel);
      const classified = matchedCam
        ? {
            deviceKind: matchedCam.deviceKind,
            outputBackend: matchedCam.outputBackend ?? ("" as const),
          }
        : classifyCameraLabel(trackLabel, backendDevicesRef.current);

      // 防止自回环：禁止采集当前正在推流的本机虚拟输出摄像头
      if (isSelfLoopbackConflict(classified, activeBroadcastBackendRef.current)) {
        for (const t of stream.getTracks()) t.stop();
        setStatusBanner(
          `已拦截画面自回环：当前正在向「${trackLabel}」推流，不可同时将其作为输入源`
        );
        return false;
      }

      streamRef.current = stream;
      activeCamDeviceIdRef.current = activeDeviceId;
      activeCamLabelRef.current = trackLabel;
      if (activeDeviceId) {
        setSelectedCamId(activeDeviceId);
      }

      const vid = document.createElement("video");
      vid.srcObject = stream;
      vid.muted = true;
      vid.playsInline = true;
      vid.autoplay = true;
      videoElRef.current = vid;

      await new Promise<void>((resolve) => {
        if (vid.readyState >= HTMLMediaElement.HAVE_METADATA && vid.videoWidth > 0) {
          resolve();
          return;
        }
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          vid.removeEventListener("loadedmetadata", done);
          vid.removeEventListener("loadeddata", done);
          resolve();
        };
        const timer = window.setTimeout(done, 3500);
        vid.addEventListener("loadedmetadata", done);
        vid.addEventListener("loadeddata", done);
      });

      try {
        await vid.play();
      } catch {
        // 某些受限浏览器策略下延迟至下一帧重试播放
      }

      if (reqId !== camReqIdRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return false;
      }

      const syncVideoMeta = () => {
        if (reqId !== camReqIdRef.current) return;
        const settings = activeTrack.getSettings?.();
        const w = vid.videoWidth || settings?.width || 1280;
        const h = vid.videoHeight || settings?.height || 720;
        const fps = settings?.frameRate ? Math.round(settings.frameRate) : 0;
        lastReportedVideoSizeRef.current = { w, h };
        const specText = fps > 0 ? `${w}×${h} · ${fps}fps` : `${w}×${h}`;
        setSourceMeta("camera", `${trackLabel} (${specText})`, w, h);
      };

      const onVideoResize = () => {
        syncVideoMeta();
      };

      const onTrackEnded = () => {
        if (reqId !== camReqIdRef.current) return;
        autoRecoverCameraRef.current = true;
        setStatusBanner(`摄像头「${trackLabel}」已断开，正在刷新设备并尝试自动重连...`);
        void (async () => {
          const updated = await refreshCameraDevices({ syncBackend: true });
          if (reqId !== camReqIdRef.current) return;
          const nextBest = pickBestCameraCandidate(
            updated,
            readPreferredCameraLabel(),
            activeBroadcastBackendRef.current
          );
          if (nextBest && !userStoppedCameraRef.current) {
            const ok = await startCameraCaptureRef.current(nextBest.deviceId, { auto: true });
            if (ok) return;
          }
          switchToTestCard(false);
          autoRecoverCameraRef.current = true;
          setStatusBanner(`摄像头「${trackLabel}」已断开，插回或切换设备后将自动恢复预览`);
        })();
      };

      const onTrackMute = () => {
        if (reqId !== camReqIdRef.current) return;
        setStatusBanner(`摄像头「${trackLabel}」信号暂时中断，正在等待画面恢复...`);
      };

      const onTrackUnmute = () => {
        if (reqId !== camReqIdRef.current) return;
        if (vid.paused) {
          void vid.play().catch(() => {});
        }
        syncVideoMeta();
        setStatusBanner(`摄像头画面已恢复：${trackLabel}`);
      };

      vid.addEventListener("resize", onVideoResize);
      activeTrack.addEventListener("ended", onTrackEnded);
      activeTrack.addEventListener("mute", onTrackMute);
      activeTrack.addEventListener("unmute", onTrackUnmute);
      activeTrackCleanupRef.current = () => {
        vid.removeEventListener("resize", onVideoResize);
        activeTrack.removeEventListener("ended", onTrackEnded);
        activeTrack.removeEventListener("mute", onTrackMute);
        activeTrack.removeEventListener("unmute", onTrackUnmute);
      };

      applyRendererSource(vid, true);
      syncVideoMeta();
      userStoppedCameraRef.current = false;
      autoRecoverCameraRef.current = false;
      setCameraPermission("granted");

      if (classified.deviceKind === "self-output") {
        setStatusBanner(
          `已接入本机虚拟输出「${trackLabel}」（注意：开启同后端推流时将自动断开以防回环）`
        );
      } else {
        setStatusBanner(`已接入摄像头：${trackLabel}`);
      }
      return true;
    },
    [applyRendererSource, refreshCameraDevices, setSourceMeta, setStatusBanner, switchToTestCard]
  );

  const resolveDesiredCaptureSpec = useCallback((): {
    width: number;
    height: number;
    fps: number;
    isAutoPortrait: boolean;
    isAutoSupersample: boolean;
  } => {
    const outW = videoConfig.canvasWidth || 1920;
    const outH = videoConfig.canvasHeight || 1080;
    const isPortraitOut = outH > outW;
    const desiredFps =
      captureConfig.preferredFps > 0
        ? captureConfig.preferredFps
        : Math.max(30, Math.min(60, videoConfig.fps || 30));

    if (captureConfig.preferredWidth > 0 && captureConfig.preferredHeight > 0) {
      return {
        width: captureConfig.preferredWidth,
        height: captureConfig.preferredHeight,
        fps: desiredFps,
        isAutoPortrait: false,
        isAutoSupersample: false,
      };
    }

    // 自适应超采样高清协商：
    // 鱼眼镜头中心存在约 2.4x 光学放大倍率，若仅采集 1080p 会导致中心人脸被放大发糊；
    // 当用户未强制锁定 60fps 采集时，优先按原生方向请求 4K 超采样（例如 Insta360 原生 2176×3840），
    // 为圆镜中心提供 4 倍真实像素储备，不支持 4K 的摄像头则自动平滑回落至 1080p 原生模式。
    const prioritizeHighFps = captureConfig.preferredFps >= 50;
    if (isPortraitOut) {
      return {
        width: prioritizeHighFps ? 1080 : 2160,
        height: prioritizeHighFps ? 1920 : 3840,
        fps: desiredFps,
        isAutoPortrait: true,
        isAutoSupersample: !prioritizeHighFps,
      };
    }
    return {
      width: prioritizeHighFps ? 1920 : 3840,
      height: prioritizeHighFps ? 1080 : 2160,
      fps: desiredFps,
      isAutoPortrait: false,
      isAutoSupersample: !prioritizeHighFps,
    };
  }, [
    captureConfig.preferredFps,
    captureConfig.preferredHeight,
    captureConfig.preferredWidth,
    videoConfig.canvasHeight,
    videoConfig.canvasWidth,
    videoConfig.fps,
  ]);

  const openStreamWithFallback = useCallback(
    async (exactDeviceId: string): Promise<MediaStream> => {
      const spec = resolveDesiredCaptureSpec();
      const deviceConstraint = exactDeviceId ? { deviceId: { exact: exactDeviceId } } : {};

      // 使用 resizeMode: "none" 强制 Chromium 选择摄像头硬件原生分辨率，禁止浏览器私自软裁切缩放导致画质变糊
      const withNativeResize = (c: MediaTrackConstraints): MediaTrackConstraints =>
        ({ ...c, resizeMode: "none" } as unknown as MediaTrackConstraints);

      const nativePrimary = withNativeResize({
        ...deviceConstraint,
        width: { ideal: spec.width },
        height: { ideal: spec.height },
        frameRate: { ideal: spec.fps },
      });

      const attempts: MediaTrackConstraints[] = [
        nativePrimary,
        {
          ...deviceConstraint,
          width: { ideal: spec.width },
          height: { ideal: spec.height },
          frameRate: { ideal: spec.fps },
        },
        ...(spec.isAutoPortrait && spec.isAutoSupersample
          ? [
              withNativeResize({
                ...deviceConstraint,
                width: { ideal: 1080 },
                height: { ideal: 1920 },
                frameRate: { ideal: spec.fps },
              }),
            ]
          : []),
        // 阶梯式降级：避免直接回退至裸 deviceId 导致 Chromium 默认协商到 640×480 低清画面
        withNativeResize({
          ...deviceConstraint,
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: Math.min(spec.fps, 30) },
        }),
        {
          ...deviceConstraint,
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: Math.min(spec.fps, 30) },
        },
        {
          ...deviceConstraint,
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      ];

      let lastErr: unknown = null;
      for (let i = 0; i < attempts.length; i++) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: attempts[i],
          });

          // 画质保护：当自适应竖屏 (4K/1080p) 作用于仅支持横屏的物理摄像头时，
          // 若驱动回落至低清（长边 < 1080，如 640×480），自动切换为 4K/1080p 横屏高清模式。
          if (i <= 1 && spec.isAutoPortrait) {
            const track = stream.getVideoTracks()[0];
            const got = track?.getSettings?.();
            const gotW = got?.width || 0;
            const gotH = got?.height || 0;
            if (gotW > 0 && gotH > 0 && Math.max(gotW, gotH) < 1080) {
              try {
                await track.applyConstraints(
                  withNativeResize({
                    width: { ideal: spec.isAutoSupersample ? 3840 : 1920 },
                    height: { ideal: spec.isAutoSupersample ? 2160 : 1080 },
                    frameRate: { ideal: spec.fps },
                  })
                );
              } catch {
                try {
                  await track.applyConstraints({
                    width: { ideal: 1920 },
                    height: { ideal: 1080 },
                    frameRate: { ideal: spec.fps },
                  });
                } catch {
                  // 保持当前可用流
                }
              }
            }
          }
          return stream;
        } catch (err) {
          lastErr = err;
          if (isPermissionDeniedError(err)) {
            throw err;
          }
        }
      }

      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: exactDeviceId ? { deviceId: { exact: exactDeviceId } } : true,
        });
      } catch (err) {
        throw err || lastErr;
      }
    },
    [resolveDesiredCaptureSpec]
  );

  const startCameraCapture = useCallback(
    async (
      targetDeviceId?: string,
      opts?: { auto?: boolean; preopenedStream?: MediaStream }
    ): Promise<boolean> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraPermission("unsupported");
        setStatusBanner("当前环境不支持 WebRTC 摄像头采集");
        return false;
      }

      stopActiveCameraStream();
      const reqId = ++camReqIdRef.current;

      try {
        const preList = await refreshCameraDevices({ syncBackend: true });
        if (reqId !== camReqIdRef.current) {
          if (opts?.preopenedStream) {
            for (const t of opts.preopenedStream.getTracks()) t.stop();
          }
          return false;
        }

        const broadcastBackend = activeBroadcastBackendRef.current;
        if (targetDeviceId) {
          const requestedDev = preList.find((d) => d.deviceId === targetDeviceId);
          if (isSelfLoopbackConflict(requestedDev, broadcastBackend)) {
            if (opts?.preopenedStream) {
              for (const t of opts.preopenedStream.getTracks()) t.stop();
            }
            setStatusBanner(
              `已拦截自回环：当前正在向「${requestedDev?.label || "虚拟摄像头"}」推流，不可选作输入源`
            );
            return false;
          }
        }

        // 若外部已预打开满足要求的流（如启动权限探测阶段），直接复用避免二次闪烁
        if (opts?.preopenedStream) {
          return await attachCameraStream(opts.preopenedStream, reqId, preList);
        }

        // 构建有序容错候选列表：物理摄像头优先，其次伴生虚拟摄像头（如 Insta360 Virtual Camera）
        const candidateIds: string[] = [];
        if (targetDeviceId) {
          candidateIds.push(targetDeviceId);
        }
        for (const d of preList) {
          if (
            isAutoSelectableCamera(d, broadcastBackend) &&
            !candidateIds.includes(d.deviceId)
          ) {
            candidateIds.push(d.deviceId);
          }
        }
        if (candidateIds.length === 0) {
          if (opts?.auto) {
            return false;
          }
          candidateIds.push("");
        }

        let stream: MediaStream | null = null;
        let lastOpenErr: unknown = null;
        for (const candId of candidateIds) {
          try {
            stream = await openStreamWithFallback(candId);
            break;
          } catch (openErr) {
            lastOpenErr = openErr;
            if (isPermissionDeniedError(openErr)) {
              setCameraPermission("denied");
              throw openErr;
            }
            const msg =
              openErr instanceof Error
                ? `${openErr.name} ${openErr.message}`
                : String(openErr);
            // 手动指定设备时，除非遭遇 NotReadableError 设备独占占用，否则不擅自切走
            if (
              targetDeviceId &&
              candId === targetDeviceId &&
              !opts?.auto &&
              !/NotReadableError|Could not start|TrackStartError/i.test(msg)
            ) {
              throw openErr;
            }
          }
        }
        if (!stream) {
          throw lastOpenErr || new Error("未找到可用的物理或伴生摄像头信号源");
        }

        if (reqId !== camReqIdRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return false;
        }

        setCameraPermission("granted");
        // 拿到 getUserMedia 授权后立即刷新一次完整设备列表与分类标签
        const postList = await refreshCameraDevices({ syncBackend: true });
        if (reqId !== camReqIdRef.current) {
          for (const t of stream.getTracks()) t.stop();
          return false;
        }

        // 若自动探测默认打开了回环输出端或系统隐私占位设备，自动切换到优先级更高的物理/伴生源
        const initialTrack = stream.getVideoTracks()[0];
        const initialLabel = initialTrack?.label || "";
        const initialClass = classifyCameraLabel(initialLabel, backendDevicesRef.current);
        const shouldUpgradeInitial =
          !targetDeviceId &&
          (initialClass.deviceKind === "self-output" ||
            initialClass.deviceKind === "privacy-placeholder" ||
            initialClass.deviceKind === "thirdparty-virtual");

        if (shouldUpgradeInitial) {
          const betterCandidates = postList.filter((d) =>
            isAutoSelectableCamera(d, activeBroadcastBackendRef.current)
          );
          let upgraded = false;
          for (const better of betterCandidates) {
            try {
              const betterStream = await openStreamWithFallback(better.deviceId);
              for (const t of stream.getTracks()) t.stop();
              stream = betterStream;
              upgraded = true;
              break;
            } catch {
              // 继续尝试下一个候选设备
            }
          }
          if (
            !upgraded &&
            (opts?.auto || isSelfLoopbackConflict(initialClass, activeBroadcastBackendRef.current))
          ) {
            for (const t of stream.getTracks()) t.stop();
            setStatusBanner(
              `摄像头权限已就绪 · 当前仅检测到 ${summarizeCameraCounts(postList)}，插入物理摄像头后将自动接入`
            );
            return false;
          }
        }

        return await attachCameraStream(stream, reqId, postList);
      } catch (err) {
        if (reqId !== camReqIdRef.current) return false;
        if (isPermissionDeniedError(err)) {
          setCameraPermission("denied");
          setStatusBanner("摄像头访问权限被拒绝：请点击「授予摄像头权限」或检查系统隐私设置");
        } else if (!opts?.auto) {
          setStatusBanner(`打开摄像头失败：${err instanceof Error ? err.message : String(err)}`);
        }
        return false;
      }
    },
    [
      attachCameraStream,
      openStreamWithFallback,
      refreshCameraDevices,
      setStatusBanner,
      stopActiveCameraStream,
    ]
  );

  startCameraCaptureRef.current = startCameraCapture;

  /**
   * 进入应用默认申请摄像头权限并自动探测、开启最佳实时预览：
   * 1. 若已有授权标签，直接挑选最佳物理/伴生摄像头开启实时预览；
   * 2. 若尚未授权（标签为空），自动发起默认权限申请以解锁完整设备名称与虚拟设备精准分类，
   *    并按「物理摄像头 > 伴生虚拟摄像头」优先级平滑接入预览（严禁自动采入自回环或隐私占位源）。
   */
  const requestStartupPermissionAndPreview = useCallback(
    async (opts?: { userInitiated?: boolean }) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraPermission("unsupported");
        return;
      }

      const initialList = await refreshCameraDevices({ syncBackend: true });
      knownPhysicalIdsRef.current = new Set(
        initialList.filter((d) => d.hasRealLabel && d.deviceKind === "physical").map((d) => d.deviceId)
      );
      knownAutoSelectableIdsRef.current = new Set(
        initialList
          .filter((d) => d.hasRealLabel && isAutoSelectableCamera(d, activeBroadcastBackendRef.current))
          .map((d) => d.deviceId)
      );

      const hasLabelsAlready = initialList.some((d) => d.hasRealLabel);
      if (hasLabelsAlready) {
        setCameraPermission("granted");
        const best = pickBestCameraCandidate(
          initialList,
          readPreferredCameraLabel(),
          activeBroadcastBackendRef.current
        );
        if (best) {
          const opened = await startCameraCaptureRef.current(best.deviceId, {
            auto: !opts?.userInitiated,
          });
          if (!opened && !opts?.userInitiated) {
            autoRecoverCameraRef.current = true;
          }
        } else {
          autoRecoverCameraRef.current = true;
          setStatusBanner(
            initialList.length > 0
              ? `已检测 ${summarizeCameraCounts(initialList)}，插入物理摄像头或手动选择设备即可预览`
              : "暂未检测到可用摄像头，插入设备后将自动刷新预览"
          );
        }
        return;
      }

      // 首次进入或未获授权：默认主动申请摄像头权限以解锁真实设备名与实时画面
      const startupReqToken = ++camReqIdRef.current;
      try {
        let probeStream: MediaStream | null = null;
        let lastProbeErr: unknown = null;
        const probeCandidates = [
          "",
          ...initialList.map((d) => d.deviceId).filter((id) => Boolean(id)),
        ];
        for (const candId of probeCandidates) {
          try {
            probeStream = await openStreamWithFallback(candId);
            break;
          } catch (probeErr) {
            lastProbeErr = probeErr;
            if (isPermissionDeniedError(probeErr)) {
              throw probeErr;
            }
          }
        }
        if (!probeStream) {
          throw lastProbeErr || new Error("无法打开任何摄像头设备");
        }

        // 若等待授权期间组件已卸载或用户手动触发了其他摄像头操作，立即释放探测流防止句柄泄漏
        if (!isMountedRef.current || startupReqToken !== camReqIdRef.current) {
          for (const t of probeStream.getTracks()) t.stop();
          return;
        }

        setCameraPermission("granted");
        const unlockedList = await refreshCameraDevices({ syncBackend: true });
        if (!isMountedRef.current || startupReqToken !== camReqIdRef.current) {
          for (const t of probeStream.getTracks()) t.stop();
          return;
        }

        knownPhysicalIdsRef.current = new Set(
          unlockedList
            .filter((d) => d.hasRealLabel && d.deviceKind === "physical")
            .map((d) => d.deviceId)
        );
        knownAutoSelectableIdsRef.current = new Set(
          unlockedList
            .filter((d) => d.hasRealLabel && isAutoSelectableCamera(d, activeBroadcastBackendRef.current))
            .map((d) => d.deviceId)
        );

        const best = pickBestCameraCandidate(
          unlockedList,
          readPreferredCameraLabel(),
          activeBroadcastBackendRef.current
        );
        if (!best) {
          for (const t of probeStream.getTracks()) t.stop();
          autoRecoverCameraRef.current = true;
          setStatusBanner(
            unlockedList.length > 0
              ? `摄像头权限已就绪 · 检测到 ${summarizeCameraCounts(unlockedList)}`
              : "摄像头权限已就绪 · 暂未检测到物理摄像头，插入设备后将自动接入"
          );
          return;
        }

        const probeTrack = probeStream.getVideoTracks()[0];
        const probeDevId = probeTrack?.getSettings?.().deviceId || "";
        if (probeDevId && probeDevId === best.deviceId) {
          await startCameraCaptureRef.current(best.deviceId, {
            auto: !opts?.userInitiated,
            preopenedStream: probeStream,
          });
        } else {
          for (const t of probeStream.getTracks()) t.stop();
          await startCameraCaptureRef.current(best.deviceId, { auto: !opts?.userInitiated });
        }
      } catch (err) {
        if (!isMountedRef.current || startupReqToken !== camReqIdRef.current) return;
        if (isPermissionDeniedError(err)) {
          setCameraPermission("denied");
          setStatusBanner("摄像头权限尚未开启：请点击下方「授予摄像头权限」以启用实时预览与设备识别");
        } else if (isDeviceNotFoundError(err)) {
          autoRecoverCameraRef.current = true;
          setStatusBanner("暂未检测到可用摄像头，插入设备后将自动刷新预览");
        } else if (opts?.userInitiated) {
          setStatusBanner(`摄像头授权失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    },
    [openStreamWithFallback, refreshCameraDevices, setStatusBanner]
  );

  const requestStartupPermissionRef = useRef(requestStartupPermissionAndPreview);
  requestStartupPermissionRef.current = requestStartupPermissionAndPreview;

  const loadLocalFile = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      const isVideoFile =
        file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(file.name);
      const isImageFile =
        file.type.startsWith("image/") || /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(file.name);
      if (!isVideoFile && !isImageFile) {
        setStatusBanner(`暂不支持该文件格式：${file.name}（请导入 MP4/WebM 视频或 PNG/JPG/WebP 图片）`);
        return;
      }

      userStoppedCameraRef.current = true;
      autoRecoverCameraRef.current = false;
      stopActiveCameraStream();

      const url = URL.createObjectURL(file);
      localObjectUrlRef.current = url;

      // 导入本地视频/图片后自动校准为默认 0° 正向竖屏铺满（不继承此前物理摄像头可能残留的 90°/270° 旋转、非 9:16 裁切或平移）
      const alignImportedMediaFraming = (natW: number, natH: number, kindLabel: string) => {
        const st = useStudioStore.getState();
        const adjustments: string[] = [];

        if (st.params.rotateDeg !== 0) {
          st.setRotateDeg(0);
          adjustments.push("0° 正向");
        }
        if (Math.abs(st.params.panX) > 0.001) {
          st.setParam("panX", 0);
        }
        if (Math.abs(st.params.panY) > 0.001) {
          st.setParam("panY", 0);
        }

        const isPortraitMedia = natH > natW;
        let targetPortraitCanvas = st.videoConfig.canvasHeight >= st.videoConfig.canvasWidth;
        if (
          isPortraitMedia &&
          !targetPortraitCanvas &&
          !st.telemetry.virtualCamActive &&
          !st.telemetry.recordingActive
        ) {
          void st.setVideoConfig({ canvasWidth: 1080, canvasHeight: 1920 });
          targetPortraitCanvas = true;
          adjustments.push("9:16 竖屏画布");
        }

        if (
          targetPortraitCanvas &&
          (st.params.cropMode !== "9:16" || Math.abs(st.params.srcAspect - 9 / 16) > 0.02)
        ) {
          st.setCropMode("9:16");
          adjustments.push("9:16 竖屏铺满");
        }

        const suffix = adjustments.length > 0 ? `（已自动适配：${adjustments.join(" · ")}）` : "（默认 0° 竖屏铺满）";
        setStatusBanner(`已导入${kindLabel} ${file.name} (${natW}×${natH})${suffix}`);
      };

      if (isVideoFile) {
        const vid = document.createElement("video");
        vid.src = url;
        vid.loop = true;
        vid.muted = true;
        vid.playsInline = true;
        vid.preload = "auto";
        videoElRef.current = vid;

        let applied = false;
        const commitVideoSource = () => {
          if (applied || videoElRef.current !== vid) return;
          if (vid.videoWidth <= 0 || vid.videoHeight <= 0) return;
          applied = true;
          alignImportedMediaFraming(vid.videoWidth, vid.videoHeight, "视频");
          applyRendererSource(vid, true);
          setSourceMeta(
            "video",
            `视频 ${file.name} (${vid.videoWidth}×${vid.videoHeight})`,
            vid.videoWidth,
            vid.videoHeight
          );
        };

        vid.onloadedmetadata = () => {
          void vid.play().catch(() => {});
          if (vid.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            commitVideoSource();
          }
        };
        vid.onloadeddata = () => {
          void vid.play().catch(() => {});
          commitVideoSource();
        };
        vid.onerror = () => {
          if (videoElRef.current !== vid) return;
          setStatusBanner(`视频解码失败：${file.name}（请确认视频为浏览器支持的 H.264 / VP9 / WebM 格式）`);
        };
        return;
      }

      if (isImageFile) {
        const img = new Image();
        img.onload = () => {
          if (localObjectUrlRef.current !== url) return;
          alignImportedMediaFraming(img.naturalWidth || img.width, img.naturalHeight || img.height, "图片");
          applyRendererSource(img, false);
          setSourceMeta(
            "image",
            `图片 ${file.name} (${img.naturalWidth || img.width}×${img.naturalHeight || img.height})`,
            img.naturalWidth || img.width,
            img.naturalHeight || img.height
          );
        };
        img.onerror = () => {
          if (localObjectUrlRef.current !== url) return;
          setStatusBanner(`图片加载失败：${file.name}`);
        };
        img.src = url;
      }
    },
    [applyRendererSource, setSourceMeta, setStatusBanner, stopActiveCameraStream]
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

  // 组件挂载时初始化 WebGL2 渲染器、监听上下文恢复并默认申请摄像头权限自动开启预览
  useEffect(() => {
    isMountedRef.current = true;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const initRenderer = () => {
      const renderer = new FisheyeStudioRenderer(canvas);
      rendererRef.current = renderer;
      if (!testCardRef.current) {
        testCardRef.current = createCalibrationTestCard();
      }
      const activeSrc = activeSourceElRef.current;
      if (activeSrc) {
        renderer.setSource(activeSrc.el, activeSrc.isVideo);
      } else {
        activeSourceElRef.current = { el: testCardRef.current, isVideo: false };
        renderer.setSource(testCardRef.current, false);
      }
    };

    try {
      initRenderer();
    } catch (err) {
      setGlError(err instanceof Error ? err.message : String(err));
      return;
    }

    const onContextLost = (e: Event) => {
      e.preventDefault();
      rendererRef.current?.resetStreamingReadbacks();
      setStatusBanner("检测到 GPU 渲染上下文重置，正在自动恢复实时预览...");
    };
    const onContextRestored = () => {
      try {
        rendererRef.current?.dispose();
        initRenderer();
        setGlError("");
        setStatusBanner("GPU 实时预览画布已恢复");
      } catch (err) {
        setGlError(err instanceof Error ? err.message : String(err));
      }
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    // 监听浏览器 Permissions API 状态变化（如用户在弹窗或系统设置中授予权限）
    let permStatusObj: PermissionStatus | null = null;
    const onPermChange = () => {
      if (!permStatusObj) return;
      const st = permStatusObj.state;
      setCameraPermission(st);
      if (st === "granted") {
        void requestStartupPermissionRef.current();
      }
    };
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "camera" as PermissionName })
        .then((status) => {
          permStatusObj = status;
          setCameraPermission(status.state);
          status.addEventListener("change", onPermChange);
        })
        .catch(() => {
          // WebView2 部分版本未实现 camera Permissions API，交由 getUserMedia 探测
        });
    }

    const disableAutoCam =
      typeof window !== "undefined" && window.location.search.includes("nocam=1");
    if (disableAutoCam) {
      startupCameraTriggeredRef.current = true;
      void refreshCameraDevices({ syncBackend: true });
    }

    return () => {
      isMountedRef.current = false;
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      if (permStatusObj) {
        permStatusObj.removeEventListener("change", onPermChange);
      }
      stopActiveCameraStream();
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, [refreshCameraDevices, setStatusBanner, stopActiveCameraStream]);

  // 等待 SQLite 设置水合完成（或最长 900ms 兜底）后再启动首帧摄像头采集，
  // 确保直接按用户保存的横/竖屏方向、采集规格与上次选用的设备一步到位开画，避免二次重连闪烁。
  useEffect(() => {
    if (startupCameraTriggeredRef.current) return;
    const disableAutoCam =
      typeof window !== "undefined" && window.location.search.includes("nocam=1");
    if (disableAutoCam) {
      startupCameraTriggeredRef.current = true;
      return;
    }

    const triggerOnce = () => {
      if (startupCameraTriggeredRef.current) return;
      startupCameraTriggeredRef.current = true;
      void requestStartupPermissionRef.current();
    };

    if (settingsHydrated) {
      triggerOnce();
      return;
    }

    const fallbackTimer = window.setTimeout(triggerOnce, 900);
    return () => window.clearTimeout(fallbackTimer);
  }, [settingsHydrated]);

  // 后端能力探测完成后，立即利用 Windows 注册表 CLSID / PnP 元数据同步刷新前端设备分类
  useEffect(() => {
    if (!capabilities?.directShowDevices) return;
    void refreshCameraDevices({ syncBackend: false });
  }, [capabilities?.directShowDevices, refreshCameraDevices]);

  // 若开启虚拟摄像头推流时当前正采入同一个虚拟输出设备，立即断开防回环并自动切换其他信号源
  useEffect(() => {
    void refreshCameraDevices({ syncBackend: false });
    if (!activeBroadcastBackend || sourceKindRef.current !== "camera") return;

    const currentLabel = activeCamLabelRef.current;
    if (!currentLabel) return;
    const currentClass = classifyCameraLabel(currentLabel, backendDevicesRef.current);
    if (!isSelfLoopbackConflict(currentClass, activeBroadcastBackend)) return;

    const fallback = pickBestCameraCandidate(
      camerasRef.current,
      readPreferredCameraLabel(),
      activeBroadcastBackend
    );
    if (fallback) {
      void startCameraCaptureRef.current(fallback.deviceId, { auto: true });
      setStatusBanner(`已自动防回环：正在推流至「${currentLabel}」，已切换输入源至「${fallback.label}」`);
    } else {
      switchToTestCard(false);
      autoRecoverCameraRef.current = true;
      setStatusBanner(`已自动防回环：正在推流至「${currentLabel}」，预览已暂切回校准网格`);
    }
  }, [activeBroadcastBackend, refreshCameraDevices, setStatusBanner, switchToTestCard]);

  // 时刻监测设备热插拔（devicechange）、窗口聚焦与定时健康巡检，自动保持设备列表与预览画面鲜活
  useEffect(() => {
    let debounceTimer: number | null = null;
    let disposed = false;

    const runLiveDeviceSync = async (reason: "hotplug" | "focus" | "poll") => {
      if (disposed || deviceRefreshInFlightRef.current) return;
      deviceRefreshInFlightRef.current = true;
      try {
        const ordered = await refreshCameraDevices({ syncBackend: true });
        if (disposed) return;

        const nextPhysicalIds = new Set(
          ordered.filter((d) => d.hasRealLabel && d.deviceKind === "physical").map((d) => d.deviceId)
        );
        const nextAutoSelectableIds = new Set(
          ordered
            .filter(
              (d) => d.hasRealLabel && isAutoSelectableCamera(d, activeBroadcastBackendRef.current)
            )
            .map((d) => d.deviceId)
        );
        const newlyAddedPhysical = ordered.find(
          (d) =>
            d.hasRealLabel &&
            d.deviceKind === "physical" &&
            !knownPhysicalIdsRef.current.has(d.deviceId)
        );
        const newlyAddedAutoSelectable = ordered.find(
          (d) =>
            d.hasRealLabel &&
            isAutoSelectableCamera(d, activeBroadcastBackendRef.current) &&
            !knownAutoSelectableIdsRef.current.has(d.deviceId)
        );
        knownPhysicalIdsRef.current = nextPhysicalIds;
        knownAutoSelectableIdsRef.current = nextAutoSelectableIds;

        const currentKind = sourceKindRef.current;

        // 1. 若当前正在摄像头预览中，执行流健康巡检（断线自动恢复、暂停自动续播、分辨率变更同步）
        if (currentKind === "camera") {
          const track = streamRef.current?.getVideoTracks()[0];
          const vid = videoElRef.current;
          const activeId = activeCamDeviceIdRef.current;
          const stillPresent = !activeId || ordered.some((d) => d.deviceId === activeId);

          if (!track || track.readyState === "ended" || !stillPresent) {
            const nextBest = pickBestCameraCandidate(
              ordered,
              readPreferredCameraLabel(),
              activeBroadcastBackendRef.current
            );
            if (nextBest && !userStoppedCameraRef.current) {
              await startCameraCaptureRef.current(nextBest.deviceId, { auto: true });
            } else {
              switchToTestCard(false);
              autoRecoverCameraRef.current = true;
              setStatusBanner("摄像头设备已移除，接入新设备后将自动恢复实时预览");
            }
            return;
          }

          if (vid && vid.paused && track.readyState === "live") {
            void vid.play().catch(() => {});
          }
          if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
            const prev = lastReportedVideoSizeRef.current;
            if (vid.videoWidth !== prev.w || vid.videoHeight !== prev.h) {
              lastReportedVideoSizeRef.current = { w: vid.videoWidth, h: vid.videoHeight };
              const label = activeCamLabelRef.current || track.label || "摄像头";
              setSourceMeta(
                "camera",
                `${label} (${vid.videoWidth}×${vid.videoHeight})`,
                vid.videoWidth,
                vid.videoHeight
              );
            }
          }

          // 若此前处于未手动锁定的虚拟摄像头回退态，插入全新物理摄像头时自动无感升级至物理摄像头
          if (newlyAddedPhysical && !userPinnedCamRef.current) {
            const curClass = classifyCameraLabel(
              activeCamLabelRef.current,
              backendDevicesRef.current
            );
            if (curClass.deviceKind !== "physical") {
              await startCameraCaptureRef.current(newlyAddedPhysical.deviceId, { auto: true });
              setStatusBanner(`检测到新接入物理摄像头，已自动切换预览：${newlyAddedPhysical.label}`);
            }
          }
          return;
        }

        // 2. 若当前停留在校准网格且用户未主动关闭摄像头，当新物理/伴生设备插入或等待自动恢复时立即切入实时画面
        if (
          currentKind === "testcard" &&
          !userStoppedCameraRef.current &&
          cameraPermissionRef.current !== "denied"
        ) {
          if (newlyAddedPhysical) {
            await startCameraCaptureRef.current(newlyAddedPhysical.deviceId, { auto: true });
            setStatusBanner(`检测到物理摄像头接入，已自动开启实时预览：${newlyAddedPhysical.label}`);
          } else if (newlyAddedAutoSelectable && autoRecoverCameraRef.current) {
            await startCameraCaptureRef.current(newlyAddedAutoSelectable.deviceId, { auto: true });
            setStatusBanner(`检测到伴生摄像头就绪，已自动恢复实时预览：${newlyAddedAutoSelectable.label}`);
          } else if (autoRecoverCameraRef.current && reason !== "poll") {
            const candidate = pickBestCameraCandidate(
              ordered,
              readPreferredCameraLabel(),
              activeBroadcastBackendRef.current
            );
            if (candidate) {
              await startCameraCaptureRef.current(candidate.deviceId, { auto: true });
            }
          }
        }
      } finally {
        deviceRefreshInFlightRef.current = false;
      }
    };

    const scheduleHotplugSync = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void runLiveDeviceSync("hotplug");
      }, DEVICE_CHANGE_DEBOUNCE_MS);
    };

    const onWindowFocus = () => {
      void runLiveDeviceSync("focus");
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void runLiveDeviceSync("focus");
      }
    };

    navigator.mediaDevices?.addEventListener?.("devicechange", scheduleHotplugSync);
    window.addEventListener("focus", onWindowFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    const pollId = window.setInterval(() => {
      void runLiveDeviceSync("poll");
    }, DEVICE_POLL_INTERVAL_MS);

    return () => {
      disposed = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      navigator.mediaDevices?.removeEventListener?.("devicechange", scheduleHotplugSync);
      window.removeEventListener("focus", onWindowFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.clearInterval(pollId);
    };
  }, [refreshCameraDevices, setSourceMeta, setStatusBanner, switchToTestCard]);

  // 采集分辨率 / 帧率配置（或自适应模式下的画布方向/输出帧率）变更时，自动对活跃摄像头重协商高清格式
  const autoOrientationTag =
    captureConfig.preferredWidth === 0 || captureConfig.preferredHeight === 0
      ? videoConfig.canvasHeight > videoConfig.canvasWidth
        ? "auto-portrait"
        : videoConfig.canvasWidth >= 2560
          ? "auto-2k"
          : "auto-landscape"
      : `${captureConfig.preferredWidth}x${captureConfig.preferredHeight}`;
  const effectiveCaptureFps =
    captureConfig.preferredFps > 0 ? captureConfig.preferredFps : videoConfig.fps || 30;
  const captureConstraintKey = `${autoOrientationTag}@${effectiveCaptureFps}`;
  const prevCaptureConstraintRef = useRef(captureConstraintKey);
  useEffect(() => {
    if (prevCaptureConstraintRef.current === captureConstraintKey) return;
    prevCaptureConstraintRef.current = captureConstraintKey;
    if (!startupCameraTriggeredRef.current) return;
    if (sourceKindRef.current === "camera") {
      const targetId = activeCamDeviceIdRef.current || selectedCamId || undefined;
      void startCameraCaptureRef.current(targetId, { auto: false });
    }
  }, [captureConstraintKey, selectedCamId]);

  // 渲染驱动循环：推流或录制期间启用前后台融合高精度节拍器（前台 rAF 锁相 + 后台独立 Web Worker 接管），
  // 并在帧间隔内非阻塞回收已完成的 GPU PBO 读回槽，实现前台/后台均稳定满帧 60FPS 低延迟直出。
  useEffect(() => {
    const isStreaming = telemetry.virtualCamActive || telemetry.recordingActive;
    const targetFps = Math.max(15, Math.min(60, videoConfig.fps || 30));

    if (isStreaming) {
      const pacer = new StreamingFramePacer({
        targetFps,
        onRenderFrame: () => {
          const st = renderStateRef.current;
          if (!st.shouldStream) return;
          rendererRef.current?.renderFrame(
            st.params,
            st.videoConfig,
            true,
            st.compareSplitArg
          );
        },
        onPollReadback: () => {
          if (!renderStateRef.current.shouldStream) return;
          rendererRef.current?.pollPendingReadbacks();
        },
      });
      pacer.start();
      return () => {
        pacer.stop();
        rendererRef.current?.resetStreamingReadbacks();
      };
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
      let list = await refreshCameraDevices({ syncBackend: true });
      // 若设备名称尚未解锁，手动刷新时同时补发一次权限探测以识别真实硬件与虚拟设备
      if (list.length > 0 && !list.some((d) => d.hasRealLabel) && navigator.mediaDevices?.getUserMedia) {
        try {
          const probe = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
          for (const t of probe.getTracks()) t.stop();
          setCameraPermission("granted");
          list = await refreshCameraDevices({ syncBackend: true });
        } catch (err) {
          if (isPermissionDeniedError(err)) {
            setCameraPermission("denied");
          }
        }
      }
      setStatusBanner(
        list.length > 0
          ? `已刷新采集设备：检测到 ${summarizeCameraCounts(list)}`
          : "已刷新采集设备列表，暂未检测到可用摄像头"
      );
    } finally {
      window.setTimeout(() => setRefreshingCameras(false), 360);
    }
  }, [refreshCameraDevices, setStatusBanner]);

  const cameraSelectOptions = useMemo(() => {
    if (cameras.length === 0) {
      return [
        {
          value: "",
          label:
            cameraPermission === "denied"
              ? "摄像头权限未开启（点击右侧授权）"
              : "暂未检测到摄像头（插拔自动刷新）",
        },
      ];
    }
    return cameras.map((c) => {
      const badge = getCameraKindBadge(c, activeBroadcastBackend);
      return {
        value: c.deviceId,
        label: c.label,
        badge: badge.text,
        badgeTone: badge.tone,
        disabled: badge.disabled,
        title: c.driverPath ? `${badge.title}\n驱动：${c.driverPath}` : badge.title,
      };
    });
  }, [activeBroadcastBackend, cameraPermission, cameras]);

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
          <StatusPill tone={sourceKind === "camera" ? "live" : "idle"} className="min-w-0 max-w-[260px]">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                sourceKind === "camera"
                  ? "bg-white dark:bg-zinc-100 animate-pulse"
                  : "bg-zinc-400 dark:bg-zinc-500"
              }`}
            />
            <span className="truncate" title={sourceLabel}>
              {sourceLabel}
            </span>
          </StatusPill>
          <StatusPill tone="idle">圆镜直径 ≈ {shortSidePx} px</StatusPill>
        </div>

        {/* 右侧：源画面旋转角度 + 导演 HUD / A/B 对比 / 快照抓拍 */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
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

          <Separator orientation="vertical" className="hidden xl:block mx-0.5 h-4" />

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

        {/* 校准网格空闲态拖放导入提示条（居左下角，动态避让右下角光学读数，防止窄窗重叠） */}
        {sourceKind === "testcard" && !compareMode && (
          <div
            className={cn(
              "absolute bottom-4 left-5 z-10 rounded-md bg-white/90 border border-zinc-300/90 text-zinc-600 shadow-sm dark:bg-zinc-950/90 dark:border-zinc-800 dark:text-zinc-400 px-3 py-1 text-[11px] backdrop-blur-md pointer-events-none truncate",
              hudVisible ? "max-w-[calc(100%-16.5rem)]" : "max-w-[calc(100%-2.5rem)]"
            )}
          >
            {cameraPermission === "denied" ? (
              <>
                摄像头权限未开启 · 请点击下方{" "}
                <strong className="text-zinc-900 dark:text-zinc-200 font-medium">授予摄像头权限</strong>{" "}
                或拖入图片 / 视频
              </>
            ) : (
              <>
                拖入 <strong className="text-zinc-900 dark:text-zinc-200 font-medium">图片 / 视频</strong>，或插入/切换摄像头自动刷新预览
              </>
            )}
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
        <div className="min-w-[200px] flex-1 max-w-[288px]">
          <StudioSelect
            data-testid="select-camera-device"
            value={selectedCamId}
            options={cameraSelectOptions}
            onOpenChange={(open) => {
              if (open) {
                void refreshCameraDevices({ syncBackend: true });
              }
            }}
            onChange={(id) => {
              const picked = cameras.find((c) => c.deviceId === id);
              if (isSelfLoopbackConflict(picked, activeBroadcastBackend)) {
                setStatusBanner(
                  `已拦截自回环：当前正在向「${picked?.label || "虚拟摄像头"}」推流，不可选作输入源`
                );
                return;
              }
              userPinnedCamRef.current = true;
              userStoppedCameraRef.current = false;
              setSelectedCamId(id);
              if (picked?.hasRealLabel && picked.deviceKind !== "self-output") {
                savePreferredCameraLabel(picked.label);
                setSelectedCamera(id, picked.label);
              }
              if (id) {
                void startCameraCapture(id, { auto: false });
              }
            }}
          />
        </div>

        {cameraPermission === "denied" ? (
          <ActionButton
            data-testid="btn-request-camera-permission"
            size="sm"
            tone="primary"
            onClick={() => void requestStartupPermissionAndPreview({ userInitiated: true })}
            title="重新申请摄像头访问权限以识别硬件/虚拟设备并开启预览"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>授予摄像头权限</span>
          </ActionButton>
        ) : (
          <ActionButton
            data-testid="btn-enable-camera"
            size="sm"
            tone={sourceKind === "camera" ? "glow" : "primary"}
            onClick={() => {
              userStoppedCameraRef.current = false;
              const currentCam = cameras.find((c) => c.deviceId === selectedCamId);
              if (isSelfLoopbackConflict(currentCam, activeBroadcastBackend)) {
                setStatusBanner(
                  `已拦截自回环：当前正在向「${currentCam?.label || "虚拟摄像头"}」推流，请改选其他摄像头`
                );
                return;
              }
              const targetId =
                selectedCamId &&
                (userPinnedCamRef.current ||
                  (currentCam && isAutoSelectableCamera(currentCam, activeBroadcastBackend)))
                  ? selectedCamId
                  : undefined;
              void startCameraCapture(targetId, { auto: false });
            }}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{sourceKind === "camera" ? "重连刷新" : "启用摄像头"}</span>
          </ActionButton>
        )}

        {sourceKind === "camera" && (
          <ActionButton size="sm" tone="neutral" onClick={() => switchToTestCard(true)}>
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
          title="立即刷新物理与虚拟摄像头设备列表（已自动开启实时热插拔监测）"
          aria-label="立即刷新物理与虚拟摄像头设备列表"
        >
          <RefreshCw
            className={cn(
              "w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 transition-transform",
              refreshingCameras && "animate-spin text-zinc-900 dark:text-zinc-100"
            )}
          />
        </ActionButton>

        <Separator orientation="vertical" className="hidden 2xl:block mx-0.5 h-4" />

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
          onClick={() => switchToTestCard(true)}
        >
          <Grid className="w-3.5 h-3.5" />
          <span className="tabular-nums">1080×1920 校准网格</span>
        </ActionButton>
      </div>
    </section>
  );
}
