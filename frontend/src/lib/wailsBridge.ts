import { Call, Window } from "@wailsio/runtime";
import {
  DEFAULT_FISHEYE_PARAMS,
  type EncoderRecordConfig,
  type FisheyeParams,
  type Preset,
  type PresetCategory,
  type ResolvedTheme,
  type RuntimeTelemetry,
  type SystemCapabilities,
  type VideoOutputConfig,
  type VirtualCamBackend,
  type VirtualCamDriverStatus,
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

interface BrowserPresetStoreData {
  favorites: Record<string, boolean>;
  userPresets: Preset[];
}

let memoryPresetStore: BrowserPresetStoreData = {
  favorites: {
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
      id: "builtin-classic-circle",
      name: "标准 9:16 小圆镜",
      description: "复刻 obs-fisheye 默认手感：1.45 指数凸起 + 两侧高斯模糊压暗留白",
      category: "classic",
      tags: ["原版复刻", "9:16", "模糊底"],
      favorite: true,
      builtIn: true,
      updatedAt: now,
      params: { ...DEFAULT_FISHEYE_PARAMS },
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
        ...DEFAULT_FISHEYE_PARAMS,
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
            backend: "obs-sharedmem",
            displayName: "OBS Virtual Camera (浏览器预览模式)",
            clsid: "{A3FCE0F5-3493-419F-958A-ABA1250EC20B}",
            registered: false,
            dllPath: "",
            supportsAlpha: false,
            notes: "请在 Wails 桌面端运行以启用 Win32 共享内存虚拟摄像头推流",
          },
        ],
        frameStreamWsUrl: "",
        frameStreamHttp: "",
        frameStreamToken: "",
      };
    }
    return callGo<SystemCapabilities>(
      "fisheye_lens/internal/service.DeviceService.GetSystemCapabilities"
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
};

/**
 * FrameStreamClient 负责将渲染后的原始二进制 NV12 / RGBA 视频帧零 Base64 开销地推送至 Go 端 FrameIngestHub。
 * 优先走本地回环持久二进制 WebSocket，断连时自动回退至 Wails AssetServer 同源二进制 POST。
 */
export class FrameStreamClient {
  private ws: WebSocket | null = null;
  private wsUrl = "";
  private httpUrl = "";
  private token = "";
  private seq = 0;
  private packetBuffer: ArrayBuffer | null = null;
  private packetBytes: Uint8Array | null = null;
  private headerView: DataView | null = null;
  private httpInFlight = false;

  configure(wsUrl: string, httpUrl: string, token: string) {
    this.httpUrl = httpUrl;
    this.token = token;
    if (wsUrl && wsUrl !== this.wsUrl) {
      this.wsUrl = wsUrl;
      this.connectWebSocket();
    }
  }

  private connectWebSocket() {
    if (!this.wsUrl) return;
    try {
      if (this.ws) {
        this.ws.close();
      }
      const sock = new WebSocket(this.wsUrl);
      sock.binaryType = "arraybuffer";
      sock.onclose = () => {
        if (this.ws === sock) {
          this.ws = null;
        }
      };
      this.ws = sock;
    } catch {
      this.ws = null;
    }
  }

  sendFrame(width: number, height: number, format: number, payload: Uint8Array) {
    const totalLen = PACKET_HEADER_BYTES + payload.byteLength;
    if (!this.packetBuffer || this.packetBuffer.byteLength !== totalLen) {
      this.packetBuffer = new ArrayBuffer(totalLen);
      this.packetBytes = new Uint8Array(this.packetBuffer);
      this.headerView = new DataView(this.packetBuffer, 0, PACKET_HEADER_BYTES);
    }

    const view = this.headerView!;
    this.seq = (this.seq + 1) >>> 0;
    view.setUint32(0, PACKET_MAGIC, true);
    view.setUint16(4, width, true);
    view.setUint16(6, height, true);
    view.setUint8(8, format);
    view.setUint8(9, 0);
    view.setUint8(10, 0);
    view.setUint8(11, 0);
    view.setUint32(12, this.seq, true);

    this.packetBytes!.set(payload, PACKET_HEADER_BYTES);

    // 快速通道：本地回环持久二进制 WebSocket
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      // 背压保护：发送队列堆积超过约 2 帧时跳过当前帧，避免延迟累积
      if (this.ws.bufferedAmount < totalLen * 2) {
        this.ws.send(this.packetBuffer);
      }
      return;
    }

    if (this.wsUrl && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) {
      this.connectWebSocket();
    }

    // 回退通道：Wails AssetServer 同源二进制 POST
    if (this.httpUrl && !this.httpInFlight) {
      this.httpInFlight = true;
      fetch(this.httpUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Frame-Token": this.token,
        },
        body: this.packetBuffer.slice(0),
      })
        .catch(() => {})
        .finally(() => {
          this.httpInFlight = false;
        });
    }
  }

  close() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

export const globalFrameStreamer = new FrameStreamClient();

function n4(v: number): string {
  return String(Math.round(v * 10000) / 10000);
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
    default:
      return 0;
  }
}

function generateFallbackShader(p: FisheyeParams): string {
  const code = rimStyleCode(p.rimStyle);
  const rimDefines =
    code > 0 && p.rimIntensity > 0.001
      ? [
          `#define RIM_STYLE     ${code} // ${p.rimStyle} (完整 HLSL 程序化镜圈代码请在 Wails 桌面端导出)`,
          `#define RIM_INTENSITY ${n4(p.rimIntensity)}`,
          `#define RIM_WIDTH     ${n4(p.rimWidth)}`,
          `#define RIM_HUE       ${n4(p.rimHue)}`,
          `#define RIM_SPEED     ${n4(p.rimSpeed)}`,
        ]
      : [];

  return [
    "//  圆形鱼眼 / 小圆镜  —  OBS 着色器滤镜 (obs-shaderfilter)",
    "uniform float4x4 worldViewProj;",
    "uniform float elapsed_time;",
    "",
    `#define SRC_ASPECT   ${n4(p.srcAspect)}`,
    `#define CIRCLE_R     ${n4(p.circleR)}`,
    `#define FISHEYE      ${n4(p.fisheye)}`,
    `#define ZOOM         ${n4(p.zoom)}`,
    `#define FEATHER      ${n4(p.feather)}`,
    `#define VIGNETTE     ${n4(p.vignette)}`,
    `#define RIM_DARK     ${n4(p.rimDark)}`,
    `#define EDGE_BLUR    ${n4(p.edgeBlur)}`,
    `#define CHROMA       ${n4(p.chroma)}`,
    `#define RIM_GLOW     ${n4(p.rimGlow)}`,
    `#define TRANSPARENT  ${p.transparent ? 1 : 0}`,
    ...rimDefines,
    "",
    "float4 mainImage(VertData v_in) : TARGET {",
    "    float2 uv = v_in.uv;",
    "    float2 p = (uv - 0.5) * float2(2.0, 2.0 / SRC_ASPECT);",
    "    float r = length(p);",
    "    float R = min(1.0, 1.0 / SRC_ASPECT) * CIRCLE_R;",
    "    float t = r / R;",
    "    float tt = clamp(t, 0.0, 1.0);",
    "    float S = (FISHEYE > 0.001) ? ((exp(FISHEYE * tt) - 1.0) / (exp(FISHEYE) - 1.0)) : tt;",
    "    S /= ZOOM;",
    "    float2 dir = p / max(r, 0.00001);",
    "    float2 suv = 0.5 + dir * S * 0.5;",
    "    float4 col = image.Sample(textureSampler, suv);",
    "    if (EDGE_BLUR > 0.001) {",
    "        float ba = EDGE_BLUR * smoothstep(0.50, 1.0, tt) * 0.02;",
    "        col = (col + image.Sample(textureSampler, suv + dir * ba) + image.Sample(textureSampler, suv - dir * ba)) / 3.0;",
    "    }",
    "    if (CHROMA > 0.001) {",
    "        float2 off = dir * tt * tt * 0.012 * CHROMA;",
    "        col.r = image.Sample(textureSampler, suv + off).r;",
    "        col.b = image.Sample(textureSampler, suv - off).b;",
    "    }",
    "    col.rgb *= 1.0 - VIGNETTE * pow(tt, 4.0);",
    "    col.rgb *= 1.0 - RIM_DARK * smoothstep(0.90, 1.0, tt);",
    "    if (RIM_GLOW > 0.001) {",
    "        float halo = exp(-pow((t - 0.985) / 0.035, 2.0)) * RIM_GLOW;",
    "        col.rgb += float3(0.22, 0.58, 1.0) * halo * 0.65;",
    "    }",
    "    float mask = 1.0 - smoothstep(1.0 - FEATHER, 1.0, t);",
    "    col.rgb *= mask;",
    "    col.a = (TRANSPARENT == 1) ? mask : 1.0;",
    "    return col;",
    "}",
    "technique Draw { pass { vertex_shader = DefaultVertexShader; pixel_shader = mainImage; } }",
  ].join("\n");
}
