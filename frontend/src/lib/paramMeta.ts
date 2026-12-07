import {
  DEFAULT_FISHEYE_PARAMS,
  RIM_STYLE_META_MAP,
  type FisheyeParams,
  type RimStyle,
  type SidesMode,
} from "@/types/studio";

export type InspectorTab = "optics" | "texture" | "backdrop" | "transform";

export interface ParamFieldMeta {
  key: keyof FisheyeParams;
  label: string;
  tab: InspectorTab;
  group: string;
  format: (value: FisheyeParams[keyof FisheyeParams]) => string;
}

const SIDES_LABELS: Record<SidesMode, string> = {
  blur: "两侧模糊",
  ambient: "流光晕染",
  grid: "赛博暗格",
  black: "纯黑留白",
  white: "纯白画廊",
  custom: "自定义色",
};

const fmtFixed =
  (digits: number, unit = "") =>
  (v: FisheyeParams[keyof FisheyeParams]) =>
    `${Number(v ?? 0).toFixed(digits)}${unit}`;

export const FISHEYE_PARAM_META: Record<keyof FisheyeParams, ParamFieldMeta> = {
  fisheye: {
    key: "fisheye",
    label: "鱼眼强度",
    tab: "optics",
    group: "optics",
    format: fmtFixed(2),
  },
  zoom: {
    key: "zoom",
    label: "圆内放大",
    tab: "optics",
    group: "optics",
    format: fmtFixed(2, "×"),
  },
  circleR: {
    key: "circleR",
    label: "圆径大小",
    tab: "optics",
    group: "optics",
    format: fmtFixed(2),
  },
  circleScale: {
    key: "circleScale",
    label: "画布放大倍率",
    tab: "optics",
    group: "optics",
    format: fmtFixed(2, "×"),
  },
  feather: {
    key: "feather",
    label: "圆周羽化",
    tab: "optics",
    group: "optics",
    format: fmtFixed(3),
  },

  rimStyle: {
    key: "rimStyle",
    label: "镜圈特效",
    tab: "texture",
    group: "rimFx",
    format: (v) => RIM_STYLE_META_MAP[(v as RimStyle) || "classic"]?.label ?? String(v),
  },
  rimIntensity: {
    key: "rimIntensity",
    label: "特效强度",
    tab: "texture",
    group: "rimFx",
    format: fmtFixed(2),
  },
  rimWidth: {
    key: "rimWidth",
    label: "边缘宽度",
    tab: "texture",
    group: "rimFx",
    format: fmtFixed(2, "×"),
  },
  rimHue: {
    key: "rimHue",
    label: "色调偏移",
    tab: "texture",
    group: "rimFx",
    format: fmtFixed(0, "°"),
  },
  rimSpeed: {
    key: "rimSpeed",
    label: "动态流速",
    tab: "texture",
    group: "rimFx",
    format: fmtFixed(2),
  },

  vignette: {
    key: "vignette",
    label: "中心暗角",
    tab: "texture",
    group: "barrel",
    format: fmtFixed(2),
  },
  rimDark: {
    key: "rimDark",
    label: "镜筒黑圈",
    tab: "texture",
    group: "barrel",
    format: fmtFixed(2),
  },
  edgeBlur: {
    key: "edgeBlur",
    label: "边缘模糊",
    tab: "texture",
    group: "barrel",
    format: fmtFixed(2),
  },
  chroma: {
    key: "chroma",
    label: "边缘色散",
    tab: "texture",
    group: "barrel",
    format: fmtFixed(2),
  },
  rimGlow: {
    key: "rimGlow",
    label: "微光环叠加",
    tab: "texture",
    group: "barrel",
    format: fmtFixed(2),
  },

  transparent: {
    key: "transparent",
    label: "圆外透明通道",
    tab: "texture",
    group: "alpha",
    format: (v) => (v ? "开启" : "关闭"),
  },

  sidesMode: {
    key: "sidesMode",
    label: "留白填充模式",
    tab: "backdrop",
    group: "backdrop",
    format: (v) => SIDES_LABELS[v as SidesMode] ?? String(v),
  },
  bgBlur: {
    key: "bgBlur",
    label: "高斯模糊半径",
    tab: "backdrop",
    group: "backdrop",
    format: fmtFixed(0, " px"),
  },
  bgDark: {
    key: "bgDark",
    label: "背景压暗强度",
    tab: "backdrop",
    group: "backdrop",
    format: fmtFixed(2),
  },
  customBgColor: {
    key: "customBgColor",
    label: "背景填充色",
    tab: "backdrop",
    group: "backdrop",
    format: (v) => String(v || "#09090b").toUpperCase(),
  },

  rotateDeg: {
    key: "rotateDeg",
    label: "画面旋转角度",
    tab: "transform",
    group: "geometry",
    format: fmtFixed(0, "°"),
  },
  cropMode: {
    key: "cropMode",
    label: "源画面预裁剪",
    tab: "transform",
    group: "geometry",
    format: (v) => (v === "source" ? "原始比例" : String(v)),
  },
  srcAspect: {
    key: "srcAspect",
    label: "源宽高比",
    tab: "transform",
    group: "geometry",
    format: fmtFixed(4),
  },
  panX: {
    key: "panX",
    label: "水平平移",
    tab: "transform",
    group: "geometry",
    format: fmtFixed(3),
  },
  panY: {
    key: "panY",
    label: "垂直平移",
    tab: "transform",
    group: "geometry",
    format: fmtFixed(3),
  },
  mirrorX: {
    key: "mirrorX",
    label: "水平镜像翻转",
    tab: "transform",
    group: "geometry",
    format: (v) => (v ? "开启" : "关闭"),
  },
  flipY: {
    key: "flipY",
    label: "垂直倒置翻转",
    tab: "transform",
    group: "geometry",
    format: (v) => (v ? "开启" : "关闭"),
  },

  temperature: {
    key: "temperature",
    label: "色温冷暖",
    tab: "transform",
    group: "color",
    format: fmtFixed(2),
  },
  brightness: {
    key: "brightness",
    label: "亮度",
    tab: "transform",
    group: "color",
    format: fmtFixed(2),
  },
  contrast: {
    key: "contrast",
    label: "对比度",
    tab: "transform",
    group: "color",
    format: fmtFixed(2),
  },
  saturation: {
    key: "saturation",
    label: "饱和度",
    tab: "transform",
    group: "color",
    format: fmtFixed(2),
  },
};

export const ALL_PARAM_KEYS = Object.keys(FISHEYE_PARAM_META) as Array<keyof FisheyeParams>;

export const PARAM_GROUPS = {
  optics: ["fisheye", "zoom", "circleR", "circleScale", "feather"] as Array<keyof FisheyeParams>,
  rimFx: ["rimStyle", "rimIntensity", "rimWidth", "rimHue", "rimSpeed"] as Array<
    keyof FisheyeParams
  >,
  barrel: ["vignette", "rimDark", "edgeBlur", "chroma", "rimGlow"] as Array<keyof FisheyeParams>,
  alpha: ["transparent"] as Array<keyof FisheyeParams>,
  backdrop: ["sidesMode", "bgBlur", "bgDark", "customBgColor"] as Array<keyof FisheyeParams>,
  geometry: [
    "rotateDeg",
    "cropMode",
    "srcAspect",
    "panX",
    "panY",
    "mirrorX",
    "flipY",
  ] as Array<keyof FisheyeParams>,
  color: ["temperature", "brightness", "contrast", "saturation"] as Array<keyof FisheyeParams>,
};

export const TAB_PARAM_KEYS: Record<InspectorTab, Array<keyof FisheyeParams>> = {
  optics: [...PARAM_GROUPS.optics],
  texture: [...PARAM_GROUPS.rimFx, ...PARAM_GROUPS.barrel, ...PARAM_GROUPS.alpha],
  backdrop: [...PARAM_GROUPS.backdrop],
  transform: [...PARAM_GROUPS.geometry, ...PARAM_GROUPS.color],
};

export const TAB_LABELS: Record<InspectorTab, string> = {
  optics: "鱼眼光学",
  texture: "镜头质感",
  backdrop: "两侧留白",
  transform: "裁剪色彩",
};

/**
 * 按与 areFisheyeParamsEqual 严格一致的规则比较单个光学参数键是否相等。
 */
export function isParamKeyEqual(
  a: FisheyeParams,
  b: FisheyeParams,
  key: keyof FisheyeParams
): boolean {
  if (key === "customBgColor") {
    return (a.customBgColor || "").toLowerCase() === (b.customBgColor || "").toLowerCase();
  }
  if (key === "rimStyle") {
    return (a.rimStyle || "classic") === (b.rimStyle || "classic");
  }
  if (
    key === "transparent" ||
    key === "sidesMode" ||
    key === "cropMode" ||
    key === "mirrorX" ||
    key === "flipY"
  ) {
    return a[key] === b[key];
  }
  const va = Number(a[key] ?? 0);
  const vb = Number(b[key] ?? 0);
  return Math.abs(va - vb) <= 1e-3;
}

export interface ParamDiffItem {
  key: keyof FisheyeParams;
  label: string;
  tab: InspectorTab;
  baselineText: string;
  currentText: string;
}

export function getChangedParamKeys(
  current: FisheyeParams,
  baseline: FisheyeParams,
  keys: Array<keyof FisheyeParams> = ALL_PARAM_KEYS
): Array<keyof FisheyeParams> {
  return keys.filter((key) => !isParamKeyEqual(current, baseline, key));
}

export function getChangedParamItems(
  current: FisheyeParams,
  baseline: FisheyeParams,
  keys: Array<keyof FisheyeParams> = ALL_PARAM_KEYS
): ParamDiffItem[] {
  return getChangedParamKeys(current, baseline, keys).map((key) => {
    const meta = FISHEYE_PARAM_META[key];
    return {
      key,
      label: meta.label,
      tab: meta.tab,
      baselineText: meta.format(baseline[key]),
      currentText: meta.format(current[key]),
    };
  });
}

export function getGroupResetState(
  current: FisheyeParams,
  baseline: FisheyeParams,
  keys: Array<keyof FisheyeParams>
): {
  diffFromPreset: number;
  diffFromDefault: number;
  canReset: boolean;
  resetTarget: "preset" | "default";
} {
  const diffFromPreset = getChangedParamKeys(current, baseline, keys).length;
  const diffFromDefault = getChangedParamKeys(current, DEFAULT_FISHEYE_PARAMS, keys).length;
  if (diffFromPreset > 0) {
    return {
      diffFromPreset,
      diffFromDefault,
      canReset: true,
      resetTarget: "preset",
    };
  }
  return {
    diffFromPreset: 0,
    diffFromDefault,
    canReset: diffFromDefault > 0,
    resetTarget: "default",
  };
}
