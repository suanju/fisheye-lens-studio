export type SidesMode = "blur" | "ambient" | "grid" | "black" | "white" | "custom";
export type RimStyle =
  | "cateye"
  | "classic"
  | "rainbow"
  | "manhole"
  | "lensbarrel"
  | "neon"
  | "filmburn"
  | "frost"
  | "radar";
export type CropMode = "9:16" | "3:4" | "1:1" | "source";
export type ThemeMode = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

export interface RimStyleMeta {
  value: RimStyle;
  label: string;
  shortLabel: string;
  tagline: string;
  hueHint: string;
  defaultIntensity: number;
  defaultWidth: number;
  defaultSpeed: number;
}

export const RIM_STYLE_CATALOG: RimStyleMeta[] = [
  {
    value: "cateye",
    label: "实体猫眼",
    shortLabel: "猫眼",
    tagline: "1:1 外置鱼眼琥珀冰蓝折射与柔焦镜筒",
    hueHint: "微调玻璃边缘折射色散与暗调镜筒色调",
    defaultIntensity: 1.0,
    defaultWidth: 1.0,
    defaultSpeed: 0.0,
  },
  {
    value: "classic",
    label: "经典黑边",
    shortLabel: "黑边",
    tagline: "原版纯净光学黑圈镜筒",
    hueHint: "标准黑边模式不受相位影响",
    defaultIntensity: 0.85,
    defaultWidth: 1.0,
    defaultSpeed: 0.0,
  },
  {
    value: "rainbow",
    label: "棱镜彩虹",
    shortLabel: "彩虹",
    tagline: "真实广角镜片色散七彩光晕",
    hueHint: "旋转光谱色相分布（0° 为暖红内圈 → 靛蓝外圈）",
    defaultIntensity: 1.0,
    defaultWidth: 1.05,
    defaultSpeed: 0.2,
  },
  {
    value: "manhole",
    label: "铸铁井盖",
    shortLabel: "井盖",
    tagline: "街头工业防滑齿纹与锈蚀铸铁",
    hueHint: "冷湿枪灰铸铁 ↔ 复古锈铜 ↔ 潮湿苔藓绿锈",
    defaultIntensity: 1.0,
    defaultWidth: 1.05,
    defaultSpeed: 0.0,
  },
  {
    value: "lensbarrel",
    label: "金属镜筒",
    shortLabel: "镜筒",
    tagline: "拉丝阳极氧化铝滚花与镀膜反光",
    hueHint: "切换镜筒装饰金环/红环与光学镀膜色调",
    defaultIntensity: 0.95,
    defaultWidth: 1.0,
    defaultSpeed: 0.0,
  },
  {
    value: "neon",
    label: "赛博流光",
    shortLabel: "流光",
    tagline: "双色等离子霓虹与悬浮光弧",
    hueHint: "切换青粉赛博 / 金橙脉冲 / 翡翠紫光双色调",
    defaultIntensity: 0.95,
    defaultWidth: 1.0,
    defaultSpeed: 0.65,
  },
  {
    value: "filmburn",
    label: "胶片漏光",
    shortLabel: "漏光",
    tagline: "复古 Lomo 红橙光晕与胶片暗边",
    hueHint: "微调暖红漏光色相与光斑分布位置",
    defaultIntensity: 0.92,
    defaultWidth: 1.08,
    defaultSpeed: 0.35,
  },
  {
    value: "frost",
    label: "冰晶霜华",
    shortLabel: "冰霜",
    tagline: "半透明结晶冰脉与冷调雪境霜边",
    hueHint: "冰川蓝白 ↔ 极光淡紫 ↔ 银白霜雪",
    defaultIntensity: 0.95,
    defaultWidth: 1.05,
    defaultSpeed: 0.28,
  },
  {
    value: "radar",
    label: "战术目镜",
    shortLabel: "目镜",
    tagline: "72 格精密方位刻度与扫描准星",
    hueHint: "战术冷白青 ↔ 夜视荧光绿 ↔ 热成像琥珀橙",
    defaultIntensity: 0.95,
    defaultWidth: 1.0,
    defaultSpeed: 0.45,
  },
];

export const RIM_STYLE_META_MAP: Record<RimStyle, RimStyleMeta> = RIM_STYLE_CATALOG.reduce(
  (acc, item) => {
    acc[item.value] = item;
    return acc;
  },
  {} as Record<RimStyle, RimStyleMeta>
);
export type SourceKind = "testcard" | "camera" | "image" | "video";
export type VirtualCamBackend = "fisheye-vcam" | "obs-sharedmem" | "unity-capture";
export type DriverRegistrationScope = "system" | "user" | "none";
export type VideoDeviceKind =
  | "physical"
  | "companion-virtual"
  | "thirdparty-virtual"
  | "privacy-placeholder"
  | "self-output";
export type CameraPermissionState =
  | "checking"
  | "granted"
  | "prompt"
  | "denied"
  | "unsupported";
export type PresetCategory =
  | "classic"
  | "portrait"
  | "cinema"
  | "creative"
  | "overlay"
  | "custom";

export const PRESET_CATEGORY_LABELS: Record<PresetCategory, string> = {
  classic: "经典",
  portrait: "人像",
  cinema: "胶片",
  creative: "创意",
  overlay: "挂件",
  custom: "自定义",
};

export interface FisheyeParams {
  srcAspect: number;
  circleR: number;
  fisheye: number;
  zoom: number;
  feather: number;
  vignette: number;
  rimDark: number;
  edgeBlur: number;
  chroma: number;
  transparent: boolean;
  sidesMode: SidesMode;
  customBgColor: string;
  bgBlur: number;
  bgDark: number;
  cropMode: CropMode;
  circleScale: number;
  panX: number;
  panY: number;
  rotateDeg: number;
  mirrorX: boolean;
  flipY: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  rimGlow: number;
  rimStyle: RimStyle;
  rimIntensity: number;
  rimWidth: number;
  rimHue: number;
  rimSpeed: number;
}

export interface VideoOutputConfig {
  canvasWidth: number;
  canvasHeight: number;
  fps: number;
  pixelFormat: "nv12" | "rgba";
  colorSpace: "rec709" | "rec601";
  colorRange: "partial" | "full";
  sharpness?: number;
}

export interface CaptureDecodeConfig {
  deviceId: string;
  deviceName: string;
  preferredWidth: number;
  preferredHeight: number;
  preferredFps: number;
  inputFormat: "auto" | "mjpeg" | "yuy2" | "nv12" | "h264";
  hardwareDecode: "auto" | "d3d11va" | "nvdec" | "qsv" | "software";
}

export interface EncoderRecordConfig {
  encoder: string;
  rateControl: "cbr" | "vbr" | "cqp";
  bitrateKbps: number;
  keyframeIntervalSec: number;
  preset: string;
  container: "mp4" | "mkv";
  outputDir: string;
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  category: PresetCategory;
  tags: string[];
  favorite: boolean;
  builtIn: boolean;
  updatedAt: string;
  params: FisheyeParams;
}

export interface VirtualCamDriverStatus {
  backend: VirtualCamBackend;
  displayName: string;
  clsid: string;
  registered: boolean;
  systemRegistered: boolean;
  userRegistered: boolean;
  registrationScope: DriverRegistrationScope;
  recommended?: boolean;
  needsAdminUpgrade?: boolean;
  dllPath: string;
  supportsAlpha: boolean;
  occupiedExternally?: boolean;
  notes: string;
}

export interface VirtualCamPreflight {
  requestedBackend: VirtualCamBackend;
  recommendedBackend: VirtualCamBackend;
  targetBackend: VirtualCamBackend;
  targetDisplayName: string;
  isPrimaryTarget: boolean;
  shouldSwitchPrimary: boolean;
  fallbackUnavailable: boolean;
  needsPermission: boolean;
  canFallbackUserMode: boolean;
  registrationScope: DriverRegistrationScope;
  dllPath: string;
  reason: string;
  drivers: VirtualCamDriverStatus[];
}

export interface DirectShowDevice {
  name: string;
  alternativeName: string;
  isVirtual?: boolean;
  deviceKind?: VideoDeviceKind;
  clsid?: string;
  driverPath?: string;
  outputBackend?: VirtualCamBackend | "";
}

export interface VideoDeviceSnapshot {
  directShowDevices: DirectShowDevice[];
  virtualCamDrivers: VirtualCamDriverStatus[];
  probedAt: string;
}

export interface SystemCapabilities {
  os: string;
  ffmpegAvailable: boolean;
  ffmpegPath: string;
  availableEncoders: string[];
  availableHwAccels: string[];
  directShowDevices: DirectShowDevice[];
  virtualCamDrivers: VirtualCamDriverStatus[];
  frameStreamWsUrl: string;
  frameStreamBridgeUrl?: string;
  frameStreamHttp: string;
  frameStreamToken: string;
}

export interface RuntimeTelemetry {
  virtualCamActive: boolean;
  virtualCamBackend: string;
  virtualCamDevice: string;
  recordingActive: boolean;
  recordingPath: string;
  recordingSeconds: number;
  targetFps: number;
  actualFps: number;
  framesSent: number;
  framesDropped: number;
  lastFrameLatencyMs: number;
  canvasWidth: number;
  canvasHeight: number;
  lastError: string;
}

export interface AppSettings {
  version: number;
  activePresetId: string;
  params: FisheyeParams;
  videoConfig: VideoOutputConfig;
  captureConfig: CaptureDecodeConfig;
  encoderConfig: EncoderRecordConfig;
  virtualCamBackend: VirtualCamBackend;
  themeMode: ThemeMode;
  presetDockOpen: boolean;
  hudVisible: boolean;
  compareMode: boolean;
  compareSplit: number;
  selectedCameraId: string;
  selectedCameraLabel: string;
  updatedAt?: string;
}

export const DEFAULT_FISHEYE_PARAMS: FisheyeParams = {
  srcAspect: 0.5625,
  circleR: 1.38,
  fisheye: 1.5,
  zoom: 1.04,
  feather: 0.026,
  vignette: 0.14,
  rimDark: 0.14,
  edgeBlur: 0.5,
  chroma: 0.14,
  transparent: false,
  sidesMode: "blur",
  customBgColor: "#09090b",
  bgBlur: 30,
  bgDark: 0.65,
  cropMode: "9:16",
  circleScale: 1.0,
  panX: 0.0,
  panY: 0.0,
  rotateDeg: 0,
  mirrorX: false,
  flipY: false,
  brightness: 0.0,
  contrast: 1.0,
  saturation: 1.0,
  temperature: 0.0,
  rimGlow: 0.0,
  rimStyle: "cateye",
  rimIntensity: 1.0,
  rimWidth: 1.0,
  rimHue: 0.0,
  rimSpeed: 0.0,
};

export const CLASSIC_FISHEYE_PARAMS: FisheyeParams = {
  srcAspect: 0.5625,
  circleR: 0.98,
  fisheye: 1.45,
  zoom: 1.12,
  feather: 0.012,
  vignette: 0.35,
  rimDark: 0.55,
  edgeBlur: 0.45,
  chroma: 0.0,
  transparent: false,
  sidesMode: "blur",
  customBgColor: "#09090b",
  bgBlur: 26,
  bgDark: 0.45,
  cropMode: "9:16",
  circleScale: 1.0,
  panX: 0.0,
  panY: 0.0,
  rotateDeg: 0,
  mirrorX: false,
  flipY: false,
  brightness: 0.0,
  contrast: 1.0,
  saturation: 1.0,
  temperature: 0.0,
  rimGlow: 0.0,
  rimStyle: "classic",
  rimIntensity: 0.85,
  rimWidth: 1.0,
  rimHue: 0.0,
  rimSpeed: 0.0,
};

export const DEFAULT_VIDEO_CONFIG: VideoOutputConfig = {
  canvasWidth: 1920,
  canvasHeight: 1080,
  fps: 30,
  pixelFormat: "nv12",
  colorSpace: "rec709",
  colorRange: "partial",
  sharpness: 0.45,
};

export const DEFAULT_CAPTURE_CONFIG: CaptureDecodeConfig = {
  deviceId: "",
  deviceName: "",
  preferredWidth: 0,
  preferredHeight: 0,
  preferredFps: 0,
  inputFormat: "mjpeg",
  hardwareDecode: "d3d11va",
};

export const DEFAULT_ENCODER_CONFIG: EncoderRecordConfig = {
  encoder: "h264_nvenc",
  rateControl: "cbr",
  bitrateKbps: 8000,
  keyframeIntervalSec: 2,
  preset: "veryfast",
  container: "mp4",
  outputDir: "recordings",
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  version: 2,
  activePresetId: "builtin-clipon-cateye",
  params: { ...DEFAULT_FISHEYE_PARAMS },
  videoConfig: { ...DEFAULT_VIDEO_CONFIG },
  captureConfig: { ...DEFAULT_CAPTURE_CONFIG },
  encoderConfig: { ...DEFAULT_ENCODER_CONFIG },
  virtualCamBackend: "fisheye-vcam",
  themeMode: "dark",
  presetDockOpen: true,
  hudVisible: true,
  compareMode: false,
  compareSplit: 0.5,
  selectedCameraId: "",
  selectedCameraLabel: "",
};

const NUMERIC_PARAM_KEYS: Array<keyof FisheyeParams> = [
  "srcAspect",
  "circleR",
  "fisheye",
  "zoom",
  "feather",
  "vignette",
  "rimDark",
  "edgeBlur",
  "chroma",
  "bgBlur",
  "bgDark",
  "circleScale",
  "panX",
  "panY",
  "rotateDeg",
  "brightness",
  "contrast",
  "saturation",
  "temperature",
  "rimGlow",
  "rimIntensity",
  "rimWidth",
  "rimHue",
  "rimSpeed",
];

export function areFisheyeParamsEqual(a: FisheyeParams, b: FisheyeParams): boolean {
  if (
    a.transparent !== b.transparent ||
    a.sidesMode !== b.sidesMode ||
    (a.rimStyle || "classic") !== (b.rimStyle || "classic") ||
    a.customBgColor.toLowerCase() !== b.customBgColor.toLowerCase() ||
    a.cropMode !== b.cropMode ||
    a.mirrorX !== b.mirrorX ||
    a.flipY !== b.flipY
  ) {
    return false;
  }
  for (const key of NUMERIC_PARAM_KEYS) {
    const va = Number(a[key] ?? 0);
    const vb = Number(b[key] ?? 0);
    if (Math.abs(va - vb) > 1e-3) {
      return false;
    }
  }
  return true;
}
