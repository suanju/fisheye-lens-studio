import { useId } from "react";
import type { RimStyle } from "@/types/studio";

export interface RimStyleGlyphProps {
  style: RimStyle;
  size?: number;
  className?: string;
}

/**
 * 迷你镜圈边缘特效徽标：以清晰精致的圆环 SVG 直观示意 9 种镜圈特效风格。
 */
export function RimStyleGlyph({ style, size = 18, className }: RimStyleGlyphProps) {
  const uid = useId().replace(/:/g, "");

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <radialGradient id={`${uid}-cateye`} cx="50%" cy="50%" r="50%">
          <stop offset="56%" stopColor="#18181b" />
          <stop offset="68%" stopColor="#d99b52" />
          <stop offset="76%" stopColor="#7089ab" />
          <stop offset="85%" stopColor="#b99c83" />
          <stop offset="94%" stopColor="#261b20" />
          <stop offset="100%" stopColor="#120d10" />
        </radialGradient>

        <radialGradient id={`${uid}-rainbow`} cx="50%" cy="50%" r="50%">
          <stop offset="56%" stopColor="#09090b" />
          <stop offset="67%" stopColor="#ef4444" />
          <stop offset="75%" stopColor="#facc15" />
          <stop offset="82%" stopColor="#22c55e" />
          <stop offset="89%" stopColor="#06b6d4" />
          <stop offset="95%" stopColor="#3b82f6" />
          <stop offset="100%" stopColor="#6d28d9" />
        </radialGradient>

        <linearGradient id={`${uid}-neon`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#06e5ff" />
          <stop offset="50%" stopColor="#8b5cf6" />
          <stop offset="100%" stopColor="#ff2288" />
        </linearGradient>

        <linearGradient id={`${uid}-filmburn`} x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stopColor="#fde047" />
          <stop offset="38%" stopColor="#f97316" />
          <stop offset="72%" stopColor="#dc2626" />
          <stop offset="100%" stopColor="#3f1111" />
        </linearGradient>

        <linearGradient id={`${uid}-frost`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f0f9ff" />
          <stop offset="50%" stopColor="#7dd3fc" />
          <stop offset="100%" stopColor="#bae6fd" />
        </linearGradient>

        <linearGradient id={`${uid}-iron`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#71717a" />
          <stop offset="48%" stopColor="#44403c" />
          <stop offset="76%" stopColor="#9a5228" />
          <stop offset="100%" stopColor="#27272a" />
        </linearGradient>
      </defs>

      {/* 深色镜片底圆 */}
      <circle cx={14} cy={14} r={11.5} fill="#09090b" />

      {style === "cateye" && (
        <>
          <circle cx={14} cy={14} r={12.6} fill={`url(#${uid}-cateye)`} />
          <circle cx={14} cy={14} r={7.9} fill="#141316" />
          <circle cx={14} cy={14} r={9.6} fill="none" stroke="#8aa4c4" strokeWidth={0.65} strokeOpacity={0.75} />
        </>
      )}

      {style === "classic" && (
        <>
          <circle cx={14} cy={14} r={10.5} fill="#09090b" stroke="#52525b" strokeWidth={2.4} />
          <circle cx={14} cy={14} r={8.2} fill="#18181b" stroke="#27272a" strokeWidth={0.9} />
        </>
      )}

      {style === "rainbow" && (
        <>
          <circle cx={14} cy={14} r={12.4} fill={`url(#${uid}-rainbow)`} />
          <circle cx={14} cy={14} r={7.7} fill="#09090b" />
        </>
      )}

      {style === "manhole" && (
        <>
          <circle
            cx={14}
            cy={14}
            r={10.4}
            fill="none"
            stroke={`url(#${uid}-iron)`}
            strokeWidth={4.2}
          />
          <circle
            cx={14}
            cy={14}
            r={10.4}
            fill="none"
            stroke="#a8a29e"
            strokeWidth={2.0}
            strokeDasharray="2.1 2.2"
            strokeOpacity={0.8}
          />
          <circle cx={14} cy={14} r={8.2} fill="#09090b" stroke="#78350f" strokeWidth={0.7} />
          <rect x={2.4} y={12.9} width={2.3} height={2.2} rx={0.6} fill="#09090b" />
          <rect x={23.3} y={12.9} width={2.3} height={2.2} rx={0.6} fill="#09090b" />
        </>
      )}

      {style === "lensbarrel" && (
        <>
          <circle
            cx={14}
            cy={14}
            r={10.6}
            fill="none"
            stroke="#3f3f46"
            strokeWidth={3.6}
          />
          <circle
            cx={14}
            cy={14}
            r={11.6}
            fill="none"
            stroke="#a1a1aa"
            strokeWidth={1.1}
            strokeDasharray="1.1 1.4"
            strokeOpacity={0.75}
          />
          <circle cx={14} cy={14} r={9.2} fill="none" stroke="#dc2626" strokeWidth={1.0} />
          <circle cx={14} cy={14} r={8.1} fill="#09090b" stroke="#52525b" strokeWidth={0.6} />
        </>
      )}

      {style === "neon" && (
        <>
          <circle
            cx={14}
            cy={14}
            r={10.3}
            fill="none"
            stroke={`url(#${uid}-neon)`}
            strokeWidth={3.2}
            strokeOpacity={0.42}
          />
          <circle
            cx={14}
            cy={14}
            r={10.2}
            fill="none"
            stroke={`url(#${uid}-neon)`}
            strokeWidth={1.6}
          />
          <circle
            cx={14}
            cy={14}
            r={12.2}
            fill="none"
            stroke="#22d3ee"
            strokeWidth={0.85}
            strokeDasharray="9 7"
            strokeOpacity={0.85}
          />
        </>
      )}

      {style === "filmburn" && (
        <>
          <circle
            cx={14}
            cy={14}
            r={10.2}
            fill="none"
            stroke={`url(#${uid}-filmburn)`}
            strokeWidth={3.8}
          />
          <circle cx={14} cy={14} r={8.2} fill="#140c0a" />
          <path
            d="M 19 6.5 A 9 9 0 0 1 22.5 15.5"
            fill="none"
            stroke="#fef08a"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeOpacity={0.9}
          />
        </>
      )}

      {style === "frost" && (
        <>
          <circle
            cx={14}
            cy={14}
            r={10.2}
            fill="none"
            stroke={`url(#${uid}-frost)`}
            strokeWidth={3.6}
            strokeOpacity={0.88}
          />
          <circle
            cx={14}
            cy={14}
            r={8.6}
            fill="none"
            stroke="#ffffff"
            strokeWidth={0.9}
            strokeDasharray="2.2 1.8"
            strokeOpacity={0.9}
          />
          <circle cx={14} cy={14} r={7.7} fill="#0c1926" />
        </>
      )}

      {style === "radar" && (
        <>
          <circle cx={14} cy={14} r={11.0} fill="none" stroke="#27272a" strokeWidth={2.8} />
          <circle
            cx={14}
            cy={14}
            r={9.5}
            fill="none"
            stroke="#34d399"
            strokeWidth={1.6}
            strokeDasharray="1.1 2.2"
            strokeOpacity={0.92}
          />
          <circle cx={14} cy={14} r={10.8} fill="none" stroke="#34d399" strokeWidth={0.7} strokeOpacity={0.7} />
          <path d="M 14 4.5 V 7 M 14 21 V 23.5 M 4.5 14 H 7 M 21 14 H 23.5" stroke="#6ee7b7" strokeWidth={1.1} />
        </>
      )}
    </svg>
  );
}
