import { useId } from "react";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/useStudioStore";

export interface BrandLogoProps {
  size?: number;
  variant?: "auto" | "dark" | "light";
  isLive?: boolean;
  isRecording?: boolean;
  showHousing?: boolean;
  className?: string;
}

/**
 * Fisheye Lens Studio 定制光学矢量 Logo（SVG）：
 * - 以精密导播相机卡口 + 球面广角鱼眼经纬畸变穹顶为视觉核心；
 * - 完整支持暗色 / 亮色主题自适应，并可通过右上角光学卡口指示点反馈推流/录制状态。
 */
export function BrandLogo({
  size = 28,
  variant = "auto",
  isLive = false,
  isRecording = false,
  showHousing = true,
  className,
}: BrandLogoProps) {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const resolvedTheme = useStudioStore((s) => s.resolvedTheme);

  const tone = variant === "auto" ? resolvedTheme : variant;
  const isDark = tone === "dark";

  const housingGradId = `brand-housing-${safeId}`;
  const glassGradId = `brand-glass-${safeId}`;
  const glintGradId = `brand-glint-${safeId}`;
  const clipId = `brand-clip-${safeId}`;

  const housingStop1 = isDark ? "#27272a" : "#ffffff";
  const housingStop2 = isDark ? "#09090b" : "#ededf0";
  const housingStroke = isDark ? "#3f3f46" : "#d4d4d8";
  const housingInner = isDark ? "rgba(255,255,255,0.1)" : "rgba(255,255,255,0.92)";
  const barrelOuter = isDark ? "#e4e4e7" : "#18181b";
  const barrelSub = isDark ? "rgba(161,161,170,0.32)" : "rgba(113,113,122,0.42)";
  const barrelTick = isDark ? "#a1a1aa" : "#52525b";

  const indexDotFill = isRecording
    ? "#ef4444"
    : isLive
      ? isDark
        ? "#fafafa"
        : "#18181b"
      : isDark
        ? "#71717a"
        : "#a1a1aa";

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      role="img"
      aria-label="Fisheye Lens Studio Logo"
      className={cn("shrink-0 select-none", className)}
    >
      <defs>
        <linearGradient id={housingGradId} x1="10" y1="6" x2="54" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={housingStop1} />
          <stop offset="100%" stopColor={housingStop2} />
        </linearGradient>
        <radialGradient id={glassGradId} cx="38%" cy="32%" r="72%" fx="36%" fy="30%">
          <stop offset="0%" stopColor="#52525b" />
          <stop offset="40%" stopColor="#1f1f24" />
          <stop offset="82%" stopColor="#0c0c0f" />
          <stop offset="100%" stopColor="#050507" />
        </radialGradient>
        <linearGradient id={glintGradId} x1="18" y1="18" x2="32" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.94" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0.14" />
        </linearGradient>
        <clipPath id={clipId}>
          <circle cx="32" cy="32" r="16.8" />
        </clipPath>
      </defs>

      {/* 精密导播机身外壳 */}
      {showHousing && (
        <>
          <rect
            x="2.5"
            y="2.5"
            width="59"
            height="59"
            rx="14.5"
            fill={`url(#${housingGradId})`}
            stroke={housingStroke}
            strokeWidth="1.5"
          />
          <rect
            x="4"
            y="4"
            width="56"
            height="56"
            rx="13"
            stroke={housingInner}
            strokeWidth="0.9"
          />
          {/* 镜头卡口对位指示点（直播/录制时呼吸闪烁） */}
          <circle
            cx="51.5"
            cy="12.5"
            r="2.2"
            fill={indexDotFill}
            className={isRecording || isLive ? "animate-pulse" : undefined}
          />
        </>
      )}

      {/* 光学四方位校准刻度 */}
      <g stroke={barrelTick} strokeWidth="1.5" strokeLinecap="round">
        <line x1="32" y1="6.4" x2="32" y2="9.1" />
        <line x1="32" y1="54.9" x2="32" y2="57.6" />
        <line x1="6.4" y1="32" x2="9.1" y2="32" />
        <line x1="54.9" y1="32" x2="57.6" y2="32" />
      </g>

      {/* 精密金属外镜筒与微距刻度虚环 */}
      <circle cx="32" cy="32" r="21.4" stroke={barrelOuter} strokeWidth="1.9" />
      <circle
        cx="32"
        cy="32"
        r="19.2"
        stroke={barrelSub}
        strokeWidth="0.8"
        strokeDasharray="2.4 2.4"
      />

      {/* 半球广角凸面玻璃镜组 */}
      <circle cx="32" cy="32" r="17.2" fill={`url(#${glassGradId})`} />

      {/* 标志性指数径向鱼眼经纬折射弧线 */}
      <g clipPath={`url(#${clipId})`} stroke="#f4f4f5" fill="none">
        <path d="M 32 14.5 Q 20.4 32 32 49.5" strokeWidth="1.2" strokeOpacity="0.34" />
        <path d="M 32 14.5 Q 43.6 32 32 49.5" strokeWidth="1.2" strokeOpacity="0.34" />
        <path d="M 14.5 32 Q 32 20.4 49.5 32" strokeWidth="1.2" strokeOpacity="0.34" />
        <path d="M 14.5 32 Q 32 43.6 49.5 32" strokeWidth="1.2" strokeOpacity="0.34" />
        <circle cx="32" cy="32" r="11.2" strokeWidth="0.85" strokeOpacity="0.22" />
      </g>

      {/* 镜片内边缘微弱镀膜反光 */}
      <circle cx="32" cy="32" r="17.2" stroke="#ffffff" strokeOpacity="0.18" strokeWidth="1" />

      {/* 中心光学通光孔与瞳孔镜组 */}
      <circle
        cx="32"
        cy="32"
        r="6.8"
        fill="#09090b"
        fillOpacity="0.86"
        stroke="#f4f4f5"
        strokeOpacity="0.88"
        strokeWidth="1.5"
      />
      <circle
        cx="32"
        cy="32"
        r="3"
        fill="#18181b"
        stroke="#a1a1aa"
        strokeOpacity="0.45"
        strokeWidth="0.9"
      />

      {/* 曲面玻璃主高光弧与次级镀膜反光点 */}
      <path
        d="M 20.8 24.4 A 13.4 13.4 0 0 1 29.8 18.9"
        stroke={`url(#${glintGradId})`}
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <circle cx="29.4" cy="29.1" r="1.65" fill="#ffffff" fillOpacity="0.95" />
      <circle cx="35.8" cy="35.9" r="0.95" fill="#e4e4e7" fillOpacity="0.48" />
    </svg>
  );
}
