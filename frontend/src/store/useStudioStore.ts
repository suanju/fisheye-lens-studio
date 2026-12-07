import confetti from "canvas-confetti";
import { create } from "zustand";
import {
  DEFAULT_CAPTURE_CONFIG,
  DEFAULT_ENCODER_CONFIG,
  DEFAULT_FISHEYE_PARAMS,
  DEFAULT_VIDEO_CONFIG,
  RIM_STYLE_META_MAP,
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
  type VideoOutputConfig,
  type VirtualCamBackend,
} from "@/types/studio";
import {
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

  setThemeMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
  syncSystemTheme: () => void;

  bootstrap: () => Promise<void>;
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
  toggleRecording: () => Promise<void>;
  pollTelemetry: () => Promise<void>;
  openShaderExporter: () => Promise<void>;
  setSettingsOpen: (open: boolean) => void;
  setShaderModalOpen: (open: boolean) => void;
  setStatusBanner: (msg: string) => void;
}

const INITIAL_TELEMETRY: RuntimeTelemetry = {
  virtualCamActive: false,
  virtualCamBackend: "obs-sharedmem",
  virtualCamDevice: "OBS Virtual Camera",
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

export const useStudioStore = create<StudioState>((set, get) => ({
  params: { ...DEFAULT_FISHEYE_PARAMS },
  videoConfig: { ...DEFAULT_VIDEO_CONFIG },
  captureConfig: { ...DEFAULT_CAPTURE_CONFIG },
  encoderConfig: { ...DEFAULT_ENCODER_CONFIG },
  virtualCamBackend: "obs-sharedmem",

  sourceKind: "testcard",
  sourceLabel: "校准网格 1080×1920",
  sourceNativeWidth: 1080,
  sourceNativeHeight: 1920,

  presets: [],
  activePresetId: "builtin-classic-circle",
  capabilities: null,
  telemetry: INITIAL_TELEMETRY,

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
      const [caps, presets] = await Promise.all([
        backendApi.getCapabilities(),
        backendApi.listPresets(),
      ]);
      if (caps.frameStreamWsUrl || caps.frameStreamHttp) {
        globalFrameStreamer.configure(
          caps.frameStreamWsUrl,
          caps.frameStreamHttp,
          caps.frameStreamToken
        );
      }
      set((state) => {
        const hasActive = presets.some((p) => p.id === state.activePresetId);
        return {
          capabilities: caps,
          presets,
          activePresetId: hasActive
            ? state.activePresetId
            : presets[0]?.id || state.activePresetId,
          encoderConfig: {
            ...state.encoderConfig,
            encoder: caps.availableEncoders[0] || state.encoderConfig.encoder,
          },
        };
      });
    } catch (err) {
      set({ statusBanner: `初始化后端能力探测失败: ${String(err)}` });
    }
  },

  setParam: (key, value) => {
    set((state) => {
      const next = { ...state.params, [key]: value };
      if (key === "transparent" && value === true) {
        return {
          params: next,
          virtualCamBackend: "unity-capture",
          videoConfig: { ...state.videoConfig, pixelFormat: "rgba" },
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
      activePresetId: "builtin-classic-circle",
      statusBanner: "已恢复默认鱼眼小圆镜参数",
    });
  },

  revertToActivePreset: () => {
    const { presets, activePresetId } = get();
    const active = presets.find((p) => p.id === activePresetId);
    const nextParams: FisheyeParams = active
      ? { ...DEFAULT_FISHEYE_PARAMS, ...active.params }
      : { ...DEFAULT_FISHEYE_PARAMS };
    const needsRgba = nextParams.transparent;
    set((state) => ({
      params: nextParams,
      virtualCamBackend: needsRgba ? "unity-capture" : state.virtualCamBackend,
      videoConfig: needsRgba
        ? { ...state.videoConfig, pixelFormat: "rgba" }
        : state.videoConfig,
      statusBanner: active
        ? `已还原预设「${active.name}」原始参数`
        : "已恢复默认鱼眼小圆镜参数",
    }));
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
      return {
        params: next,
        virtualCamBackend: needsRgba ? "unity-capture" : state.virtualCamBackend,
        videoConfig: needsRgba
          ? { ...state.videoConfig, pixelFormat: "rgba" }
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
      return {
        activePresetId: found.id,
        params: nextParams,
        virtualCamBackend: needsRgba ? "unity-capture" : state.virtualCamBackend,
        videoConfig: needsRgba
          ? { ...state.videoConfig, pixelFormat: "rgba" }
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
            ? fallback?.id || "builtin-classic-circle"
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
    const next = { ...get().videoConfig, ...patch };
    set((state) => ({
      videoConfig: next,
      fpsHistory:
        patch.fps && !state.telemetry.virtualCamActive && !state.telemetry.recordingActive
          ? [...state.fpsHistory.slice(-(FPS_HISTORY_LEN - 1)), patch.fps]
          : state.fpsHistory,
    }));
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
    set((state) => ({
      virtualCamBackend: backend,
      videoConfig: {
        ...state.videoConfig,
        pixelFormat: backend === "unity-capture" ? "rgba" : "nv12",
      },
    }));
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

  toggleVirtualCam: async () => {
    const { telemetry, virtualCamBackend, videoConfig } = get();

    if (!isWailsDesktop()) {
      if (telemetry.virtualCamActive) {
        set((state) => ({
          telemetry: { ...state.telemetry, virtualCamActive: false, actualFps: 0 },
          statusBanner: "虚拟摄像头预览模拟推流已停止",
        }));
      } else {
        const deviceLabel =
          virtualCamBackend === "unity-capture"
            ? "Unity Video Capture (预览模拟)"
            : "OBS Virtual Camera (预览模拟)";
        set((state) => ({
          telemetry: {
            ...state.telemetry,
            virtualCamActive: true,
            virtualCamBackend,
            virtualCamDevice: deviceLabel,
            targetFps: videoConfig.fps,
            actualFps: videoConfig.fps,
            canvasWidth: videoConfig.canvasWidth,
            canvasHeight: videoConfig.canvasHeight,
          },
          statusBanner: `浏览器预览模拟推流已开启 (${videoConfig.canvasWidth}×${videoConfig.canvasHeight}@${videoConfig.fps}fps · 桌面端直出 Win32 共享内存)`,
        }));
        triggerFirstLiveConfetti(get().resolvedTheme);
      }
      return;
    }

    try {
      if (telemetry.virtualCamActive) {
        await backendApi.stopVirtualCam();
        set((state) => ({
          telemetry: { ...state.telemetry, virtualCamActive: false, actualFps: 0 },
          statusBanner: "虚拟摄像头已停止推流",
        }));
      } else {
        const nextTel = await backendApi.startVirtualCam(virtualCamBackend, videoConfig);
        set({
          telemetry: nextTel,
          statusBanner: `虚拟摄像头已启动 (${nextTel.virtualCamDevice} · ${videoConfig.canvasWidth}×${videoConfig.canvasHeight}@${videoConfig.fps}fps)`,
        });
        if (nextTel.virtualCamActive) {
          triggerFirstLiveConfetti(get().resolvedTheme);
        }
      }
    } catch (err) {
      set({ statusBanner: `虚拟摄像头操作失败: ${String(err)}` });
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

    try {
      if (telemetry.recordingActive) {
        const savedPath = await backendApi.stopRecording();
        set((state) => ({
          telemetry: { ...state.telemetry, recordingActive: false, recordingSeconds: 0 },
          statusBanner: `录制已保存至: ${savedPath}`,
        }));
      } else {
        const outPath = await backendApi.startRecording(videoConfig, encoderConfig);
        set((state) => ({
          telemetry: { ...state.telemetry, recordingActive: true, recordingPath: outPath },
          statusBanner: `开始硬件编码录制 (${encoderConfig.encoder}): ${outPath}`,
        }));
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

    try {
      const tel = await backendApi.getTelemetry();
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
    }
  },

  openShaderExporter: async () => {
    const code = await backendApi.generateOBSShader(get().params);
    set({ shaderPreviewText: code, shaderModalOpen: true });
  },

  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setShaderModalOpen: (open) => set({ shaderModalOpen: open }),
  setStatusBanner: (msg) => set({ statusBanner: msg }),
}));
