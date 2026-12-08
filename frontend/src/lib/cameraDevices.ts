import type { DirectShowDevice, VideoDeviceKind, VirtualCamBackend } from "@/types/studio";

export interface BrowserCameraOption {
  deviceId: string;
  groupId: string;
  label: string;
  hasRealLabel: boolean;
  isVirtual: boolean;
  deviceKind: VideoDeviceKind;
  outputBackend?: VirtualCamBackend | "";
  clsid?: string;
  driverPath?: string;
}

export interface CameraKindBadge {
  text: string;
  tone: "default" | "muted" | "warn";
  disabled: boolean;
  title: string;
}

const PREFERRED_CAMERA_STORAGE_KEY = "fisheye_lens_preferred_camera_label_v1";

const SELF_OUTPUT_FISHEYE_RE = /\bfisheye\s*lens\s*(virtual\s*)?camera\b/i;
const SELF_OUTPUT_OBS_RE = /\bobs\s*virtual\s*camera\b/i;
const SELF_OUTPUT_UNITY_RE = /\bunity\s*video\s*capture\b|\bunitycapture\b/i;
const PRIVACY_PLACEHOLDER_RE =
  /amd\s*privacy\s*view|eyeware[_\s-]*vcam|privacy\s*view|privacy\s*shutter|hp\s*privacy|lenovo\s*privacy/i;
const COMPANION_VIRTUAL_RE =
  /insta360\s*virtual|nvidia\s*broadcast|elgato\s*(virtual|camera\s*hub)|camo\b|reincubate|logi\s*(capture|tune)|epoccam|droidcam|iriun|ivcam|eos\s*webcam|imaging\s*edge\s*webcam|nikon\s*webcam|fujifilm\s*x\s*webcam|gopro\s*webcam|obsbot\s*virtual|dji\s*virtual/i;
const THIRDPARTY_VIRTUAL_RE =
  /webcastmate|manycam|xsplit|snap\s*camera|splitcam|prism\s*live|finecam|bilibili\s*virtual|douyin.*virtual|virtual\s*cam(era)?|virtualcamera|vcam\b|虚拟摄像头|虚拟视频|虚拟相机/i;

/**
 * 规范化摄像头名称以便将 Chromium WebRTC 标签（可能附带 "(2e1a:4c06)" USB VID:PID 后缀）
 * 与 Go 后端探测到的 Windows PnP / DirectShow FriendlyName 进行可靠匹配。
 */
export function normalizeCameraName(raw: string): string {
  return raw
    .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function classifyCameraLabel(
  rawLabel: string,
  backendDevices: DirectShowDevice[] = []
): {
  isVirtual: boolean;
  deviceKind: VideoDeviceKind;
  outputBackend: VirtualCamBackend | "";
  clsid?: string;
  driverPath?: string;
} {
  const clean = rawLabel.trim();
  if (!clean) {
    return { isVirtual: false, deviceKind: "physical", outputBackend: "" };
  }

  // 1. 优先查表匹配 Go 后端通过 Windows 注册表 CLSID / PnP 探测到的权威设备元数据
  const norm = normalizeCameraName(clean);
  const matched = backendDevices.find((d) => normalizeCameraName(d.name) === norm);
  if (matched && matched.deviceKind) {
    return {
      isVirtual: Boolean(matched.isVirtual ?? matched.deviceKind !== "physical"),
      deviceKind: matched.deviceKind,
      outputBackend: matched.outputBackend || "",
      clsid: matched.clsid,
      driverPath: matched.driverPath,
    };
  }

  // 2. 前端兜底启发式分类（兼容独立浏览器预览或尚未同步到后端的热插拔设备）
  if (SELF_OUTPUT_FISHEYE_RE.test(clean)) {
    return { isVirtual: true, deviceKind: "self-output", outputBackend: "fisheye-vcam" };
  }
  if (SELF_OUTPUT_OBS_RE.test(clean)) {
    return { isVirtual: true, deviceKind: "self-output", outputBackend: "obs-sharedmem" };
  }
  if (SELF_OUTPUT_UNITY_RE.test(clean)) {
    return { isVirtual: true, deviceKind: "self-output", outputBackend: "unity-capture" };
  }
  if (PRIVACY_PLACEHOLDER_RE.test(clean)) {
    return { isVirtual: true, deviceKind: "privacy-placeholder", outputBackend: "" };
  }
  if (COMPANION_VIRTUAL_RE.test(clean)) {
    return { isVirtual: true, deviceKind: "companion-virtual", outputBackend: "" };
  }
  if (THIRDPARTY_VIRTUAL_RE.test(clean)) {
    return { isVirtual: true, deviceKind: "thirdparty-virtual", outputBackend: "" };
  }
  return { isVirtual: false, deviceKind: "physical", outputBackend: "" };
}

export function cameraPriorityScore(kind: VideoDeviceKind): number {
  switch (kind) {
    case "physical":
      return 0;
    case "companion-virtual":
      return 1;
    case "thirdparty-virtual":
      return 2;
    case "privacy-placeholder":
      return 3;
    case "self-output":
      return 4;
    default:
      return 2;
  }
}

export function buildOrderedCameraList(
  mediaDevices: MediaDeviceInfo[],
  backendDevices: DirectShowDevice[] = []
): BrowserCameraOption[] {
  const videoInputs = mediaDevices.filter((d) => d.kind === "videoinput");
  const seenIds = new Set<string>();
  const parsed: Array<BrowserCameraOption & { _idx: number }> = [];

  for (let i = 0; i < videoInputs.length; i++) {
    const dev = videoInputs[i];
    const deviceId = dev.deviceId || "";
    if (deviceId && seenIds.has(deviceId)) {
      continue;
    }
    if (deviceId) {
      seenIds.add(deviceId);
    }

    const rawLabel = (dev.label || "").trim();
    const hasRealLabel = rawLabel.length > 0;
    const classified = hasRealLabel
      ? classifyCameraLabel(rawLabel, backendDevices)
      : { isVirtual: false, deviceKind: "physical" as VideoDeviceKind, outputBackend: "" as const };

    parsed.push({
      deviceId,
      groupId: dev.groupId || "",
      label: hasRealLabel ? rawLabel : `摄像头设备 #${i + 1}（待授权识别）`,
      hasRealLabel,
      isVirtual: classified.isVirtual,
      deviceKind: classified.deviceKind,
      outputBackend: classified.outputBackend,
      clsid: classified.clsid,
      driverPath: classified.driverPath,
      _idx: i,
    });
  }

  return parsed
    .sort((a, b) => {
      const diff = cameraPriorityScore(a.deviceKind) - cameraPriorityScore(b.deviceKind);
      return diff !== 0 ? diff : a._idx - b._idx;
    })
    .map(({ _idx: _ignored, ...rest }) => rest);
}

export function isSelfLoopbackConflict(
  device: Pick<BrowserCameraOption, "deviceKind" | "outputBackend"> | undefined,
  activeBroadcastBackend: string
): boolean {
  if (!device || device.deviceKind !== "self-output") return false;
  if (!activeBroadcastBackend) return false;
  return device.outputBackend === activeBroadcastBackend;
}

export function isSelfOutputCamera(
  device: Pick<BrowserCameraOption, "deviceKind"> | undefined
): boolean {
  return device?.deviceKind === "self-output";
}

export function isAutoSelectableCamera(
  device: BrowserCameraOption,
  activeBroadcastBackend: string
): boolean {
  if (!device.deviceId) return false;
  if (isSelfLoopbackConflict(device, activeBroadcastBackend)) return false;
  return device.deviceKind === "physical" || device.deviceKind === "companion-virtual";
}

export function getCameraKindBadge(
  device: BrowserCameraOption,
  activeBroadcastBackend: string
): CameraKindBadge {
  if (!device.hasRealLabel) {
    return {
      text: "待授权",
      tone: "muted",
      disabled: false,
      title: "授予摄像头权限后即可显示完整设备名称与硬件/虚拟类型",
    };
  }
  switch (device.deviceKind) {
    case "physical":
      return {
        text: "物理",
        tone: "default",
        disabled: false,
        title: "物理摄像头 / 采集卡硬件输入源",
      };
    case "companion-virtual":
      return {
        text: "伴生虚拟",
        tone: "muted",
        disabled: false,
        title: "硬件配套虚拟摄像头（如 Insta360 / NVIDIA Broadcast，可作为输入源与占线回退）",
      };
    case "thirdparty-virtual":
      return {
        text: "虚拟",
        tone: "muted",
        disabled: false,
        title: "第三方软件虚拟摄像头",
      };
    case "privacy-placeholder":
      return {
        text: "隐私占位",
        tone: "muted",
        disabled: false,
        title: "系统隐私占位虚拟设备（通常无真实拍摄画面）",
      };
    case "self-output": {
      const loopbackBlocked = isSelfLoopbackConflict(device, activeBroadcastBackend);
      if (loopbackBlocked) {
        return {
          text: "推流中·防回环",
          tone: "warn",
          disabled: true,
          title: "本软件正在向该虚拟摄像头推流，已自动禁用采集以防画面自回环",
        };
      }
      return {
        text: "本机输出",
        tone: "warn",
        disabled: false,
        title: "本软件驱动的虚拟摄像头输出端（开启对应后端推流时将自动防回环）",
      };
    }
  }
}

export function pickBestCameraCandidate(
  cameras: BrowserCameraOption[],
  preferredLabel: string,
  activeBroadcastBackend: string
): BrowserCameraOption | undefined {
  const usable = cameras.filter((c) => isAutoSelectableCamera(c, activeBroadcastBackend));
  if (usable.length === 0) return undefined;

  // 若存在用户上次选用的非回环物理/伴生摄像头，优先还原
  if (preferredLabel) {
    const targetNorm = normalizeCameraName(preferredLabel);
    const preferred = usable.find((c) => c.hasRealLabel && normalizeCameraName(c.label) === targetNorm);
    if (preferred) {
      return preferred;
    }
  }

  // 默认优先物理摄像头，其次伴生虚拟摄像头（已按 priority 排序）
  return usable[0];
}

export function computeCameraListSignature(
  cameras: BrowserCameraOption[],
  activeBroadcastBackend: string
): string {
  return cameras
    .map(
      (c) =>
        `${c.deviceId}|${c.label}|${c.deviceKind}|${c.outputBackend || ""}|${
          isSelfLoopbackConflict(c, activeBroadcastBackend) ? "1" : "0"
        }`
    )
    .join(";;");
}

export function readPreferredCameraLabel(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(PREFERRED_CAMERA_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function savePreferredCameraLabel(label: string): void {
  if (typeof window === "undefined") return;
  try {
    if (label.trim()) {
      window.localStorage.setItem(PREFERRED_CAMERA_STORAGE_KEY, label.trim());
    }
  } catch {
    // 忽略本地存储配额或隐私模式异常
  }
}
