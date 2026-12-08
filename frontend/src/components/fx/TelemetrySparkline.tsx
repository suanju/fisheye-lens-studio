import { useId } from "react";
import type React from "react";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/useStudioStore";

export interface TelemetrySparklineProps {
  values: number[];
  maxValue?: number;
  tone?: "mono" | "emerald" | "blue" | "amber";
  width?: number;
  height?: number;
  label?: string;
  className?: string;
}

interface OscilloscopeTheme {
  stroke: string;
  glow: string;
  areaTop: string;
  areaBottom: string;
  dot: string;
  labelClass: string;
}

/**
 * 极简单色调示波器波形主题，摒弃高亮荧光配色。
 */
const OSCILLOSCOPE_THEMES: Record<NonNullable<TelemetrySparklineProps["tone"]>, OscilloscopeTheme> = {
  mono: {
    stroke: "#d4d4d8",
    glow: "rgba(255, 255, 255, 0.18)",
    areaTop: "rgba(212, 212, 216, 0.18)",
    areaBottom: "rgba(212, 212, 216, 0.0)",
    dot: "#f4f4f5",
    labelClass: "text-zinc-400",
  },
  emerald: {
    stroke: "#e4e4e7",
    glow: "rgba(255, 255, 255, 0.25)",
    areaTop: "rgba(228, 228, 231, 0.22)",
    areaBottom: "rgba(228, 228, 231, 0.0)",
    dot: "#ffffff",
    labelClass: "text-zinc-200",
  },
  blue: {
    stroke: "#a1a1aa",
    glow: "rgba(255, 255, 255, 0.12)",
    areaTop: "rgba(161, 161, 170, 0.14)",
    areaBottom: "rgba(161, 161, 170, 0.0)",
    dot: "#d4d4d8",
    labelClass: "text-zinc-400",
  },
  amber: {
    stroke: "#d4d4d8",
    glow: "rgba(255, 255, 255, 0.15)",
    areaTop: "rgba(212, 212, 216, 0.16)",
    areaBottom: "rgba(212, 212, 216, 0.0)",
    dot: "#e4e4e7",
    labelClass: "text-zinc-300",
  },
};

const LIGHT_OSCILLOSCOPE_THEMES: Record<NonNullable<TelemetrySparklineProps["tone"]>, OscilloscopeTheme> = {
  mono: {
    stroke: "#3f3f46",
    glow: "rgba(24, 24, 27, 0.12)",
    areaTop: "rgba(63, 63, 70, 0.18)",
    areaBottom: "rgba(63, 63, 70, 0.0)",
    dot: "#18181b",
    labelClass: "text-zinc-600",
  },
  emerald: {
    stroke: "#27272a",
    glow: "rgba(24, 24, 27, 0.16)",
    areaTop: "rgba(39, 39, 42, 0.22)",
    areaBottom: "rgba(39, 39, 42, 0.0)",
    dot: "#09090b",
    labelClass: "text-zinc-800",
  },
  blue: {
    stroke: "#52525b",
    glow: "rgba(24, 24, 27, 0.1)",
    areaTop: "rgba(82, 82, 91, 0.14)",
    areaBottom: "rgba(82, 82, 91, 0.0)",
    dot: "#27272a",
    labelClass: "text-zinc-600",
  },
  amber: {
    stroke: "#3f3f46",
    glow: "rgba(24, 24, 27, 0.12)",
    areaTop: "rgba(63, 63, 70, 0.16)",
    areaBottom: "rgba(63, 63, 70, 0.0)",
    dot: "#18181b",
    labelClass: "text-zinc-700",
  },
};

export function TelemetrySparkline({
  values,
  maxValue,
  tone = "mono",
  width = 84,
  height = 22,
  label,
  className,
}: TelemetrySparklineProps): React.JSX.Element {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const gradId = `spark-area-${safeId}`;
  const resolvedTheme = useStudioStore((s) => s.resolvedTheme);
  const isDark = resolvedTheme === "dark";
  const theme = isDark ? OSCILLOSCOPE_THEMES[tone] : LIGHT_OSCILLOSCOPE_THEMES[tone];

  const samples =
    values.length >= 2 ? values : values.length === 1 ? [values[0], values[0]] : [0, 0];

  const peak =
    maxValue !== undefined && maxValue > 0
      ? maxValue
      : Math.max(1, ...samples.map((v) => (Number.isFinite(v) ? v : 0)));

  const padX = 2.5;
  const padY = 3;
  const plotW = Math.max(8, width - padX * 2);
  const plotH = Math.max(6, height - padY * 2);
  const baselineY = padY + plotH;

  const coords = samples.map((rawVal, idx) => {
    const val = Number.isFinite(rawVal) ? rawVal : 0;
    const norm = Math.min(1, Math.max(0, val / peak));
    const x = padX + (idx / Math.max(1, samples.length - 1)) * plotW;
    const y = padY + (1 - norm) * plotH;
    return { x, y };
  });

  const polylinePoints = coords.map((pt) => `${pt.x.toFixed(2)},${pt.y.toFixed(2)}`).join(" ");
  const firstPt = coords[0];
  const lastPt = coords[coords.length - 1];
  const areaPath = [
    `M ${firstPt.x.toFixed(2)} ${baselineY.toFixed(2)}`,
    ...coords.map((pt) => `L ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`),
    `L ${lastPt.x.toFixed(2)} ${baselineY.toFixed(2)}`,
    "Z",
  ].join(" ");

  return (
    <div
      className={cn(
        "inline-flex items-center gap-2 rounded-md border border-zinc-200/90 bg-zinc-100/80 dark:border-zinc-800/90 dark:bg-zinc-950/90 px-2 py-0.5 shadow-inner",
        className
      )}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
        className="shrink-0 overflow-visible"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={theme.areaTop} />
            <stop offset="100%" stopColor={theme.areaBottom} />
          </linearGradient>
        </defs>

        {/* 示波器基准刻度参考线 */}
        <line
          x1={padX}
          y1={padY + plotH * 0.5}
          x2={width - padX}
          y2={padY + plotH * 0.5}
          stroke={isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(24, 24, 27, 0.12)"}
          strokeWidth={0.75}
          strokeDasharray="2 2"
        />
        <line
          x1={padX}
          y1={baselineY}
          x2={width - padX}
          y2={baselineY}
          stroke={isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(24, 24, 27, 0.09)"}
          strokeWidth={0.75}
        />

        {/* 波形底部渐变填充区 */}
        <path d={areaPath} fill={`url(#${gradId})`} />

        {/* 帧率趋势折线 */}
        <polyline
          points={polylinePoints}
          fill="none"
          stroke={theme.stroke}
          strokeWidth={1.35}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* 末尾当前采样点 */}
        <circle
          cx={lastPt.x}
          cy={lastPt.y}
          r={1.8}
          fill={theme.dot}
        />
      </svg>

      {label !== undefined && label.length > 0 && (
        <span
          className={cn(
            "text-[11px] font-medium tracking-tight tabular-nums select-none",
            theme.labelClass
          )}
        >
          {label}
        </span>
      )}
    </div>
  );
}
