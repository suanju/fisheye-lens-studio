import confetti from "canvas-confetti";
import { create } from "zustand";
import {
  DEFAULT_CAPTURE_CONFIG,
  DEFAULT_ENCODER_CONFIG,
  DEFAULT_FISHEYE_PARAMS,
  DEFAULT_VIDEO_CONFIG,
  RIM_STYLE_META_MAP,
  type AppSettings,
  type CaptureDecodeConfig,
  type CropMode,
  type EncoderRecordConfig,
  type FisheyeParams,
  type Preset,
  type PresetCategory,
  type ResolvedTheme,
  type RimStyle,
  type RuntimeTelemetry,
  type SourceKind,
  type SystemCapabilities,
  type ThemeMode,
  type VideoDeviceSnapshot,
  type VideoOutputConfig,
  type VirtualCamBackend,
  type VirtualCamDriverStatus,
  type VirtualCamPreflight,
} from "@/types/studio";
import { savePreferredCameraLabel } from "@/lib/cameraDevices";
import {
  applyThemeToDocument,
  readStoredThemeMode,
  resolveThemeMode,
  runThemeTransition,
  saveThemeMode,
} from "@/lib/theme";
import {
  backendApi,
  globalFrameStreamer,
  isWailsDesktop,
  windowControls,
} from "@/lib/wailsBridge";

const FPS_HISTORY_LEN = 28;
const INITIAL_THEME_MODE: ThemeMode = readStoredThemeMode();
const INITIAL_RESOLVED_THEME: ResolvedTheme = resolveThemeMode(INITIAL_THEME_MODE);

let celebratedFirstLive = false;

function triggerFirstLiveConfetti(theme: ResolvedTheme) {
  if (celebratedFirstLive) return;
  celebratedFirstLive = true;
  try {
    void confetti({
      particleCount: 36,
      spread: 56,
      startVelocity: 24,
      scalar: 0.8,
      ticks: 120,
      origin: { x: 0.16, y: 0.92 },
      colors:
        theme === "dark"
          ? ["#f4f4f5", "#d4d4d8", "#a1a1aa", "#71717a"]
          : ["#18181b", "#3f3f46", "#71717a", "#a1a1aa"],
      disableForReducedMotion: true,
    });
  } catch {
    // 忽略无头浏览器环境下的礼花渲染异常
  }
}

export interface PresetDraftInput {
  name: string;
  description: string;
  category: PresetCategory;
  tags: string[];
  params?: FisheyeParams;
  favorite?: boolean;
}

interface StudioState {
  params: FisheyeParams;
  videoConfig: VideoOutputConfig;
  captureConfig: CaptureDecodeConfig;
  encoderConfig: EncoderRecordConfig;
  virtualCamBackend: VirtualCamBackend;

  sourceKind: SourceKind;
  sourceLabel: string;
  sourceNativeWidth: number;
  sourceNativeHeight: number;

  presets: Preset[];
  activePresetId: string;
  capabilities: SystemCapabilities | null;
  telemetry: RuntimeTelemetry;
  vcamTransitioning: boolean;
  vcamPreflightOpen: boolean;
  vcamPreflight: VirtualCamPreflight | null;
  vcamAuthorizing: boolean;
  vcamAuthError: string;

  presetDockOpen: boolean;
  presetManagerOpen: boolean;
  presetManagerTab: "edit" | "io";
  presetManagerTargetId: string | null;

  hudVisible: boolean;
  compareMode: boolean;
  compareSplit: number;
  fpsHistory: number[];
  shutterCount: number;
  lastSnapshotPath: string;

  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;

  settingsOpen: boolean;
  shaderModalOpen: boolean;
  shaderPreviewText: string;
  statusBanner: string;

  settingsHydrated: boolean;
  selectedCameraId: string;
  selectedCameraLabel: string;

  setThemeMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
  syncSystemTheme: () => void;

  bootstrap: () => Promise<void>;
  refreshVideoDevices: () => Promise<VideoDeviceSnapshot | null>;
  setSelectedCamera: (id: string, label: string) => void;
  flushPersistSettings: () => Promise<void>;
  flushPersistSettingsBeacon: () => void;
  setParam: <K extends keyof FisheyeParams>(key: K, value: FisheyeParams[K]) => void;
  setRimStyle: (style: RimStyle) => void;
  setRotateDeg: (deg: 0 | 90 | 180 | 270) => void;
  setCropMode: (cropMode: CropMode) => void;
  resetParams: () => void;
  revertToActivePreset: () => void;
  resetParamKeys: (
    keys: Array<keyof FisheyeParams>,
    target: "preset" | "default",
    groupLabel?: string
  ) => void;
  applyPreset: (presetId: string) => void;
  saveCurrentAsPreset: (name: string) => Promise<void>;

  createPreset: (input: PresetDraftInput) => Promise<Preset | null>;
  updateExistingPreset: (
    id: string,
    input: Required<Omit<PresetDraftInput, "params" | "favorite">> & { params: FisheyeParams }
  ) => Promise<Preset | null>;
  overwriteActivePreset: () => Promise<void>;
  duplicatePresetById: (id: string) => Promise<Preset | null>;
  toggleFavoriteById: (id: string) => Promise<void>;
  deletePresetById: (id: string) => Promise<void>;
  exportPresetsAsJson: (ids?: string[]) => Promise<string>;
  importPresetsFromJson: (rawJson: string) => Promise<Preset[]>;

  togglePresetDock: () => void;
  openPresetManager: (tab?: "edit" | "io", targetId?: string | null) => void;
  setPresetManagerOpen: (open: boolean) => void;

  setSourceMeta: (kind: SourceKind, label: string, width: number, height: number) => void;
  setVideoConfig: (patch: Partial<VideoOutputConfig>) => Promise<void>;
  setCaptureConfig: (patch: Partial<CaptureDecodeConfig>) => void;
  setEncoderConfig: (patch: Partial<EncoderRecordConfig>) => void;
  setVirtualCamBackend: (backend: VirtualCamBackend) => void;

  toggleHud: () => void;
  toggleCompareMode: () => void;
  setCompareSplit: (v: number) => void;
  recordSnapshot: (path: string) => void;

  toggleVirtualCam: () => Promise<void>;
  startVirtualCamDirect: (
    targetBackend: VirtualCamBackend,
    opts?: { userModeFallback?: boolean; statusPrefix?: string }
  ) => Promise<void>;
  authorizeAndStartVirtualCam: (targetBackend?: VirtualCamBackend) => Promise<void>;
  requestDriverPermission: (
    backend: VirtualCamBackend,
    dllPath?: string
  ) => Promise<VirtualCamDriverStatus>;
  closeVcamPreflight: () => void;
  toggleRecording: () => Promise<void>;
  pollTelemetry: () => Promise<void>;
  openShaderExporter: () => Promise<void>;
  setSettingsOpen: (open: boolean) => void;
  setShaderModalOpen: (open: boolean) => void;
  setStatusBanner: (msg: string) => void;
}

const INITIAL_TELEMETRY: RuntimeTelemetry = {
  virtualCamActive: false,
  virtualCamBackend: "fisheye-vcam",
  virtualCamDevice: "Fisheye Lens Camera",
  recordingActive: false,
  recordingPath: "",
  recordingSeconds: 0,
  targetFps: 30,
  actualFps: 0,
  framesSent: 0,
  framesDropped: 0,
  lastFrameLatencyMs: 0,
  canvasWidth: 1920,
  canvasHeight: 1080,
  lastError: "",
};

const CROP_ASPECT_MAP: Record<Exclude<CropMode, "source">, number> = {
  "9:16": 0.5625,
  "3:4": 0.75,
  "1:1": 1.0,
};

function computeSourceAspect(width: number, height: number, rotateDeg: number): number {
  if (width <= 0 || height <= 0) return 0.5625;
  const swapped = rotateDeg === 90 || rotateDeg === 270;
  const ratio = swapped ? height / width : width / height;
  return Number(ratio.toFixed(4));
}

const PERSIST_DEBOUNCE_MS = 350;
let persistDebounceTimer: number | null = null;
let lastPersistedSnapshotJson = "";
let telemetryPollInFlight = false;
// 单调递增操作代号：防止停止/启动推流期间在途的 1Hz pollTelemetry 旧响应回写并复活虚拟摄像头状态
let vcamOpSeq = 0;

function resolveEffectivePixelFormat(
  backend: VirtualCamBackend,
  transparent: boolean
): "nv12" | "rgba" {
  if (backend === "unity-capture") return "rgba";
  if (backend === "obs-sharedmem") return "nv12";
  // 应用专属 Fisheye Lens Camera 同时原生支持 NV12 与 RGBA：仅透明模式下发 RGBA，常态下发高效 NV12
  return transparent ? "rgba" : "nv12";
}

function cleanErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  return raw.replace(/^Error:\s*/i, "").trim() || "未知错误";
}

function extractPersistedSettings(state: StudioState): AppSettings {
  return {
    version: 2,
    activePresetId: state.activePresetId,
    params: { ...state.params },
    videoConfig: { ...state.videoConfig },
    captureConfig: { ...state.captureConfig },
    encoderConfig: { ...state.encoderConfig },
    virtualCamBackend: state.virtualCamBackend,
    themeMode: state.themeMode,
    presetDockOpen: state.presetDockOpen,
    hudVisible: state.hudVisible,
    compareMode: state.compareMode,
    compareSplit: state.compareSplit,
    selectedCameraId: state.selectedCameraId,
    selectedCameraLabel: state.selectedCameraLabel,
  };
}

export const useStudioStore = create<StudioState>((set, get) => ({
  params: { ...DEFAULT_FISHEYE_PARAMS },
  videoConfig: { ...DEFAULT_VIDEO_CONFIG },
  captureConfig: { ...DEFAULT_CAPTURE_CONFIG },
  encoderConfig: { ...DEFAULT_ENCODER_CONFIG },
  virtualCamBackend: "fisheye-vcam",

  sourceKind: "testcard",
  sourceLabel: "校准网格 1080×1920",
  sourceNativeWidth: 1080,
  sourceNativeHeight: 1920,

  presets: [],
  activePresetId: "builtin-clipon-cateye",
  capabilities: null,
  telemetry: INITIAL_TELEMETRY,
  vcamTransitioning: false,
  vcamPreflightOpen: false,
  vcamPreflight: null,
  vcamAuthorizing: false,
  vcamAuthError: "",

  presetDockOpen: true,
  presetManagerOpen: false,
  presetManagerTab: "edit",
  presetManagerTargetId: null,

  hudVisible: true,
  compareMode: false,
  compareSplit: 0.5,
  fpsHistory: Array.from({ length: FPS_HISTORY_LEN }, () => DEFAULT_VIDEO_CONFIG.fps),
  shutterCount: 0,
  lastSnapshotPath: "",

  themeMode: INITIAL_THEME_MODE,
  resolvedTheme: INITIAL_RESOLVED_THEME,

  settingsOpen: false,
  shaderModalOpen: false,
  shaderPreviewText: "",
  statusBanner: "",

  settingsHydrated: false,
  selectedCameraId: "",
  selectedCameraLabel: "",

  setThemeMode: (mode) => {
    const prevResolved = get().resolvedTheme;
    saveThemeMode(mode);
    const resolved = resolveThemeMode(mode);
    const label =
      mode === "system"
        ? `已切换为跟随系统主题（当前：${resolved === "dark" ? "暗色" : "亮色"}）`
        : resolved === "dark"
          ? "已切换至暗色导播台主题"
          : "已切换至亮色导播台主题";

    const commitState = () => {
      set({
        themeMode: mode,
        resolvedTheme: resolved,
        statusBanner: label,
      });
    };

    // 若实际生效色板未变（例如当前暗色切换至「跟随系统」且系统亦为暗色），无需触发全屏过渡
    if (resolved === prevResolved) {
      commitState();
      return;
    }

    runThemeTransition(resolved, commitState, {
      animate: true,
      onSettled: () => {
        void windowControls.syncThemeBackground(resolved);
      },
    });
  },

  toggleTheme: () => {
    const next: ThemeMode = get().resolvedTheme === "dark" ? "light" : "dark";
    get().setThemeMode(next);
  },

  syncSystemTheme: () => {
    const { themeMode, resolvedTheme } = get();
    if (themeMode !== "system") return;
    const next = resolveThemeMode("system");
    if (next === resolvedTheme) return;
    runThemeTransition(
      next,
      () => {
        set({ resolvedTheme: next });
      },
      {
        animate: true,
        onSettled: () => {
          void windowControls.syncThemeBackground(next);
        },
      }
    );
  },

  bootstrap: async () => {
    try {
      const [caps, presets, saved] = await Promise.all([
        backendApi.getCapabilities(),
        backendApi.listPresets(),
        backendApi.loadSettings().catch(() => null),
      ]);
      if (caps.frameStreamWsUrl || caps.frameStreamHttp || caps.frameStreamBridgeUrl) {
        globalFrameStreamer.configure(
          caps.frameStreamWsUrl,
          caps.frameStreamHttp,
          caps.frameStreamToken,
          caps.frameStreamBridgeUrl || ""
        );
      }

      const restoredThemeMode: ThemeMode = saved?.themeMode || get().themeMode;
      const restoredResolvedTheme = resolveThemeMode(restoredThemeMode);
      saveThemeMode(restoredThemeMode);
      applyThemeToDocument(restoredResolvedTheme);
      void windowControls.syncThemeBackground(restoredResolvedTheme);

      if (saved?.selectedCameraLabel) {
        savePreferredCameraLabel(saved.selectedCameraLabel);
      }

      set((state) => {
        const nextParams = saved
          ? { ...DEFAULT_FISHEYE_PARAMS, ...saved.params }
          : state.params;
        const nextVideoConfig = saved
          ? { ...DEFAULT_VIDEO_CONFIG, ...saved.videoConfig }
          : state.videoConfig;
        const nextCaptureConfig = saved
          ? { ...DEFAULT_CAPTURE_CONFIG, ...saved.captureConfig }
          : state.captureConfig;
        const baseEncoderConfig = saved
          ? { ...DEFAULT_ENCODER_CONFIG, ...saved.encoderConfig }
          : state.encoderConfig;
        const resolvedEncoder =
          caps.availableEncoders.length > 0 &&
          !caps.availableEncoders.includes(baseEncoderConfig.encoder)
            ? caps.availableEncoders[0]
            : baseEncoderConfig.encoder;
        const candidatePresetId = saved?.activePresetId || state.activePresetId;
        const hasActive = presets.some((p) => p.id === candidatePresetId);
        const targetFps = nextVideoConfig.fps || 30;

        return {
          capabilities: caps,
          presets,
          activePresetId: hasActive
            ? candidatePresetId
            : presets[0]?.id || candidatePresetId,
          params: nextParams,
          videoConfig: nextVideoConfig,
          captureConfig: nextCaptureConfig,
          encoderConfig: {
            ...baseEncoderConfig,
            encoder: resolvedEncoder,
          },
          virtualCamBackend: saved?.virtualCamBackend || state.virtualCamBackend,
          themeMode: restoredThemeMode,
          resolvedTheme: restoredResolvedTheme,
          presetDockOpen:
            saved !== null ? saved.presetDockOpen : state.presetDockOpen,
          hudVisible: saved !== null ? saved.hudVisible : state.hudVisible,
          compareMode: saved !== null ? saved.compareMode : state.compareMode,
          compareSplit: saved !== null ? saved.compareSplit : state.compareSplit,
          selectedCameraId: saved?.selectedCameraId || state.selectedCameraId,
          selectedCameraLabel: saved?.selectedCameraLabel || state.selectedCameraLabel,
          fpsHistory: Array.from({ length: FPS_HISTORY_LEN }, () => targetFps),
          telemetry: {
            ...state.telemetry,
            targetFps,
            canvasWidth: nextVideoConfig.canvasWidth,
            canvasHeight: nextVideoConfig.canvasHeight,
          },
          settingsHydrated: true,
        };
      });

      const hydratedState = get();
      lastPersistedSnapshotJson = JSON.stringify(extractPersistedSettings(hydratedState));
      void backendApi.updateVideoConfig(hydratedState.videoConfig).catch(() => {});
    } catch (err) {
      set({
        settingsHydrated: true,
        statusBanner: `初始化后端能力探测失败: ${String(err)}`,
      });
    }
  },

  setSelectedCamera: (id, label) => {
    set({
      selectedCameraId: id || "",
      selectedCameraLabel: label || "",
    });
  },

  flushPersistSettings: async () => {
    const state = get();
    if (!state.settingsHydrated) return;
    if (persistDebounceTimer !== null) {
      window.clearTimeout(persistDebounceTimer);
      persistDebounceTimer = null;
    }
    const snapshot = extractPersistedSettings(state);
    const json = JSON.stringify(snapshot);
    if (json === lastPersistedSnapshotJson) return;
    lastPersistedSnapshotJson = json;
    try {
      await backendApi.saveSettings(snapshot);
    } catch {
      // 兜底使用 sendBeacon 保底落盘
      backendApi.sendSettingsBeacon(snapshot);
    }
  },

  flushPersistSettingsBeacon: () => {
    const state = get();
    if (!state.settingsHydrated) return;
    if (persistDebounceTimer !== null) {
      window.clearTimeout(persistDebounceTimer);
      persistDebounceTimer = null;
    }
    const snapshot = extractPersistedSettings(state);
    lastPersistedSnapshotJson = JSON.stringify(snapshot);
    backendApi.sendSettingsBeacon(snapshot);
  },

  refreshVideoDevices: async () => {
    try {
      const snap = await backendApi.probeVideoDevices();
      const prevCaps = get().capabilities;
      if (prevCaps) {
        const prevSig = JSON.stringify([prevCaps.directShowDevices, prevCaps.virtualCamDrivers]);
        const nextSig = JSON.stringify([snap.directShowDevices, snap.virtualCamDrivers]);
        if (prevSig !== nextSig) {
          set({
            capabilities: {
              ...prevCaps,
              directShowDevices: snap.directShowDevices,
              virtualCamDrivers: snap.virtualCamDrivers,
            },
          });
        }
      }
      return snap;
    } catch {
      return null;
    }
  },

  setParam: (key, value) => {
    set((state) => {
      const next = { ...state.params, [key]: value };
      if (key === "transparent") {
        const nextBackend: VirtualCamBackend =
          value === true && state.virtualCamBackend === "obs-sharedmem"
            ? "fisheye-vcam"
            : state.virtualCamBackend;
        const nextFmt = resolveEffectivePixelFormat(nextBackend, Boolean(value));
        return {
          params: next,
          virtualCamBackend: nextBackend,
          videoConfig: { ...state.videoConfig, pixelFormat: nextFmt },
        };
      }
      return { params: next };
    });
  },

  setRimStyle: (style) => {
    set((state) => {
      if (state.params.rimStyle === style) {
        return state;
      }
      const meta = RIM_STYLE_META_MAP[style];
      return {
        params: {
          ...state.params,
          rimStyle: style,
          rimIntensity: meta.defaultIntensity,
          rimWidth: meta.defaultWidth,
          rimHue: 0,
          rimSpeed: meta.defaultSpeed,
        },
        statusBanner: `已切换镜圈边缘特效：${meta.label} · ${meta.tagline}`,
      };
    });
  },

  setRotateDeg: (deg) => {
    set((state) => {
      const nextAspect =
        state.params.cropMode === "source"
          ? computeSourceAspect(state.sourceNativeWidth, state.sourceNativeHeight, deg)
          : state.params.srcAspect;
      return {
        params: {
          ...state.params,
          rotateDeg: deg,
          srcAspect: nextAspect,
        },
        statusBanner: `已切换源画面旋转角度：${deg}°`,
      };
    });
  },

  setCropMode: (cropMode) => {
    set((state) => {
      const nextAspect =
        cropMode === "source"
          ? computeSourceAspect(
              state.sourceNativeWidth,
              state.sourceNativeHeight,
              state.params.rotateDeg
            )
          : CROP_ASPECT_MAP[cropMode];
      return {
        params: {
          ...state.params,
          cropMode,
          srcAspect: nextAspect,
        },
      };
    });
  },

  resetParams: () => {
    set({
      params: { ...DEFAULT_FISHEYE_PARAMS },
      activePresetId: "builtin-clipon-cateye",
      statusBanner: "已恢复默认抖音外置大猫眼鱼眼参数",
    });
  },

  revertToActivePreset: () => {
    const { presets, activePresetId } = get();
    const active = presets.find((p) => p.id === activePresetId);
    const nextParams: FisheyeParams = active
      ? { ...DEFAULT_FISHEYE_PARAMS, ...active.params }
      : { ...DEFAULT_FISHEYE_PARAMS };
    const needsRgba = nextParams.transparent;
    set((state) => {
      const nextBackend: VirtualCamBackend =
        needsRgba && state.virtualCamBackend === "obs-sharedmem"
          ? "fisheye-vcam"
          : state.virtualCamBackend;
      const nextFmt = resolveEffectivePixelFormat(nextBackend, needsRgba);
      return {
        params: nextParams,
        virtualCamBackend: nextBackend,
        videoConfig:
          state.videoConfig.pixelFormat !== nextFmt
            ? { ...state.videoConfig, pixelFormat: nextFmt }
            : state.videoConfig,
        statusBanner: active
          ? `已还原预设「${active.name}」原始参数`
          : "已恢复默认鱼眼小圆镜参数",
      };
    });
  },

  resetParamKeys: (keys, target, groupLabel) => {
    if (keys.length === 0) return;
    set((state) => {
      const active = state.presets.find((p) => p.id === state.activePresetId);
      const source: FisheyeParams =
        target === "preset" && active
          ? { ...DEFAULT_FISHEYE_PARAMS, ...active.params }
          : DEFAULT_FISHEYE_PARAMS;
      const next = { ...state.params };
      const mutableNext = next as Record<keyof FisheyeParams, FisheyeParams[keyof FisheyeParams]>;
      for (const key of keys) {
        mutableNext[key] = source[key];
      }
      const needsRgba = keys.includes("transparent") && next.transparent;
      const scopeName = groupLabel ? `「${groupLabel}」` : "所选参数";
      const actionText =
        target === "preset" && active
          ? `已还原${scopeName}至预设「${active.name}」基准值`
          : `已恢复${scopeName}为出厂默认值`;
      const nextBackend: VirtualCamBackend =
        needsRgba && state.virtualCamBackend === "obs-sharedmem"
          ? "fisheye-vcam"
          : state.virtualCamBackend;
      const nextFmt = resolveEffectivePixelFormat(nextBackend, next.transparent);
      return {
        params: next,
        virtualCamBackend: nextBackend,
        videoConfig:
          keys.includes("transparent") && state.videoConfig.pixelFormat !== nextFmt
            ? { ...state.videoConfig, pixelFormat: nextFmt }
            : state.videoConfig,
        statusBanner: actionText,
      };
    });
  },

  applyPreset: (presetId) => {
    const found = get().presets.find((p) => p.id === presetId);
    if (!found) return;
    set((state) => {
      const nextParams: FisheyeParams = {
        ...DEFAULT_FISHEYE_PARAMS,
        ...found.params,
      };
      const needsRgba = nextParams.transparent;
      const nextBackend: VirtualCamBackend =
        needsRgba && state.virtualCamBackend === "obs-sharedmem"
          ? "fisheye-vcam"
          : state.virtualCamBackend;
      const nextFmt = resolveEffectivePixelFormat(nextBackend, needsRgba);
      return {
        activePresetId: found.id,
        params: nextParams,
        virtualCamBackend: nextBackend,
        videoConfig:
          state.videoConfig.pixelFormat !== nextFmt
            ? { ...state.videoConfig, pixelFormat: nextFmt }
            : state.videoConfig,
        statusBanner: `已加载预设：${found.name}`,
      };
    });
  },

  saveCurrentAsPreset: async (name) => {
    await get().createPreset({
      name,
      description: "用户自定义调参预设",
      category: "custom",
      tags: ["自定义"],
    });
  },

  createPreset: async (input) => {
    try {
      const saved = await backendApi.savePreset(
        input.name,
        input.description,
        input.category,
        input.tags,
        input.params || get().params
      );
      if (input.favorite) {
        const nextList = await backendApi.toggleFavoritePreset(saved.id);
        const favored = nextList.find((p) => p.id === saved.id) || { ...saved, favorite: true };
        set({
          presets: nextList,
          activePresetId: favored.id,
          params: { ...DEFAULT_FISHEYE_PARAMS, ...favored.params },
          statusBanner: `已保存并收藏新预设：${favored.name}`,
        });
        return favored;
      }
      set((state) => ({
        presets: [...state.presets, saved],
        activePresetId: saved.id,
        params: { ...DEFAULT_FISHEYE_PARAMS, ...saved.params },
        statusBanner: `已保存新预设：${saved.name}`,
      }));
      return saved;
    } catch (err) {
      set({ statusBanner: `保存预设失败: ${String(err)}` });
      return null;
    }
  },

  updateExistingPreset: async (id, input) => {
    try {
      const updated = await backendApi.updatePreset(
        id,
        input.name,
        input.description,
        input.category,
        input.tags,
        input.params
      );
      set((state) => ({
        presets: state.presets.map((p) => (p.id === id ? updated : p)),
        params:
          state.activePresetId === id
            ? { ...DEFAULT_FISHEYE_PARAMS, ...updated.params }
            : state.params,
        statusBanner: `已更新预设：${updated.name}`,
      }));
      return updated;
    } catch (err) {
      set({ statusBanner: `更新预设失败: ${String(err)}` });
      return null;
    }
  },

  overwriteActivePreset: async () => {
    const { presets, activePresetId, params } = get();
    const active = presets.find((p) => p.id === activePresetId);
    if (!active || active.builtIn) return;
    await get().updateExistingPreset(active.id, {
      name: active.name,
      description: active.description,
      category: active.category,
      tags: active.tags,
      params: { ...params },
    });
  },

  duplicatePresetById: async (id) => {
    try {
      const cloned = await backendApi.duplicatePreset(id);
      set((state) => ({
        presets: [...state.presets, cloned],
        activePresetId: cloned.id,
        params: { ...DEFAULT_FISHEYE_PARAMS, ...cloned.params },
        statusBanner: `已克隆预设副本：${cloned.name}`,
      }));
      return cloned;
    } catch (err) {
      set({ statusBanner: `克隆预设失败: ${String(err)}` });
      return null;
    }
  },

  toggleFavoriteById: async (id) => {
    try {
      const nextList = await backendApi.toggleFavoritePreset(id);
      const target = nextList.find((p) => p.id === id);
      set({
        presets: nextList,
        statusBanner: target
          ? target.favorite
            ? `已收藏预设：${target.name}`
            : `已取消收藏：${target.name}`
          : "已更新收藏状态",
      });
    } catch (err) {
      set({ statusBanner: `切换收藏失败: ${String(err)}` });
    }
  },

  deletePresetById: async (id) => {
    const target = get().presets.find((p) => p.id === id);
    if (!target || target.builtIn) return;
    try {
      await backendApi.deletePreset(id);
      set((state) => {
        const remaining = state.presets.filter((p) => p.id !== id);
        const fallback = remaining[0];
        const wasActive = state.activePresetId === id;
        return {
          presets: remaining,
          activePresetId: wasActive
            ? fallback?.id || "builtin-clipon-cateye"
            : state.activePresetId,
          params:
            wasActive && fallback
              ? { ...DEFAULT_FISHEYE_PARAMS, ...fallback.params }
              : state.params,
          presetManagerTargetId:
            state.presetManagerTargetId === id ? null : state.presetManagerTargetId,
          statusBanner: `已删除自定义预设：${target.name}`,
        };
      });
    } catch (err) {
      set({ statusBanner: `删除预设失败: ${String(err)}` });
    }
  },

  exportPresetsAsJson: async (ids = []) => {
    return backendApi.exportPresetsJson(ids);
  },

  importPresetsFromJson: async (rawJson) => {
    const prevIds = new Set(get().presets.map((p) => p.id));
    const nextList = await backendApi.importPresetsJson(rawJson);
    const newlyAdded = nextList.filter((p) => !prevIds.has(p.id));
    const firstNew = newlyAdded[0];
    set((state) => ({
      presets: nextList,
      activePresetId: firstNew ? firstNew.id : state.activePresetId,
      params: firstNew ? { ...DEFAULT_FISHEYE_PARAMS, ...firstNew.params } : state.params,
      statusBanner: `已成功导入 ${newlyAdded.length || 1} 个光学预设`,
    }));
    return nextList;
  },

  togglePresetDock: () => {
    set((state) => ({ presetDockOpen: !state.presetDockOpen }));
  },

  openPresetManager: (tab = "edit", targetId = null) => {
    set({
      presetManagerOpen: true,
      presetManagerTab: tab,
      presetManagerTargetId: targetId,
    });
  },

  setPresetManagerOpen: (open) => set({ presetManagerOpen: open }),

  setSourceMeta: (kind, label, width, height) => {
    set((state) => {
      const keepCrop = state.params.cropMode !== "source";
      const nextAspect = !keepCrop
        ? computeSourceAspect(width, height, state.params.rotateDeg)
        : state.params.srcAspect;
      return {
        sourceKind: kind,
        sourceLabel: label,
        sourceNativeWidth: width,
        sourceNativeHeight: height,
        params: { ...state.params, srcAspect: nextAspect },
      };
    });
  },

  setVideoConfig: async (patch) => {
    const prev = get().videoConfig;
    const next = { ...prev, ...patch };
    const needBackendSync =
      prev.canvasWidth !== next.canvasWidth ||
      prev.canvasHeight !== next.canvasHeight ||
      prev.fps !== next.fps ||
      prev.pixelFormat !== next.pixelFormat;
    set((state) => ({
      videoConfig: next,
      fpsHistory:
        patch.fps && !state.telemetry.virtualCamActive && !state.telemetry.recordingActive
          ? [...state.fpsHistory.slice(-(FPS_HISTORY_LEN - 1)), patch.fps]
          : state.fpsHistory,
    }));
    if (!needBackendSync) return;
    try {
      await backendApi.updateVideoConfig(next);
    } catch (err) {
      set({ statusBanner: `更新输出分辨率/帧率失败: ${String(err)}` });
    }
  },

  setCaptureConfig: (patch) => {
    set((state) => ({ captureConfig: { ...state.captureConfig, ...patch } }));
  },

  setEncoderConfig: (patch) => {
    set((state) => ({ encoderConfig: { ...state.encoderConfig, ...patch } }));
  },

  setVirtualCamBackend: (backend) => {
    const prevState = get();
    const nextFmt = resolveEffectivePixelFormat(backend, prevState.params.transparent);
    const nextVideoCfg: VideoOutputConfig = {
      ...prevState.videoConfig,
      pixelFormat: nextFmt,
    };
    const shouldHotSwitch =
      prevState.telemetry.virtualCamActive &&
      prevState.virtualCamBackend !== backend &&
      !prevState.vcamTransitioning;

    set({
      virtualCamBackend: backend,
      videoConfig: nextVideoCfg,
    });

    if (!shouldHotSwitch) return;

    if (!isWailsDesktop()) {
      const deviceLabel =
        backend === "fisheye-vcam"
          ? "Fisheye Lens Camera (预览模拟)"
          : backend === "unity-capture"
            ? "Unity Video Capture (预览模拟)"
            : "OBS Virtual Camera (预览模拟)";
      set((state) => ({
        telemetry: {
          ...state.telemetry,
          virtualCamBackend: backend,
          virtualCamDevice: deviceLabel,
        },
        statusBanner: `已无缝切换虚拟摄像头后端：${deviceLabel}`,
      }));
      return;
    }

    // 推流中切换虚拟摄像头后端：自动执行无竞态热切换（停止旧后端 -> 启动新后端）
    const opSeq = ++vcamOpSeq;
    set({ vcamTransitioning: true, statusBanner: "正在热切换虚拟摄像头后端..." });
    void (async () => {
      try {
        if (!get().telemetry.recordingActive) {
          globalFrameStreamer.setActive(false);
        }
        await Promise.race([
          backendApi.stopVirtualCam(),
          new Promise<void>((resolve) => window.setTimeout(resolve, 4000)),
        ]);
        if (opSeq !== vcamOpSeq) return;
        const nextTel = await backendApi.startVirtualCam(backend, nextVideoCfg);
        if (opSeq !== vcamOpSeq) return;
        globalFrameStreamer.setActive(Boolean(nextTel.virtualCamActive || nextTel.recordingActive));
        set({
          telemetry: nextTel,
          statusBanner: `已热切换虚拟摄像头至：${nextTel.virtualCamDevice}`,
        });
        void get().refreshVideoDevices();
      } catch (err) {
        if (opSeq === vcamOpSeq) {
          set((state) => ({
            telemetry: { ...state.telemetry, virtualCamActive: false, actualFps: 0 },
            statusBanner: `切换虚拟摄像头后端失败: ${String(err)}`,
          }));
        }
      } finally {
        if (opSeq === vcamOpSeq) {
          set({ vcamTransitioning: false });
        }
      }
    })();
  },

  toggleHud: () => {
    set((state) => {
      const next = !state.hudVisible;
      return {
        hudVisible: next,
        statusBanner: next ? "已开启导演安全框 HUD 辅助标尺" : "已隐藏导演安全框 HUD",
      };
    });
  },

  toggleCompareMode: () => {
    set((state) => {
      const next = !state.compareMode;
      return {
        compareMode: next,
        statusBanner: next
          ? "已开启 A/B 原画分屏对比 · 拖动舞台分割线实时擦除预览"
          : "已退出 A/B 原画分屏对比",
      };
    });
  },

  setCompareSplit: (v) => {
    const clamped = Math.min(0.9, Math.max(0.1, Number(v.toFixed(3))));
    set({ compareSplit: clamped });
  },

  recordSnapshot: (path) => {
    set((state) => ({
      shutterCount: state.shutterCount + 1,
      lastSnapshotPath: path,
      statusBanner: `高清快照已保存：${path}`,
    }));
  },

  closeVcamPreflight: () => {
    if (get().vcamAuthorizing) return;
    set({
      vcamPreflightOpen: false,
      vcamAuthError: "",
    });
  },

  requestDriverPermission: async (backend, dllPath = "") => {
    const updated = await backendApi.requestDriverPermission(backend, dllPath);
    const prevCaps = get().capabilities;
    if (prevCaps) {
      const nextDrivers = prevCaps.virtualCamDrivers.some((d) => d.backend === updated.backend)
        ? prevCaps.virtualCamDrivers.map((d) => (d.backend === updated.backend ? updated : d))
        : [...prevCaps.virtualCamDrivers, updated];
      set({
        capabilities: {
          ...prevCaps,
          virtualCamDrivers: nextDrivers,
        },
      });
    }
    void get().refreshVideoDevices();
    return updated;
  },

  startVirtualCamDirect: async (targetBackend, opts) => {
    const state = get();
    if (state.vcamTransitioning || state.vcamAuthorizing) return;

    if (!isWailsDesktop()) {
      const optimalFmt = resolveEffectivePixelFormat(targetBackend, state.params.transparent);
      const effectiveCfg: VideoOutputConfig =
        state.videoConfig.pixelFormat !== optimalFmt
          ? { ...state.videoConfig, pixelFormat: optimalFmt }
          : state.videoConfig;
      const deviceLabel =
        targetBackend === "fisheye-vcam"
          ? "Fisheye Lens Camera (预览模拟)"
          : targetBackend === "unity-capture"
            ? "Unity Video Capture (预览模拟)"
            : "OBS Virtual Camera (预览模拟)";
      set((s) => ({
        virtualCamBackend: targetBackend,
        videoConfig: effectiveCfg,
        vcamPreflightOpen: false,
        vcamAuthError: "",
        telemetry: {
          ...s.telemetry,
          virtualCamActive: true,
          virtualCamBackend: targetBackend,
          virtualCamDevice: deviceLabel,
          targetFps: effectiveCfg.fps,
          actualFps: effectiveCfg.fps,
          canvasWidth: effectiveCfg.canvasWidth,
          canvasHeight: effectiveCfg.canvasHeight,
        },
        statusBanner: `${opts?.statusPrefix ? `${opts.statusPrefix} · ` : ""}浏览器预览模拟推流已开启 (${deviceLabel} · ${effectiveCfg.canvasWidth}×${effectiveCfg.canvasHeight}@${effectiveCfg.fps}fps)`,
      }));
      triggerFirstLiveConfetti(get().resolvedTheme);
      return;
    }

    const opSeq = ++vcamOpSeq;
    set({
      vcamTransitioning: true,
      vcamPreflightOpen: false,
      vcamAuthError: "",
    });

    try {
      const { videoConfig, params } = get();
      const optimalFmt = resolveEffectivePixelFormat(targetBackend, params.transparent);
      const effectiveCfg: VideoOutputConfig =
        videoConfig.pixelFormat !== optimalFmt
          ? { ...videoConfig, pixelFormat: optimalFmt }
          : videoConfig;

      if (targetBackend !== get().virtualCamBackend || effectiveCfg !== videoConfig) {
        set({
          virtualCamBackend: targetBackend,
          videoConfig: effectiveCfg,
        });
      }

      const nextTel = await backendApi.startVirtualCam(targetBackend, effectiveCfg);
      if (opSeq !== vcamOpSeq) {
        return;
      }
      globalFrameStreamer.setActive(Boolean(nextTel.virtualCamActive || nextTel.recordingActive));

      const spec = `${effectiveCfg.canvasWidth}×${effectiveCfg.canvasHeight}@${effectiveCfg.fps}fps`;
      let banner = `虚拟摄像头已启动 (${nextTel.virtualCamDevice} · ${spec})`;
      if (opts?.statusPrefix) {
        banner = `${opts.statusPrefix} (${nextTel.virtualCamDevice} · ${spec})`;
      } else if (opts?.userModeFallback) {
        banner = `已按当前用户权限推流 (${nextTel.virtualCamDevice} · ${spec} · 管理员模式直播伴侣如需识别请升级系统级授权)`;
      } else if (targetBackend === "fisheye-vcam") {
        banner = `系统级权限已就绪 · 首要推送至 ${nextTel.virtualCamDevice} (${spec})`;
      }

      set({
        telemetry: nextTel,
        statusBanner: banner,
      });
      if (nextTel.virtualCamActive) {
        triggerFirstLiveConfetti(get().resolvedTheme);
      }
      void get().refreshVideoDevices();
    } catch (err) {
      if (opSeq === vcamOpSeq) {
        const cur = get().telemetry;
        globalFrameStreamer.setActive(Boolean(cur.virtualCamActive || cur.recordingActive));
        set({ statusBanner: `虚拟摄像头启动失败: ${cleanErrorMessage(err)}` });
      }
    } finally {
      if (opSeq === vcamOpSeq) {
        set({ vcamTransitioning: false });
      }
    }
  },

  authorizeAndStartVirtualCam: async (targetBackend = "fisheye-vcam") => {
    const state = get();
    if (state.vcamAuthorizing || state.vcamTransitioning) return;

    const dllPath =
      targetBackend === "fisheye-vcam"
        ? state.vcamPreflight?.dllPath ||
          state.capabilities?.virtualCamDrivers.find((d) => d.backend === "fisheye-vcam")?.dllPath ||
          ""
        : state.capabilities?.virtualCamDrivers.find((d) => d.backend === targetBackend)?.dllPath ||
          "";

    set({
      vcamAuthorizing: true,
      vcamAuthError: "",
      statusBanner: "正在申请 Windows 管理员系统级驱动权限，请在 UAC 弹窗中确认...",
    });

    try {
      await get().requestDriverPermission(targetBackend, dllPath);
      set({
        vcamAuthorizing: false,
        vcamPreflightOpen: false,
        vcamAuthError: "",
      });
      await get().startVirtualCamDirect(targetBackend, {
        statusPrefix: "系统级管理员权限已授权 · 首要推送至",
      });
    } catch (err) {
      const msg = cleanErrorMessage(err);
      const isCancelled = /取消|cancel/i.test(msg);
      const refreshedPreflight = await backendApi
        .preflightVirtualCamStart(get().virtualCamBackend)
        .catch(() => get().vcamPreflight);
      set({
        vcamAuthorizing: false,
        vcamPreflight: refreshedPreflight,
        vcamAuthError: isCancelled
          ? "您取消了 Windows 管理员授权，可再次点击申请，或使用下方「仅当前用户权限推流」暂行测试。"
          : msg,
        statusBanner: isCancelled
          ? "已取消虚拟摄像头管理员授权"
          : `虚拟摄像头系统级权限申请失败: ${msg}`,
      });
    }
  },

  toggleVirtualCam: async () => {
    const { telemetry, virtualCamBackend, videoConfig, params, vcamTransitioning, vcamAuthorizing } =
      get();
    if (vcamTransitioning || vcamAuthorizing) return;

    if (!isWailsDesktop()) {
      if (telemetry.virtualCamActive) {
        set((state) => ({
          telemetry: { ...state.telemetry, virtualCamActive: false, actualFps: 0 },
          statusBanner: "虚拟摄像头预览模拟推流已停止",
        }));
      } else {
        const preflight = await backendApi.preflightVirtualCamStart(virtualCamBackend);
        if (preflight.shouldSwitchPrimary) {
          set({
            vcamPreflightOpen: true,
            vcamPreflight: preflight,
            vcamAuthError: "",
          });
          return;
        }
        await get().startVirtualCamDirect("fisheye-vcam");
      }
      return;
    }

    if (telemetry.virtualCamActive) {
      const opSeq = ++vcamOpSeq;
      set({ vcamTransitioning: true });
      try {
        // 关键修复：先同步截断前端推流器与渲染节拍，再请求后端关闭共享内存，确保停止操作毫秒级响应、绝不卡死
        if (!telemetry.recordingActive) {
          globalFrameStreamer.setActive(false);
        }
        set((state) => ({
          telemetry: {
            ...state.telemetry,
            virtualCamActive: false,
            actualFps: state.telemetry.recordingActive ? state.telemetry.actualFps : 0,
            lastError: "",
          },
          statusBanner: "正在停止虚拟摄像头推流...",
        }));
        await Promise.race([
          backendApi.stopVirtualCam(),
          new Promise<void>((resolve) => window.setTimeout(resolve, 4000)),
        ]);
        if (opSeq === vcamOpSeq) {
          set((state) => ({
            telemetry: {
              ...state.telemetry,
              virtualCamActive: false,
              actualFps: state.telemetry.recordingActive ? state.telemetry.actualFps : 0,
              lastError: "",
            },
            statusBanner: "虚拟摄像头已停止推流",
          }));
        }
        void get().refreshVideoDevices();
      } catch (err) {
        if (opSeq === vcamOpSeq) {
          const cur = get().telemetry;
          globalFrameStreamer.setActive(Boolean(cur.virtualCamActive || cur.recordingActive));
          set({ statusBanner: `停止虚拟摄像头失败: ${cleanErrorMessage(err)}` });
        }
      } finally {
        if (opSeq === vcamOpSeq) {
          set({ vcamTransitioning: false });
        }
      }
      return;
    }

    // 开启推流前：实时执行首选虚拟摄像头通道校验与系统级权限诊断
    const opSeq = ++vcamOpSeq;
    set({
      vcamTransitioning: true,
      statusBanner: "正在校验首选虚拟摄像头与系统级权限...",
    });

    try {
      const preflight = await backendApi.preflightVirtualCamStart(virtualCamBackend);
      if (opSeq !== vcamOpSeq) return;

      const prevCaps = get().capabilities;
      if (prevCaps && preflight.drivers.length > 0) {
        set({
          capabilities: {
            ...prevCaps,
            virtualCamDrivers: preflight.drivers,
          },
        });
      }

      // 情况 1：首选 Fisheye Lens Camera 尚未获得 HKLM 系统级管理员权限 -> 弹出权限申请弹窗引导 UAC 授权
      if (preflight.needsPermission) {
        set({
          vcamTransitioning: false,
          vcamPreflightOpen: true,
          vcamPreflight: preflight,
          vcamAuthError: "",
          statusBanner: "需要申请管理员系统级权限，确保优先推送至 Fisheye Lens Camera",
        });
        return;
      }

      // 情况 2：当前指向兼容备用驱动（OBS / Unity），但首要 Fisheye Lens Camera 已完成系统级授权
      if (preflight.shouldSwitchPrimary) {
        if (!preflight.fallbackUnavailable) {
          // 备用驱动可用：弹窗引导确认优先切换至 Fisheye Lens Camera，同时也允许显式保留备用驱动
          set({
            vcamTransitioning: false,
            vcamPreflightOpen: true,
            vcamPreflight: preflight,
            vcamAuthError: "",
            statusBanner: "建议优先切换至应用专属「Fisheye Lens Camera」进行推流",
          });
          return;
        }
        // 备用驱动未注册或正被外部进程占用：自动无缝切回首要 Fisheye Lens Camera 并立即推流
      }

      // 情况 3：系统级权限已就绪且目标明确为首要 Fisheye Lens Camera -> 直接高速启动推流
      const targetBackend: VirtualCamBackend = "fisheye-vcam";
      const optimalFmt = resolveEffectivePixelFormat(targetBackend, params.transparent);
      const effectiveCfg: VideoOutputConfig =
        videoConfig.pixelFormat !== optimalFmt
          ? { ...videoConfig, pixelFormat: optimalFmt }
          : videoConfig;
      if (targetBackend !== get().virtualCamBackend || effectiveCfg !== videoConfig) {
        set({
          virtualCamBackend: targetBackend,
          videoConfig: effectiveCfg,
        });
      }

      const nextTel = await backendApi.startVirtualCam(targetBackend, effectiveCfg);
      if (opSeq !== vcamOpSeq) return;
      globalFrameStreamer.setActive(Boolean(nextTel.virtualCamActive || nextTel.recordingActive));

      const spec = `${effectiveCfg.canvasWidth}×${effectiveCfg.canvasHeight}@${effectiveCfg.fps}fps`;
      set({
        telemetry: nextTel,
        statusBanner: preflight.fallbackUnavailable
          ? `检测到备用驱动不可用，已自动优先推送至 ${nextTel.virtualCamDevice} (${spec})`
          : `系统级权限已就绪 · 首要推送至 ${nextTel.virtualCamDevice} (${spec})`,
      });
      if (nextTel.virtualCamActive) {
        triggerFirstLiveConfetti(get().resolvedTheme);
      }
      void get().refreshVideoDevices();
    } catch (err) {
      if (opSeq === vcamOpSeq) {
        const cur = get().telemetry;
        globalFrameStreamer.setActive(Boolean(cur.virtualCamActive || cur.recordingActive));
        set({ statusBanner: `虚拟摄像头操作失败: ${cleanErrorMessage(err)}` });
      }
    } finally {
      if (opSeq === vcamOpSeq) {
        set({ vcamTransitioning: false });
      }
    }
  },

  toggleRecording: async () => {
    const { telemetry, videoConfig, encoderConfig } = get();

    if (!isWailsDesktop()) {
      if (telemetry.recordingActive) {
        const savedPath =
          telemetry.recordingPath || `recordings/preview.${encoderConfig.container}`;
        set((state) => ({
          telemetry: { ...state.telemetry, recordingActive: false, recordingSeconds: 0 },
          statusBanner: `浏览器预览模拟录制已结束 (${savedPath} · 桌面端调用 FFmpeg 硬件编码)`,
        }));
      } else {
        const outPath = `${encoderConfig.outputDir}/fisheye-preview.${encoderConfig.container}`;
        set((state) => ({
          telemetry: {
            ...state.telemetry,
            recordingActive: true,
            recordingPath: outPath,
            recordingSeconds: 0,
          },
          statusBanner: `浏览器预览模拟录制中 (${encoderConfig.encoder} · 桌面端直连 FFmpeg 管道)`,
        }));
      }
      return;
    }

    const opSeq = ++vcamOpSeq;
    try {
      if (telemetry.recordingActive) {
        if (!telemetry.virtualCamActive) {
          globalFrameStreamer.setActive(false);
        }
        const savedPath = await backendApi.stopRecording();
        if (opSeq === vcamOpSeq) {
          set((state) => ({
            telemetry: { ...state.telemetry, recordingActive: false, recordingSeconds: 0 },
            statusBanner: `录制已保存至: ${savedPath}`,
          }));
        }
      } else {
        const outPath = await backendApi.startRecording(videoConfig, encoderConfig);
        if (opSeq === vcamOpSeq) {
          globalFrameStreamer.setActive(true);
          set((state) => ({
            telemetry: { ...state.telemetry, recordingActive: true, recordingPath: outPath },
            statusBanner: `开始硬件编码录制 (${encoderConfig.encoder}): ${outPath}`,
          }));
        }
      }
    } catch (err) {
      set({ statusBanner: `录制操作失败: ${String(err)}` });
    }
  },

  pollTelemetry: async () => {
    if (!isWailsDesktop()) {
      set((state) => {
        const baselineFps = state.videoConfig.fps || 30;
        const isStreaming = state.telemetry.virtualCamActive || state.telemetry.recordingActive;
        const nextHistory = [...state.fpsHistory, baselineFps].slice(-FPS_HISTORY_LEN);
        return {
          fpsHistory: nextHistory,
          telemetry: isStreaming
            ? {
                ...state.telemetry,
                targetFps: baselineFps,
                actualFps: baselineFps,
                framesSent: state.telemetry.framesSent + baselineFps,
                lastFrameLatencyMs: 0.45,
                recordingSeconds: state.telemetry.recordingActive
                  ? state.telemetry.recordingSeconds + 1
                  : 0,
              }
            : state.telemetry,
        };
      });
      return;
    }

    if (telemetryPollInFlight || get().vcamTransitioning) return;
    telemetryPollInFlight = true;
    const opSeqAtStart = vcamOpSeq;
    try {
      const tel = await backendApi.getTelemetry();
      // 若在轮询期间用户点击了启动/停止推流或录制，直接丢弃过期遥测，严防状态回滚复活
      if (opSeqAtStart !== vcamOpSeq || get().vcamTransitioning) {
        return;
      }
      globalFrameStreamer.setActive(Boolean(tel.virtualCamActive || tel.recordingActive));
      set((state) => {
        const baselineFps = state.videoConfig.fps || 30;
        const sampleFps =
          tel.virtualCamActive || tel.recordingActive
            ? tel.actualFps > 0
              ? tel.actualFps
              : baselineFps
            : baselineFps;
        return {
          telemetry: tel,
          fpsHistory: [...state.fpsHistory, sampleFps].slice(-FPS_HISTORY_LEN),
        };
      });
    } catch {
      // 忽略偶发的遥测轮询失败
    } finally {
      telemetryPollInFlight = false;
    }
  },

  openShaderExporter: async () => {
    try {
      const code = await backendApi.generateOBSShader(get().params);
      set({ shaderPreviewText: code, shaderModalOpen: true });
    } catch (err) {
      set({ statusBanner: `生成 OBS 着色器代码失败: ${String(err)}` });
    }
  },

  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setShaderModalOpen: (open) => set({ shaderModalOpen: open }),
  setStatusBanner: (msg) => set({ statusBanner: msg }),
}));

// 自动防抖持久化：水合完成后监听任意可持久化配置变更并落盘至 SQLite，
// 遥测轮询与状态提示变更不会触发无意义写盘。
useStudioStore.subscribe((state) => {
  if (!state.settingsHydrated) return;
  const snapshot = extractPersistedSettings(state);
  const nextJson = JSON.stringify(snapshot);
  if (nextJson === lastPersistedSnapshotJson) return;

  if (persistDebounceTimer !== null) {
    window.clearTimeout(persistDebounceTimer);
  }
  persistDebounceTimer = window.setTimeout(() => {
    persistDebounceTimer = null;
    const latest = useStudioStore.getState();
    if (!latest.settingsHydrated) return;
    const latestSnapshot = extractPersistedSettings(latest);
    const latestJson = JSON.stringify(latestSnapshot);
    if (latestJson === lastPersistedSnapshotJson) return;
    lastPersistedSnapshotJson = latestJson;
    void backendApi.saveSettings(latestSnapshot).catch(() => {
      // 忽略瞬时保存异常，窗口退出前将再次强制落盘
    });
  }, PERSIST_DEBOUNCE_MS);
});
