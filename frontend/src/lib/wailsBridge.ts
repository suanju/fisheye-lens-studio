import { Call, Window } from "@wailsio/runtime";
import {
  CLASSIC_FISHEYE_PARAMS,
  DEFAULT_APP_SETTINGS,
  DEFAULT_CAPTURE_CONFIG,
  DEFAULT_ENCODER_CONFIG,
  DEFAULT_FISHEYE_PARAMS,
  DEFAULT_VIDEO_CONFIG,
  type AppSettings,
  type EncoderRecordConfig,
  type FisheyeParams,
  type Preset,
  type PresetCategory,
  type ResolvedTheme,
  type RuntimeTelemetry,
  type SystemCapabilities,
  type VideoDeviceSnapshot,
  type VideoOutputConfig,
  type VirtualCamBackend,
  type VirtualCamDriverStatus,
  type VirtualCamPreflight,
} from "@/types/studio";

const PACKET_MAGIC = 0x46485945; // 帧头魔数 "FHYE"
const PACKET_HEADER_BYTES = 16;

export const FRAME_FORMAT_NV12 = 1;
export const FRAME_FORMAT_RGBA = 2;

/**
 * 判断当前是否运行在 Wails v3 桌面宿主环境中。
 * 浏览器独立预览（pnpm dev）时返回 false，自动降级为本地模拟模式。
 */
export function isWailsDesktop(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as {
    chrome?: { webview?: { postMessage?: unknown } };
    webkit?: { messageHandlers?: { external?: { postMessage?: unknown } } };
    _wails?: { environment?: { OS?: string } };
  };
  return Boolean(
    typeof w.chrome?.webview?.postMessage === "function" ||
      typeof w.webkit?.messageHandlers?.external?.postMessage === "function" ||
      w._wails?.environment?.OS
  );
}

/**
 * 无边框桌面窗口系统控制封装（最小化 / 最大化还原 / 关闭），
 * 在浏览器独立预览模式下安全降级为空操作。
 */
export const windowControls = {
  async minimise(): Promise<void> {
    if (!isWailsDesktop()) return;
    await Window.Minimise();
  },

  async toggleMaximise(): Promise<boolean> {
    if (!isWailsDesktop()) return false;
    await Window.ToggleMaximise();
    return Window.IsMaximised();
  },

  async isMaximised(): Promise<boolean> {
    if (!isWailsDesktop()) return false;
    return Window.IsMaximised();
  },

  async close(): Promise<void> {
    if (!isWailsDesktop()) return;
    await Window.Close();
  },

  async syncThemeBackground(theme: ResolvedTheme): Promise<void> {
    if (!isWailsDesktop()) return;
    try {
      if (theme === "dark") {
        await Window.SetBackgroundColour(9, 9, 11, 255); // zinc-950
      } else {
        await Window.SetBackgroundColour(250, 250, 250, 255); // zinc-50
      }
    } catch {
      // 忽略低版本宿主或窗口初始化竞态下的背景色设置异常
    }
  },
};

async function callGo<T>(fqn: string, ...args: unknown[]): Promise<T> {
  return (await Call.ByName(fqn, ...args)) as T;
}

const BROWSER_STORAGE_KEY = "fisheye_lens_studio_presets_v2";
const BROWSER_SETTINGS_STORAGE_KEY = "fisheye_lens_studio_settings_v1";

function normalizeAppSettings(raw?: Partial<AppSettings> | null): AppSettings {
  const src = raw || {};
  const migratedFromV1 = (src.version || 0) < 2;
  const backend: VirtualCamBackend = migratedFromV1
    ? "fisheye-vcam"
    : src.virtualCamBackend === "obs-sharedmem" ||
        src.virtualCamBackend === "unity-capture" ||
        src.virtualCamBackend === "fisheye-vcam"
      ? src.virtualCamBackend
      : "fisheye-vcam";
  const themeMode =
    src.themeMode === "light" || src.themeMode === "dark" || src.themeMode === "system"
      ? src.themeMode
      : DEFAULT_APP_SETTINGS.themeMode;
  const compareSplit = Number.isFinite(src.compareSplit)
    ? Math.min(0.9, Math.max(0.1, Number(src.compareSplit)))
    : DEFAULT_APP_SETTINGS.compareSplit;
  const mergedParams = {
    ...DEFAULT_FISHEYE_PARAMS,
    ...(src.params || {}),
  };
  const mergedVideo = {
    ...DEFAULT_VIDEO_CONFIG,
    ...(src.videoConfig || {}),
  };
  if (migratedFromV1) {
    mergedVideo.pixelFormat = mergedParams.transparent ? "rgba" : "nv12";
  }

  return {
    version: 2,
    activePresetId:
      typeof src.activePresetId === "string" && src.activePresetId.trim()
        ? src.activePresetId.trim()
        : DEFAULT_APP_SETTINGS.activePresetId,
    params: mergedParams,
    videoConfig: mergedVideo,
    captureConfig: {
      ...DEFAULT_CAPTURE_CONFIG,
      ...(src.captureConfig || {}),
    },
    encoderConfig: {
      ...DEFAULT_ENCODER_CONFIG,
      ...(src.encoderConfig || {}),
    },
    virtualCamBackend: backend,
    themeMode,
    presetDockOpen:
      typeof src.presetDockOpen === "boolean"
        ? src.presetDockOpen
        : DEFAULT_APP_SETTINGS.presetDockOpen,
    hudVisible:
      typeof src.hudVisible === "boolean" ? src.hudVisible : DEFAULT_APP_SETTINGS.hudVisible,
    compareMode:
      typeof src.compareMode === "boolean" ? src.compareMode : DEFAULT_APP_SETTINGS.compareMode,
    compareSplit,
    selectedCameraId: typeof src.selectedCameraId === "string" ? src.selectedCameraId : "",
    selectedCameraLabel: typeof src.selectedCameraLabel === "string" ? src.selectedCameraLabel : "",
    updatedAt: src.updatedAt,
  };
}

function readBrowserSettingsStore(): AppSettings {
  if (typeof window === "undefined") return normalizeAppSettings(DEFAULT_APP_SETTINGS);
  try {
    const raw = window.localStorage.getItem(BROWSER_SETTINGS_STORAGE_KEY);
    if (!raw) return normalizeAppSettings(DEFAULT_APP_SETTINGS);
    return normalizeAppSettings(JSON.parse(raw) as Partial<AppSettings>);
  } catch {
    return normalizeAppSettings(DEFAULT_APP_SETTINGS);
  }
}

function writeBrowserSettingsStore(next: AppSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BROWSER_SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 忽略浏览器本地存储配额异常
  }
}

interface BrowserPresetStoreData {
  favorites: Record<string, boolean>;
  userPresets: Preset[];
}

let memoryPresetStore: BrowserPresetStoreData = {
  favorites: {
    "builtin-clipon-cateye": true,
    "builtin-classic-circle": true,
    "builtin-closeup-dome": true,
    "builtin-prism-rainbow": true,
    "builtin-iron-manhole": true,
  },
  userPresets: [],
};

function createBuiltInPresets(now: string): Preset[] {
  return [
    {
      id: "builtin-clipon-cateye",
      name: "抖音外置大猫眼鱼眼",
      description: "1:1 复刻实体外置广角鱼眼镜头：超大满幅圆径、暖琥珀→冰蓝光学色散、玻璃斜边内反光与柔焦暗调镜筒",
      category: "classic",
      tags: ["默认推荐", "实体猫眼", "9:16", "光学色散"],
      favorite: true,
      builtIn: true,
      updatedAt: now,
      params: { ...DEFAULT_FISHEYE_PARAMS },
    },
    {
      id: "builtin-classic-circle",
      name: "标准 9:16 小圆镜",
      description: "复刻 obs-fisheye 默认手感：1.45 指数凸起 + 两侧高斯模糊压暗留白",
      category: "classic",
      tags: ["原版复刻", "9:16", "模糊底"],
      favorite: true,
      builtIn: true,
      updatedAt: now,
      params: { ...CLASSIC_FISHEYE_PARAMS },
    },
    {
      id: "builtin-gallery-white",
      name: "极简画廊白底圆镜",
      description: "纯白画廊留白背景搭配加深镜筒暗边，呈现干净明亮的杂志画册质感",
      category: "classic",
      tags: ["纯白留白", "杂志感"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        sidesMode: "white",
        circleR: 0.92,
        fisheye: 1.38,
        rimDark: 0.72,
        contrast: 1.06,
      },
    },
    {
      id: "builtin-closeup-dome",
      name: "抖音半身大圆镜特写",
      description: "更强中心凸起与画布放大倍率，叠加微暖肤色提亮，适合直播伴侣半身主讲",
      category: "portrait",
      tags: ["人像特写", "大圆镜", "暖肤"],
      favorite: true,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        fisheye: 1.68,
        zoom: 1.22,
        circleScale: 1.16,
        temperature: 0.08,
        brightness: 0.03,
        bgBlur: 36,
        bgDark: 0.55,
      },
    },
    {
      id: "builtin-soft-portrait",
      name: "自然微广角人像镜",
      description: "温和 0.85 低畸变球面曲线与轻柔暗角，兼顾小圆镜构图与自然五官比例",
      category: "portrait",
      tags: ["轻畸变", "颜值直播"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        fisheye: 0.85,
        zoom: 1.06,
        circleR: 1.02,
        edgeBlur: 0.22,
        vignette: 0.2,
      },
    },
    {
      id: "builtin-square-desk",
      name: "1:1 满圆桌面好物秀",
      description: "1:1 方画幅裁切配合满圆比例放大，适合手播开箱、数码桌搭与好物微距展示",
      category: "portrait",
      tags: ["1:1", "手播好物", "大满圆"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        cropMode: "1:1",
        srcAspect: 1.0,
        circleScale: 1.04,
        circleR: 0.96,
        fisheye: 1.5,
      },
    },
    {
      id: "builtin-vintage-optic",
      name: "复古胶片色散猫眼",
      description: "叠加 0.36 径向红蓝光学色散与暖调低饱和胶片暗角，营造经典老镜头猫眼感",
      category: "cinema",
      tags: ["色散彩边", "暖调胶片"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        fisheye: 1.55,
        chroma: 0.36,
        temperature: 0.16,
        contrast: 1.1,
        saturation: 0.9,
        vignette: 0.5,
        rimDark: 0.65,
        edgeBlur: 0.55,
      },
    },
    {
      id: "builtin-noir-peephole",
      name: "暗房冷调电影窥视镜",
      description: "纯黑遮罩搭配强烈球面凸起、冷青色温与高反差重暗角，呈现电影感窥视视角",
      category: "cinema",
      tags: ["高反差", "冷调纯黑"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        sidesMode: "black",
        fisheye: 1.85,
        zoom: 1.25,
        temperature: -0.16,
        contrast: 1.18,
        saturation: 0.84,
        vignette: 0.62,
        rimDark: 0.8,
        chroma: 0.22,
      },
    },
    {
      id: "builtin-crystal-sphere",
      name: "超广角水晶球流光",
      description: "2.32 极限水晶球凸起畸变，配合边缘折射色散、玻璃光环与深蓝氛围晕染背景",
      category: "creative",
      tags: ["极限凸起", "氛围晕染"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        sidesMode: "ambient",
        customBgColor: "#1d4ed8",
        fisheye: 2.32,
        zoom: 1.05,
        circleR: 0.95,
        edgeBlur: 0.62,
        chroma: 0.4,
        rimGlow: 0.52,
      },
    },
    {
      id: "builtin-cyber-grid",
      name: "赛博霓虹导播暗格",
      description: "科技感导播暗格背景叠加高强度霓虹镜圈光环与冷调高饱和色彩，适合电竞与科技播客",
      category: "creative",
      tags: ["科技网格", "霓虹光环"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        sidesMode: "grid",
        customBgColor: "#2563eb",
        fisheye: 1.56,
        zoom: 1.14,
        rimGlow: 0.7,
        temperature: -0.1,
        saturation: 1.14,
        contrast: 1.08,
      },
    },
    {
      id: "builtin-alpha-overlay",
      name: "圆外透明游戏悬浮挂件",
      description: "1:1 圆外 Alpha 透明通道直出，配合 UnityCapture 在直播伴侣或 OBS 中直接叠加于游戏画面",
      category: "overlay",
      tags: ["Alpha透明", "UnityCapture"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        transparent: true,
        cropMode: "1:1",
        srcAspect: 1.0,
        sidesMode: "black",
        fisheye: 1.48,
        zoom: 1.15,
        feather: 0.018,
      },
    },
    {
      id: "builtin-prism-rainbow",
      name: "棱镜彩虹光学圆镜",
      description: "复刻经典广角玻璃边缘分光色散：暖红金内晕自然过渡至青靛紫七彩光谱环",
      category: "creative",
      tags: ["棱镜彩虹", "光学色散", "镜圈特效"],
      favorite: true,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        rimStyle: "rainbow",
        rimIntensity: 1.05,
        rimWidth: 1.08,
        rimHue: 0,
        rimSpeed: 0.2,
        fisheye: 1.54,
        zoom: 1.1,
        circleR: 0.96,
        chroma: 0.24,
        rimDark: 0.62,
        vignette: 0.36,
        bgDark: 0.58,
      },
    },
    {
      id: "builtin-iron-manhole",
      name: "街头铸铁井盖鱼眼",
      description: "重工业立体防滑铸铁井盖镜框：含交错凸齿、锈蚀包浆、撬孔与内沿投影",
      category: "creative",
      tags: ["铸铁井盖", "街头嘻哈", "工业质感"],
      favorite: true,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        rimStyle: "manhole",
        rimIntensity: 1.05,
        rimWidth: 1.08,
        rimHue: 0,
        rimSpeed: 0,
        fisheye: 1.72,
        zoom: 1.12,
        circleR: 0.93,
        contrast: 1.1,
        saturation: 0.92,
        temperature: -0.04,
        vignette: 0.42,
        rimDark: 0.45,
        bgDark: 0.62,
      },
    },
    {
      id: "builtin-leica-barrel",
      name: "徕卡金属滚花镜筒",
      description: "拉丝阳极氧化黑铝镜筒叠加精密滚花、装饰红金细环与光学镀膜反光",
      category: "cinema",
      tags: ["金属镜筒", "滚花质感", "镀膜反光"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        rimStyle: "lensbarrel",
        rimIntensity: 0.95,
        rimWidth: 1.0,
        rimHue: 0,
        rimSpeed: 0,
        fisheye: 1.42,
        zoom: 1.1,
        circleR: 0.94,
        contrast: 1.08,
        saturation: 0.94,
        temperature: 0.06,
        vignette: 0.38,
        rimDark: 0.5,
        bgDark: 0.52,
      },
    },
    {
      id: "builtin-cyber-neon-rim",
      name: "赛博双色等离子霓虹",
      description: "纯黑舞台背景叠加旋转青粉双色霓虹核心与悬浮科技弧段，适合电竞与音乐直播",
      category: "creative",
      tags: ["赛博流光", "双色霓虹", "动态光弧"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        rimStyle: "neon",
        rimIntensity: 1.0,
        rimWidth: 1.02,
        rimHue: 0,
        rimSpeed: 0.65,
        sidesMode: "black",
        fisheye: 1.62,
        zoom: 1.14,
        circleR: 0.95,
        contrast: 1.08,
        saturation: 1.12,
        temperature: -0.08,
        rimDark: 0.52,
      },
    },
    {
      id: "builtin-lomo-filmburn",
      name: "复古 Lomo 漏光胶片镜",
      description: "模拟 16mm 复古玩具鱼眼相机红橙漏光晕染与胶片颗粒，营造浓郁氛围感",
      category: "cinema",
      tags: ["胶片漏光", "Lomo", "暖调氛围"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        rimStyle: "filmburn",
        rimIntensity: 0.95,
        rimWidth: 1.1,
        rimHue: 0,
        rimSpeed: 0.35,
        fisheye: 1.58,
        zoom: 1.12,
        circleR: 0.96,
        chroma: 0.28,
        temperature: 0.14,
        contrast: 1.08,
        saturation: 0.96,
        vignette: 0.44,
        rimDark: 0.58,
        bgDark: 0.58,
      },
    },
    {
      id: "builtin-glacier-frost",
      name: "冰晶霜华雪境圆镜",
      description: "半透明结晶冰脉沿圆周自然向内蔓延，叠加微光雪晶闪烁与冰蓝氛围背景",
      category: "creative",
      tags: ["冰晶霜华", "冬日氛围", "半透明霜边"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        rimStyle: "frost",
        rimIntensity: 0.96,
        rimWidth: 1.06,
        rimHue: 0,
        rimSpeed: 0.28,
        sidesMode: "ambient",
        customBgColor: "#38bdf8",
        fisheye: 1.4,
        zoom: 1.1,
        circleR: 0.96,
        temperature: -0.14,
        brightness: 0.02,
        contrast: 1.04,
        vignette: 0.28,
        rimDark: 0.35,
        bgDark: 0.42,
      },
    },
    {
      id: "builtin-tactical-scope",
      name: "战术取景目镜刻度圈",
      description: "直出虚拟摄像头的 72 格方位刻度目镜、四向测距括号与柔和雷达扫频微光",
      category: "creative",
      tags: ["战术目镜", "刻度环", "科幻取景"],
      favorite: false,
      builtIn: true,
      updatedAt: now,
      params: {
        ...CLASSIC_FISHEYE_PARAMS,
        rimStyle: "radar",
        rimIntensity: 0.96,
        rimWidth: 1.0,
        rimHue: 0,
        rimSpeed: 0.45,
        sidesMode: "grid",
        customBgColor: "#10b981",
        fisheye: 1.54,
        zoom: 1.14,
        circleR: 0.93,
        temperature: -0.1,
        contrast: 1.12,
        saturation: 0.9,
        vignette: 0.4,
        rimDark: 0.52,
        bgDark: 0.55,
      },
    },
  ];
}

function normalizePreset(raw: Partial<Preset>, fallbackId: string): Preset {
  const validCategories: PresetCategory[] = [
    "classic",
    "portrait",
    "cinema",
    "creative",
    "overlay",
    "custom",
  ];
  const category =
    raw.category && validCategories.includes(raw.category) ? raw.category : "custom";
  return {
    id: raw.id && String(raw.id).trim() ? String(raw.id).trim() : fallbackId,
    name: raw.name && String(raw.name).trim() ? String(raw.name).trim() : "未命名预设",
    description: raw.description ? String(raw.description) : "",
    category,
    tags: Array.isArray(raw.tags)
      ? raw.tags.map((t) => String(t).trim()).filter(Boolean)
      : [],
    favorite: Boolean(raw.favorite),
    builtIn: Boolean(raw.builtIn),
    updatedAt: raw.updatedAt || new Date().toISOString(),
    params: {
      ...DEFAULT_FISHEYE_PARAMS,
      ...(raw.params || {}),
    },
  };
}

function readBrowserPresetStore(): BrowserPresetStoreData {
  if (typeof window === "undefined") return memoryPresetStore;
  try {
    const raw = window.localStorage.getItem(BROWSER_STORAGE_KEY);
    if (!raw) return memoryPresetStore;
    const parsed = JSON.parse(raw) as Partial<BrowserPresetStoreData>;
    const favorites =
      parsed.favorites && typeof parsed.favorites === "object"
        ? parsed.favorites
        : memoryPresetStore.favorites;
    const userPresets = Array.isArray(parsed.userPresets)
      ? parsed.userPresets.map((p, i) => ({
          ...normalizePreset(p, `local-${i}`),
          builtIn: false,
        }))
      : [];
    memoryPresetStore = { favorites, userPresets };
    return memoryPresetStore;
  } catch {
    return memoryPresetStore;
  }
}

function writeBrowserPresetStore(next: BrowserPresetStoreData) {
  memoryPresetStore = next;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 忽略浏览器本地存储配额异常
  }
}

function getAllBrowserPresets(): Preset[] {
  const store = readBrowserPresetStore();
  const builtIns = createBuiltInPresets("2026-01-01T00:00:00Z").map((p) => ({
    ...p,
    favorite: store.favorites[p.id] !== undefined ? Boolean(store.favorites[p.id]) : p.favorite,
  }));
  const users = store.userPresets.map((p) => ({
    ...p,
    favorite: store.favorites[p.id] !== undefined ? Boolean(store.favorites[p.id]) : p.favorite,
  }));
  return [...builtIns, ...users];
}

export const backendApi = {
  async getCapabilities(): Promise<SystemCapabilities> {
    if (!isWailsDesktop()) {
      return {
        os: "browser-preview",
        ffmpegAvailable: false,
        ffmpegPath: "",
        availableEncoders: ["h264_nvenc", "hevc_nvenc", "h264_qsv", "h264_amf", "libx264"],
        availableHwAccels: ["d3d11va", "nvdec", "qsv", "software"],
        directShowDevices: [],
        virtualCamDrivers: [
          {
            backend: "fisheye-vcam",
            displayName: "Fisheye Lens Camera",
            clsid: "{F158E7E1-4C45-4E53-9A1B-7F8E2D3C4B01}",
            registered: true,
            systemRegistered: true,
            userRegistered: true,
            registrationScope: "system",
            recommended: true,
            needsAdminUpgrade: false,
            dllPath: "FisheyeLensCam64.dll (桌面端内置专属驱动)",
            supportsAlpha: true,
            notes: "浏览器预览模拟模式：桌面端将直连应用专属 Fisheye Lens Camera 虚拟摄像头。",
          },
          {
            backend: "obs-sharedmem",
            displayName: "OBS Virtual Camera",
            clsid: "{A3FCE0F5-3493-419F-958A-ABA1250EC20B}",
            registered: false,
            systemRegistered: false,
            userRegistered: false,
            registrationScope: "none",
            recommended: false,
            needsAdminUpgrade: false,
            dllPath: "",
            supportsAlpha: false,
            notes: "兼容备用后端（浏览器预览模式）",
          },
        ],
        frameStreamWsUrl: "",
        frameStreamBridgeUrl: "",
        frameStreamHttp: "",
        frameStreamToken: "",
      };
    }
    return callGo<SystemCapabilities>(
      "fisheye_lens/internal/service.DeviceService.GetSystemCapabilities"
    );
  },

  async probeVideoDevices(): Promise<VideoDeviceSnapshot> {
    if (!isWailsDesktop()) {
      return {
        directShowDevices: [],
        virtualCamDrivers: [
          {
            backend: "fisheye-vcam",
            displayName: "Fisheye Lens Camera",
            clsid: "{F158E7E1-4C45-4E53-9A1B-7F8E2D3C4B01}",
            registered: true,
            systemRegistered: true,
            userRegistered: true,
            registrationScope: "system",
            recommended: true,
            needsAdminUpgrade: false,
            dllPath: "FisheyeLensCam64.dll (桌面端内置专属驱动)",
            supportsAlpha: true,
            notes: "浏览器预览模拟模式：桌面端将直连应用专属 Fisheye Lens Camera 虚拟摄像头。",
          },
        ],
        probedAt: new Date().toISOString(),
      };
    }
    return callGo<VideoDeviceSnapshot>(
      "fisheye_lens/internal/service.DeviceService.ProbeVideoDevices"
    );
  },

  async listPresets(): Promise<Preset[]> {
    if (!isWailsDesktop()) {
      return getAllBrowserPresets();
    }
    const list = await callGo<Preset[]>("fisheye_lens/internal/service.PresetService.ListPresets");
    return (list || []).map((p, idx) => normalizePreset(p, `preset-${idx}`));
  },

  async savePreset(
    name: string,
    description: string,
    category: PresetCategory,
    tags: string[],
    params: FisheyeParams
  ): Promise<Preset> {
    const cleanName = name.trim() || "自定义圆镜预设";
    const cleanTags = tags.map((t) => t.trim()).filter(Boolean);
    if (!isWailsDesktop()) {
      const store = readBrowserPresetStore();
      const created: Preset = {
        id: `user-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: cleanName,
        description: description.trim(),
        category: category || "custom",
        tags: cleanTags,
        favorite: false,
        builtIn: false,
        updatedAt: new Date().toISOString(),
        params: { ...DEFAULT_FISHEYE_PARAMS, ...params },
      };
      writeBrowserPresetStore({
        ...store,
        userPresets: [...store.userPresets, created],
      });
      return created;
    }
    const saved = await callGo<Preset>(
      "fisheye_lens/internal/service.PresetService.SavePreset",
      cleanName,
      description.trim(),
      category || "custom",
      cleanTags,
      params
    );
    return normalizePreset(saved, `user-${Date.now()}`);
  },

  async updatePreset(
    id: string,
    name: string,
    description: string,
    category: PresetCategory,
    tags: string[],
    params: FisheyeParams
  ): Promise<Preset> {
    const cleanName = name.trim() || "自定义圆镜预设";
    const cleanTags = tags.map((t) => t.trim()).filter(Boolean);
    if (!isWailsDesktop()) {
      const store = readBrowserPresetStore();
      let updatedItem: Preset | null = null;
      const nextUsers = store.userPresets.map((p) => {
        if (p.id !== id) return p;
        updatedItem = {
          ...p,
          name: cleanName,
          description: description.trim(),
          category: category || p.category || "custom",
          tags: cleanTags,
          updatedAt: new Date().toISOString(),
          params: { ...DEFAULT_FISHEYE_PARAMS, ...params },
        };
        return updatedItem;
      });
      if (!updatedItem) {
        throw new Error("内置预设不可直接覆盖，请先克隆副本后再编辑");
      }
      writeBrowserPresetStore({
        ...store,
        userPresets: nextUsers,
      });
      return updatedItem;
    }
    const updated = await callGo<Preset>(
      "fisheye_lens/internal/service.PresetService.UpdatePreset",
      id,
      cleanName,
      description.trim(),
      category,
      cleanTags,
      params
    );
    return normalizePreset(updated, id);
  },

  async duplicatePreset(id: string): Promise<Preset> {
    if (!isWailsDesktop()) {
      const all = getAllBrowserPresets();
      const source = all.find((p) => p.id === id);
      if (!source) {
        throw new Error("未找到要克隆的预设");
      }
      const store = readBrowserPresetStore();
      const cloned: Preset = {
        ...source,
        id: `user-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: `${source.name} (副本)`,
        builtIn: false,
        favorite: false,
        updatedAt: new Date().toISOString(),
        params: { ...source.params },
      };
      writeBrowserPresetStore({
        ...store,
        userPresets: [...store.userPresets, cloned],
      });
      return cloned;
    }
    const cloned = await callGo<Preset>(
      "fisheye_lens/internal/service.PresetService.DuplicatePreset",
      id
    );
    return normalizePreset(cloned, `user-${Date.now()}`);
  },

  async toggleFavoritePreset(id: string): Promise<Preset[]> {
    if (!isWailsDesktop()) {
      const all = getAllBrowserPresets();
      const target = all.find((p) => p.id === id);
      const nextFav = target ? !target.favorite : true;
      const store = readBrowserPresetStore();
      const nextFavorites = { ...store.favorites, [id]: nextFav };
      const nextUsers = store.userPresets.map((p) =>
        p.id === id ? { ...p, favorite: nextFav } : p
      );
      writeBrowserPresetStore({
        favorites: nextFavorites,
        userPresets: nextUsers,
      });
      return getAllBrowserPresets();
    }
    const list = await callGo<Preset[]>(
      "fisheye_lens/internal/service.PresetService.ToggleFavoritePreset",
      id
    );
    return (list || []).map((p, idx) => normalizePreset(p, `preset-${idx}`));
  },

  async deletePreset(id: string): Promise<void> {
    if (!isWailsDesktop()) {
      const store = readBrowserPresetStore();
      const nextFavorites = { ...store.favorites };
      delete nextFavorites[id];
      writeBrowserPresetStore({
        favorites: nextFavorites,
        userPresets: store.userPresets.filter((p) => p.id !== id),
      });
      return;
    }
    await callGo<void>("fisheye_lens/internal/service.PresetService.DeletePreset", id);
  },

  async exportPresetsJson(ids: string[]): Promise<string> {
    if (!isWailsDesktop()) {
      const all = getAllBrowserPresets();
      const filtered =
        ids && ids.length > 0 ? all.filter((p) => ids.includes(p.id)) : all;
      const bundle = {
        version: 2,
        app: "Fisheye Lens Studio",
        exportedAt: new Date().toISOString(),
        presets: filtered.map((p) => ({
          ...p,
          builtIn: false,
        })),
      };
      return JSON.stringify(bundle, null, 2);
    }
    return callGo<string>(
      "fisheye_lens/internal/service.PresetService.ExportPresetsJSON",
      ids
    );
  },

  async importPresetsJson(rawJson: string): Promise<Preset[]> {
    if (!isWailsDesktop()) {
      const parsed = JSON.parse(rawJson) as unknown;
      let incoming: Array<Partial<Preset>> = [];
      if (Array.isArray(parsed)) {
        incoming = parsed as Array<Partial<Preset>>;
      } else if (
        parsed &&
        typeof parsed === "object" &&
        Array.isArray((parsed as { presets?: unknown }).presets)
      ) {
        incoming = (parsed as { presets: Array<Partial<Preset>> }).presets;
      } else if (
        parsed &&
        typeof parsed === "object" &&
        (parsed as { params?: unknown }).params
      ) {
        incoming = [parsed as Partial<Preset>];
      } else {
        throw new Error("无效的预设 JSON 格式：未找到 presets 数组");
      }
      if (incoming.length === 0) {
        throw new Error("导入的 JSON 中不包含任何预设条目");
      }
      const store = readBrowserPresetStore();
      const now = new Date().toISOString();
      const createdList: Preset[] = incoming.map((item, idx) => {
        const norm = normalizePreset(item, `import-${Date.now()}-${idx}`);
        return {
          ...norm,
          id: `user-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
          builtIn: false,
          updatedAt: now,
        };
      });
      writeBrowserPresetStore({
        ...store,
        userPresets: [...store.userPresets, ...createdList],
      });
      return getAllBrowserPresets();
    }
    const list = await callGo<Preset[]>(
      "fisheye_lens/internal/service.PresetService.ImportPresetsJSON",
      rawJson
    );
    return (list || []).map((p, idx) => normalizePreset(p, `preset-${idx}`));
  },

  async saveSnapshotPng(dataUrl: string): Promise<string> {
    if (!isWailsDesktop()) {
      if (typeof document !== "undefined" && dataUrl) {
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = "fisheye-snapshot.png";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
      return "fisheye-snapshot.png";
    }
    return callGo<string>("fisheye_lens/internal/service.PresetService.SaveSnapshotPNG", dataUrl);
  },

  async generateOBSShader(params: FisheyeParams): Promise<string> {
    if (!isWailsDesktop()) {
      return generateFallbackShader(params);
    }
    return callGo<string>(
      "fisheye_lens/internal/service.PresetService.GenerateOBSShaderText",
      params
    );
  },

  async startVirtualCam(backend: VirtualCamBackend, cfg: VideoOutputConfig): Promise<RuntimeTelemetry> {
    return callGo<RuntimeTelemetry>(
      "fisheye_lens/internal/service.VirtualCamService.Start",
      backend,
      cfg
    );
  },

  async stopVirtualCam(): Promise<void> {
    await callGo<void>("fisheye_lens/internal/service.VirtualCamService.Stop");
  },

  async updateVideoConfig(cfg: VideoOutputConfig): Promise<void> {
    if (!isWailsDesktop()) return;
    await callGo<void>(
      "fisheye_lens/internal/service.VirtualCamService.UpdateVideoConfig",
      cfg
    );
  },

  async listDrivers(): Promise<VirtualCamDriverStatus[]> {
    if (!isWailsDesktop()) return [];
    return callGo<VirtualCamDriverStatus[]>(
      "fisheye_lens/internal/service.VirtualCamService.ListDrivers"
    );
  },

  async registerDriver(dllPath: string): Promise<void> {
    await callGo<void>(
      "fisheye_lens/internal/service.VirtualCamService.RegisterDriver",
      dllPath
    );
  },

  async preflightVirtualCamStart(requestedBackend: VirtualCamBackend): Promise<VirtualCamPreflight> {
    if (!isWailsDesktop()) {
      const shouldSwitch = requestedBackend !== "fisheye-vcam";
      return {
        requestedBackend,
        recommendedBackend: "fisheye-vcam",
        targetBackend: "fisheye-vcam",
        targetDisplayName: "Fisheye Lens Camera",
        isPrimaryTarget: true,
        shouldSwitchPrimary: shouldSwitch,
        fallbackUnavailable: false,
        needsPermission: false,
        canFallbackUserMode: true,
        registrationScope: "system",
        dllPath: "",
        reason: shouldSwitch
          ? "当前选择了兼容备用后端，建议优先切换并推送至应用专属「Fisheye Lens Camera」。"
          : "浏览器预览模式：首要虚拟摄像头已就绪。",
        drivers: [],
      };
    }
    return callGo<VirtualCamPreflight>(
      "fisheye_lens/internal/service.VirtualCamService.PreflightStart",
      requestedBackend
    );
  },

  async requestDriverPermission(
    backend: VirtualCamBackend,
    dllPath = ""
  ): Promise<VirtualCamDriverStatus> {
    if (!isWailsDesktop()) {
      throw new Error("请在桌面端应用中申请 Windows 管理员系统级驱动注册权限");
    }
    return callGo<VirtualCamDriverStatus>(
      "fisheye_lens/internal/service.VirtualCamService.RequestDriverPermission",
      backend,
      dllPath
    );
  },

  async getTelemetry(): Promise<RuntimeTelemetry> {
    return callGo<RuntimeTelemetry>(
      "fisheye_lens/internal/service.VirtualCamService.GetTelemetry"
    );
  },

  async startRecording(videoCfg: VideoOutputConfig, encCfg: EncoderRecordConfig): Promise<string> {
    return callGo<string>(
      "fisheye_lens/internal/service.RecorderService.StartRecording",
      videoCfg,
      encCfg
    );
  },

  async stopRecording(): Promise<string> {
    return callGo<string>("fisheye_lens/internal/service.RecorderService.StopRecording");
  },

  async loadSettings(): Promise<AppSettings> {
    if (!isWailsDesktop()) {
      return readBrowserSettingsStore();
    }
    const loaded = await callGo<AppSettings>(
      "fisheye_lens/internal/service.SettingsService.LoadSettings"
    );
    return normalizeAppSettings(loaded);
  },

  async saveSettings(settings: AppSettings): Promise<AppSettings> {
    const clean = normalizeAppSettings(settings);
    writeBrowserSettingsStore(clean);
    if (!isWailsDesktop()) {
      return clean;
    }
    const saved = await callGo<AppSettings>(
      "fisheye_lens/internal/service.SettingsService.SaveSettings",
      clean
    );
    return normalizeAppSettings(saved);
  },

  async resetSettings(): Promise<AppSettings> {
    const defaults = normalizeAppSettings(DEFAULT_APP_SETTINGS);
    writeBrowserSettingsStore(defaults);
    if (!isWailsDesktop()) {
      return defaults;
    }
    const saved = await callGo<AppSettings>(
      "fisheye_lens/internal/service.SettingsService.ResetSettings"
    );
    return normalizeAppSettings(saved);
  },

  sendSettingsBeacon(settings: AppSettings): void {
    const clean = normalizeAppSettings(settings);
    writeBrowserSettingsStore(clean);
    if (!isWailsDesktop() || typeof navigator === "undefined") return;
    try {
      const payload = JSON.stringify(clean);
      if (typeof navigator.sendBeacon === "function") {
        const blob = new Blob([payload], { type: "application/json" });
        navigator.sendBeacon("/api/settings/save", blob);
      } else {
        void fetch("/api/settings/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
          keepalive: true,
        }).catch(() => {});
      }
    } catch {
      // 忽略窗口卸载阶段的网络异常
    }
  },
};

// 回退通道（Dedicated Worker / 主线程 WS）严格限制分片 <= 32KB：
// Base64(32768) = 43.7KB < Chromium Mojo 64KB 内联阈值，避免在 Wails CDP Network.enable 下触发 128KB Win32 Section 句柄泄漏。
const FALLBACK_WS_CHUNK_BYTES = 32768;
const MAX_FRAME_BUFFER_POOL = 6;
const MAX_BRIDGE_IN_FLIGHT = 2;

const FRAME_WS_WORKER_SCRIPT = `
let ws = null;
let targetUrl = "";
let closedByHost = false;
let streamingActive = false;
let reconnectTimer = null;
const CHUNK = ${FALLBACK_WS_CHUNK_BYTES};

function clearReconnect() {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  if (closedByHost || !targetUrl || reconnectTimer !== null) return;
  reconnectTimer = setTimeout(function () {
    reconnectTimer = null;
    openSocket();
  }, 1000);
}

function openSocket() {
  if (closedByHost || !targetUrl) return;
  clearReconnect();
  try {
    if (ws) {
      try { ws.onclose = null; ws.close(); } catch (e) {}
    }
    const sock = new WebSocket(targetUrl);
    sock.binaryType = "arraybuffer";
    sock.onopen = function () {
      if (ws === sock) {
        self.postMessage({ type: "state", open: true });
      }
    };
    sock.onmessage = function () {
      if (ws === sock) {
        self.postMessage({ type: "ack" });
      }
    };
    sock.onerror = function () {};
    sock.onclose = function () {
      if (ws === sock) {
        ws = null;
        self.postMessage({ type: "state", open: false });
        scheduleReconnect();
      }
    };
    ws = sock;
  } catch (e) {
    ws = null;
    self.postMessage({ type: "state", open: false });
    scheduleReconnect();
  }
}

self.onmessage = function (e) {
  const d = e.data || {};
  if (d.type === "connect") {
    closedByHost = false;
    targetUrl = d.url || "";
    openSocket();
  } else if (d.type === "active") {
    streamingActive = Boolean(d.active);
  } else if (d.type === "send") {
    const buf = d.buf;
    const totalLen = d.totalLen || (buf ? buf.byteLength : 0);
    let sent = false;
    if (streamingActive && buf && ws && ws.readyState === WebSocket.OPEN && ws.bufferedAmount < totalLen) {
      const u8 = new Uint8Array(buf, 0, totalLen);
      for (let off = 0; off < totalLen; off += CHUNK) {
        const end = off + CHUNK < totalLen ? off + CHUNK : totalLen;
        ws.send(u8.subarray(off, end));
      }
      sent = true;
    }
    if (buf) {
      self.postMessage({ type: "recycle", buf: buf, sent: sent }, [buf]);
    }
  } else if (d.type === "close") {
    closedByHost = true;
    streamingActive = false;
    clearReconnect();
    if (ws) {
      try { ws.onclose = null; ws.close(); } catch (err) {}
      ws = null;
    }
  }
};
`;

/**
 * FrameStreamClient 负责将渲染后的原始二进制 NV12 / RGBA 视频帧零 Base64 开销地推送至 Go 端 FrameIngestHub。
 *
 * 架构设计（根治 Wails v3 WebView2 长时间推流闪退与停止卡死）：
 * - 主力通道：本地回环隐藏 <iframe>（http://127.0.0.1:<port>/bridge）+ 双路同源 SharedWorker WebSocket +
 *   Transferable ArrayBuffer 零拷贝移交 + 端到端 4 字节 ACK 流控。
 *   由于 Chromium 页面级 CDP Target.setAutoAttach 不向 SharedWorker 注入 Network.enable，
 *   可彻底规避 128KB Mojo Section Win32 句柄泄漏与 Wails Fetch.requestPaused 控制面拥塞，
 *   支持 1080p60 持续数小时 0 句柄增长、0 内存增长与 <5ms UI/停止按钮响应；
 * - 安全回退：若环境不支持 SharedWorker，自动降级为 32KB 分片 Dedicated Worker（低于 64KB Mojo 共享内存阈值，同样零句柄泄漏）。
 */
export class FrameStreamClient {
  private bridgeIframe: HTMLIFrameElement | null = null;
  private bridgeOpen = false;
  private bridgeInFlight = 0;
  private bridgeLastSendMs = 0;
  private bridgeFallbackTimer: number | null = null;
  private bridgeMsgHandler: ((ev: MessageEvent) => void) | null = null;

  private worker: Worker | null = null;
  private workerBlobUrl: string | null = null;
  private workerOpen = false;
  private awaitingAck = false;
  private lastSendMs = 0;

  private fallbackWs: WebSocket | null = null;
  private bridgeUrl = "";
  private wsUrl = "";
  private httpUrl = "";
  private token = "";
  private seq = 0;
  private active = false;

  private bufferByteLen = 0;
  private freeBuffers: ArrayBuffer[] = [];
  private activeBuffer: ArrayBuffer | null = null;

  private httpInFlight = false;
  private lastReconnectMs = 0;

  configure(wsUrl: string, httpUrl: string, token: string, bridgeUrl = "") {
    this.httpUrl = httpUrl;
    this.token = token;
    const wsChanged = Boolean(wsUrl && wsUrl !== this.wsUrl);
    const bridgeChanged = Boolean(bridgeUrl && bridgeUrl !== this.bridgeUrl);
    if (wsUrl) this.wsUrl = wsUrl;
    if (bridgeUrl) this.bridgeUrl = bridgeUrl;

    if (bridgeChanged || (wsChanged && !this.bridgeIframe && !this.worker)) {
      this.connectTransports();
    }
  }

  /**
   * 同步控制推流开关状态：关闭时立即拦截新帧并向中继层下发 pause，确保停止推流瞬间中断、零残留帧发送。
   */
  setActive(active: boolean) {
    this.active = active;
    if (!active) {
      this.bridgeInFlight = 0;
      this.awaitingAck = false;
      this.activeBuffer = null;
    }
    if (this.bridgeIframe?.contentWindow) {
      try {
        this.bridgeIframe.contentWindow.postMessage({ type: "active", active }, "*");
      } catch {
        // 忽略 iframe 尚未挂载完成的瞬时异常
      }
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: "active", active });
      } catch {
        // 忽略清理期间异常
      }
    }
  }

  isActive(): boolean {
    return this.active;
  }

  private buildAckWsUrl(): string {
    if (!this.wsUrl) return "";
    return this.wsUrl.includes("?") ? `${this.wsUrl}&ack=1` : `${this.wsUrl}?ack=1`;
  }

  private connectTransports() {
    if (this.bridgeUrl && typeof document !== "undefined" && typeof window !== "undefined") {
      this.mountLoopbackBridge();
      return;
    }
    this.connectFallbackWorker();
  }

  private clearBridgeFallbackTimer() {
    if (this.bridgeFallbackTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(this.bridgeFallbackTimer);
      this.bridgeFallbackTimer = null;
    }
  }

  private mountLoopbackBridge() {
    this.teardownBridge();
    this.teardownWorker();

    const iframe = document.createElement("iframe");
    iframe.style.cssText =
      "display:none;width:0;height:0;border:0;position:fixed;left:-9999px;top:-9999px;pointer-events:none;";
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;

    const handler = (ev: MessageEvent) => {
      if (!this.bridgeIframe || ev.source !== this.bridgeIframe.contentWindow) return;
      const msg = ev.data || {};
      if (msg.type === "bridge-unsupported") {
        this.teardownBridge();
        this.connectFallbackWorker();
        return;
      }
      if (msg.type === "bridge-state") {
        this.bridgeOpen = Boolean(msg.open);
        if (this.bridgeOpen) {
          this.clearBridgeFallbackTimer();
          this.bridgeInFlight = 0;
          try {
            this.bridgeIframe.contentWindow?.postMessage({ type: "active", active: this.active }, "*");
          } catch {
            // ignore
          }
        }
        return;
      }
      if (msg.type === "recycle") {
        if (this.bridgeInFlight > 0) {
          this.bridgeInFlight--;
        }
        if (msg.buf instanceof ArrayBuffer) {
          this.recycleBuffer(msg.buf);
        }
      }
    };

    this.bridgeMsgHandler = handler;
    window.addEventListener("message", handler);
    this.bridgeIframe = iframe;
    iframe.src = this.bridgeUrl;
    document.body.appendChild(iframe);

    // 若 2.5 秒内回环 SharedWorker 中继未就绪，自动降级至 32KB 安全分片 Worker
    this.bridgeFallbackTimer = window.setTimeout(() => {
      this.bridgeFallbackTimer = null;
      if (!this.bridgeOpen) {
        this.teardownBridge();
        this.connectFallbackWorker();
      }
    }, 2500);
  }

  private teardownBridge() {
    this.clearBridgeFallbackTimer();
    if (this.bridgeIframe) {
      try {
        this.bridgeIframe.contentWindow?.postMessage({ type: "close" }, "*");
      } catch {
        // ignore
      }
      try {
        this.bridgeIframe.remove();
      } catch {
        // ignore
      }
      this.bridgeIframe = null;
    }
    if (this.bridgeMsgHandler && typeof window !== "undefined") {
      window.removeEventListener("message", this.bridgeMsgHandler);
      this.bridgeMsgHandler = null;
    }
    this.bridgeOpen = false;
    this.bridgeInFlight = 0;
  }

  private connectFallbackWorker() {
    if (!this.wsUrl) return;
    if (typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof URL !== "undefined") {
      try {
        if (!this.worker) {
          this.workerBlobUrl = URL.createObjectURL(
            new Blob([FRAME_WS_WORKER_SCRIPT], { type: "application/javascript" })
          );
          const w = new Worker(this.workerBlobUrl);
          w.onmessage = (ev: MessageEvent) => {
            const msg = ev.data || {};
            if (msg.type === "state") {
              this.workerOpen = Boolean(msg.open);
              this.awaitingAck = false;
            } else if (msg.type === "ack") {
              this.awaitingAck = false;
            } else if (msg.type === "recycle") {
              if (!msg.sent) {
                this.awaitingAck = false;
              }
              if (msg.buf instanceof ArrayBuffer) {
                this.recycleBuffer(msg.buf);
              }
            }
          };
          this.worker = w;
        }
        this.workerOpen = false;
        this.awaitingAck = false;
        this.worker.postMessage({ type: "active", active: this.active });
        this.worker.postMessage({ type: "connect", url: this.buildAckWsUrl() });
        return;
      } catch {
        this.teardownWorker();
      }
    }
    this.connectFallbackWebSocket();
  }

  private teardownWorker() {
    if (this.worker) {
      try {
        this.worker.postMessage({ type: "close" });
        this.worker.terminate();
      } catch {
        // 忽略清理异常
      }
      this.worker = null;
    }
    this.workerOpen = false;
    this.awaitingAck = false;
    if (this.workerBlobUrl) {
      try {
        URL.revokeObjectURL(this.workerBlobUrl);
      } catch {
        // 忽略清理异常
      }
      this.workerBlobUrl = null;
    }
  }

  private connectFallbackWebSocket() {
    if (!this.wsUrl) return;
    this.lastReconnectMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    try {
      if (this.fallbackWs) {
        this.fallbackWs.close();
      }
      const sock = new WebSocket(this.wsUrl);
      sock.binaryType = "arraybuffer";
      sock.onclose = () => {
        if (this.fallbackWs === sock) {
          this.fallbackWs = null;
        }
      };
      this.fallbackWs = sock;
    } catch {
      this.fallbackWs = null;
    }
  }

  private recycleBuffer(buf: ArrayBuffer) {
    if (buf.byteLength === this.bufferByteLen && this.freeBuffers.length < MAX_FRAME_BUFFER_POOL) {
      this.freeBuffers.push(buf);
    }
  }

  private acquirePacketBuffer(totalLen: number): ArrayBuffer {
    if (this.bufferByteLen !== totalLen) {
      this.bufferByteLen = totalLen;
      this.freeBuffers.length = 0;
      this.activeBuffer = null;
    }
    if (this.activeBuffer && this.activeBuffer.byteLength === totalLen) {
      return this.activeBuffer;
    }
    const buf = this.freeBuffers.pop() ?? new ArrayBuffer(totalLen);
    this.activeBuffer = buf;
    return buf;
  }

  /**
   * 获取位于 16 字节帧头之后的零拷贝像素写入视图，供 WebGL2 `getBufferSubData` 直接写入。
   */
  acquirePayloadBuffer(payloadByteLength: number): Uint8Array {
    const totalLen = PACKET_HEADER_BYTES + payloadByteLength;
    const buf = this.acquirePacketBuffer(totalLen);
    return new Uint8Array(buf, PACKET_HEADER_BYTES, payloadByteLength);
  }

  /**
   * 写入 16 字节帧头并零拷贝移交至零泄漏 SharedWorker 回环通道（或 32KB 安全回退通道）。
   */
  commitFrame(width: number, height: number, format: number, payloadByteLength: number) {
    if (!this.active) {
      this.activeBuffer = null;
      return;
    }

    const totalLen = PACKET_HEADER_BYTES + payloadByteLength;
    const buf = this.acquirePacketBuffer(totalLen);
    this.activeBuffer = null;

    const view = new DataView(buf, 0, PACKET_HEADER_BYTES);
    this.seq = (this.seq + 1) >>> 0;
    if (this.seq === 0) this.seq = 1;
    view.setUint32(0, PACKET_MAGIC, true);
    view.setUint16(4, width, true);
    view.setUint16(6, height, true);
    view.setUint8(8, format);
    view.setUint8(9, 0);
    view.setUint8(10, 0);
    view.setUint8(11, 0);
    view.setUint32(12, this.seq, true);

    const now = typeof performance !== "undefined" ? performance.now() : Date.now();

    // 主力通道：本地回环 <iframe> + 双路同源 SharedWorker（0 CDP Network 事件、0 Win32 Section 句柄泄漏）
    if (this.bridgeOpen && this.bridgeIframe?.contentWindow) {
      if (this.bridgeInFlight >= MAX_BRIDGE_IN_FLIGHT && now - this.bridgeLastSendMs < 1200) {
        this.recycleBuffer(buf);
        return;
      }
      if (now - this.bridgeLastSendMs >= 1200) {
        this.bridgeInFlight = 0;
      }
      this.bridgeInFlight++;
      this.bridgeLastSendMs = now;
      try {
        this.bridgeIframe.contentWindow.postMessage({ type: "send", buf, totalLen }, "*", [buf]);
      } catch {
        this.bridgeInFlight = Math.max(0, this.bridgeInFlight - 1);
        this.recycleBuffer(buf);
      }
      return;
    }

    // 若回环桥接仍在初始化（<2.5s），暂丢弃首几帧而不抢建冗余连接
    if (this.bridgeIframe && !this.bridgeOpen) {
      this.recycleBuffer(buf);
      return;
    }

    // 回退通道 1：32KB 安全分片 Dedicated Worker + ACK 流控
    if (this.worker && this.workerOpen) {
      if (this.awaitingAck && now - this.lastSendMs < 1500) {
        this.recycleBuffer(buf);
        return;
      }
      this.awaitingAck = true;
      this.lastSendMs = now;
      this.worker.postMessage({ type: "send", buf, totalLen }, [buf]);
      return;
    }

    // 回退通道 2：单线程 32KB 安全分片 WebSocket
    if (this.fallbackWs && this.fallbackWs.readyState === WebSocket.OPEN) {
      if (this.fallbackWs.bufferedAmount === 0) {
        const u8 = new Uint8Array(buf, 0, totalLen);
        for (let off = 0; off < totalLen; off += FALLBACK_WS_CHUNK_BYTES) {
          const end = off + FALLBACK_WS_CHUNK_BYTES < totalLen ? off + FALLBACK_WS_CHUNK_BYTES : totalLen;
          this.fallbackWs.send(u8.subarray(off, end));
        }
      }
      this.recycleBuffer(buf);
      return;
    }

    if (
      !this.bridgeIframe &&
      !this.worker &&
      this.wsUrl &&
      (!this.fallbackWs || this.fallbackWs.readyState === WebSocket.CLOSED) &&
      now - this.lastReconnectMs >= 1000
    ) {
      this.connectFallbackWebSocket();
    }

    // 回退通道 3：Wails AssetServer 同源二进制 POST
    if (this.httpUrl && !this.httpInFlight) {
      this.httpInFlight = true;
      fetch(this.httpUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Frame-Token": this.token,
        },
        body: buf.slice(0),
      })
        .catch(() => {})
        .finally(() => {
          this.httpInFlight = false;
        });
    }
    this.recycleBuffer(buf);
  }

  sendFrame(width: number, height: number, format: number, payload: Uint8Array) {
    if (!this.active) return;
    const dst = this.acquirePayloadBuffer(payload.byteLength);
    dst.set(payload);
    this.commitFrame(width, height, format, payload.byteLength);
  }

  close() {
    this.active = false;
    this.teardownBridge();
    this.teardownWorker();
    if (this.fallbackWs) {
      this.fallbackWs.close();
      this.fallbackWs = null;
    }
    this.freeBuffers.length = 0;
    this.activeBuffer = null;
  }
}

export const globalFrameStreamer = new FrameStreamClient();

function n4(v: number): string {
  const rounded = Math.round(v * 10000) / 10000;
  const raw = rounded.toFixed(4).replace(/0+$/, "");
  return raw.endsWith(".") ? `${raw}0` : raw;
}

function padMacro(val: string, width = 9): string {
  return val.length >= width ? val : val.padEnd(width, " ");
}

function rimStyleCode(style: FisheyeParams["rimStyle"]): number {
  switch (style) {
    case "rainbow":
      return 1;
    case "manhole":
      return 2;
    case "lensbarrel":
      return 3;
    case "neon":
      return 4;
    case "filmburn":
      return 5;
    case "frost":
      return 6;
    case "radar":
      return 7;
    case "cateye":
      return 8;
    default:
      return 0;
  }
}

function generateFallbackShader(p: FisheyeParams): string {
  const aspect = p.srcAspect > 0.05 ? p.srcAspect : 0.5625;
  const rotNorm = ((Math.round(p.rotateDeg) % 360) + 360) % 360;
  const rotDeg = rotNorm === 90 || rotNorm === 180 || rotNorm === 270 ? rotNorm : 0;
  const hasRotate = rotDeg !== 0;
  const hasTemp = Math.abs(p.temperature) > 0.0005;
  const hasRimGlow = p.rimGlow > 0.0005;
  const code = rimStyleCode(p.rimStyle);
  const hasRimStyle = code > 0 && p.rimIntensity > 0.0005;

  const lines: string[] = [
    "// ============================================================================",
    "//  圆形鱼眼 / 小圆镜  —  OBS 着色器滤镜 (obs-shaderfilter by Exeldro)",
    "//  由 Fisheye Lens Studio 桌面工作台生成导出",
    "//  用法：来源 → 滤镜 → ＋ → 「用户自定义着色器」→ 加载本文件",
    "// ============================================================================",
    "",
    "uniform float4x4 worldViewProj;",
    "uniform float elapsed_time;",
    "",
    `#define SRC_ASPECT   ${padMacro(n4(aspect))} // 源画面 宽/高`,
    `#define CIRCLE_R     ${padMacro(n4(p.circleR))} // 圆的直径 = 画面短边 × CIRCLE_R`,
    `#define FISHEYE      ${padMacro(n4(p.fisheye))} // 鱼眼强度，0 = 不变形`,
    `#define ZOOM         ${padMacro(n4(p.zoom))} // 圆内放大`,
    `#define FEATHER      ${padMacro(n4(p.feather))} // 圆边羽化`,
    `#define VIGNETTE     ${padMacro(n4(p.vignette))} // 暗角`,
    `#define RIM_DARK     ${padMacro(n4(p.rimDark))} // 镜筒黑边`,
    `#define EDGE_BLUR    ${padMacro(n4(p.edgeBlur))} // 边缘模糊`,
    `#define CHROMA       ${padMacro(n4(p.chroma))} // 色散`,
    `#define TRANSPARENT  ${padMacro(p.transparent ? "1" : "0")} // 1 = 圆外透明，0 = 圆外纯黑`,
  ];

  if (hasRotate) {
    lines.push(
      `#define ROTATE_DEG   ${padMacro(String(rotDeg))} // 源画面顺时针旋转 (90 / 180 / 270)`
    );
  }
  if (hasTemp) {
    lines.push(
      `#define TEMPERATURE  ${padMacro(n4(p.temperature))} // 冷暖色温偏移 (-0.5..0.5)`
    );
  }
  if (hasRimGlow) {
    lines.push(
      `#define RIM_GLOW     ${padMacro(n4(p.rimGlow))} // 光学玻璃/霓虹镜圈光环 (0.0..1.0)`
    );
  }
  if (hasRimStyle) {
    lines.push(
      `#define RIM_STYLE     ${padMacro(String(code), 8)} // 镜圈特效：${p.rimStyle} (完整程序化镜圈 HLSL 请在桌面端导出)`,
      `#define RIM_INTENSITY ${padMacro(n4(p.rimIntensity), 8)} // 镜圈特效强度 (0.0..1.5)`,
      `#define RIM_WIDTH     ${padMacro(n4(p.rimWidth > 0.05 ? p.rimWidth : 1.0), 8)} // 镜圈宽度倍率 (0.35..1.85)`,
      `#define RIM_HUE       ${padMacro(n4(p.rimHue), 8)} // 色调/相位旋转 (-180..180)`,
      `#define RIM_SPEED     ${padMacro(n4(p.rimSpeed), 8)} // 动态流速 (0.0..2.0)`
    );
  }

  lines.push(
    "",
    "float4 mainImage(VertData v_in) : TARGET",
    "{",
    "    float2 uv = v_in.uv;",
    "",
    "    float2 p = (uv - 0.5) * float2(2.0, 2.0 / SRC_ASPECT);",
    "    float  r = length(p);",
    "",
    "    float R = min(1.0, 1.0 / SRC_ASPECT) * CIRCLE_R;",
    "    float t = r / R;",
    "",
    "    float  tt = clamp(t, 0.0, 1.0);",
    "    float  S  = tt;",
    "    if (FISHEYE > 0.001) {",
    "        S = (exp(FISHEYE * tt) - 1.0) / (exp(FISHEYE) - 1.0);",
    "    }",
    "    S = S / ZOOM;",
    "",
    "    float2 dir  = p / max(r, 0.00001);"
  );

  if (hasRotate) {
    lines.push(
      "    // 源画面顺时针象限旋转采样",
      "    if (ROTATE_DEG == 90) {",
      "        dir = float2(dir.y, -dir.x);",
      "    } else if (ROTATE_DEG == 180) {",
      "        dir = -dir;",
      "    } else if (ROTATE_DEG == 270) {",
      "        dir = float2(-dir.y, dir.x);",
      "    }"
    );
  }

  lines.push(
    "    float2 suv  = 0.5 + dir * S * 0.5;",
    "",
    "    float4 col = image.Sample(textureSampler, suv);",
    "",
    "    if (EDGE_BLUR > 0.001) {",
    "        float ba = EDGE_BLUR * smoothstep(0.50, 1.0, tt) * 0.02;",
    "        col += image.Sample(textureSampler, suv + dir * ba);",
    "        col += image.Sample(textureSampler, suv - dir * ba);",
    "        col *= 0.3333333;",
    "    }",
    "",
    "    if (CHROMA > 0.001) {",
    "        float2 off = dir * tt * tt * 0.012 * CHROMA;",
    "        col.r = image.Sample(textureSampler, suv + off).r;",
    "        col.b = image.Sample(textureSampler, suv - off).b;",
    "    }"
  );

  if (hasTemp) {
    lines.push(
      "",
      "    // 冷暖色温微调",
      "    if (abs(TEMPERATURE) > 0.001) {",
      "        col.r = saturate(col.r + TEMPERATURE * 0.14);",
      "        col.g = saturate(col.g + TEMPERATURE * 0.02);",
      "        col.b = saturate(col.b - TEMPERATURE * 0.16);",
      "    }"
    );
  }

  lines.push(
    "",
    "    col.rgb *= 1.0 - VIGNETTE * pow(tt, 4.0);",
    "    col.rgb *= 1.0 - RIM_DARK * smoothstep(0.90, 1.0, tt);",
    "",
    "    float mask = 1.0 - smoothstep(1.0 - FEATHER, 1.0, t);",
    "    col.rgb *= mask;",
    "    col.a = (TRANSPARENT == 1) ? mask : 1.0;"
  );

  if (hasRimGlow) {
    lines.push(
      "",
      "    // 镜圈边缘光学流光/霓虹光环",
      "    if (RIM_GLOW > 0.001) {",
      "        float rimHalo = smoothstep(0.84, 0.985, tt) * (1.0 - smoothstep(0.985, 1.01, t));",
      "        col.rgb = saturate(col.rgb + float3(0.55, 0.78, 1.0) * (rimHalo * RIM_GLOW * 0.45));",
      "    }"
    );
  }

  lines.push(
    "",
    "    return col;",
    "}",
    "",
    "technique Draw",
    "{",
    "    pass",
    "    {",
    "        vertex_shader = DefaultVertexShader;",
    "        pixel_shader  = mainImage;",
    "    }",
    "}",
    ""
  );

  return lines.join("\n");
}
