import * as React from "react";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SplitCompareSliderProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (next: number) => void;
  "aria-label"?: string;
  "data-testid"?: string;
}

/**
 * 舞台 A/B 分屏擦除交互层组件，替代透明原生 <input type="range">：
 * - 支持全区域按住拖拽实时擦除，内置平滑中线手柄与键盘左右微调；
 * - 完整实现 WAI-ARIA role="slider" 语义。
 */
export function SplitCompareSlider({
  value,
  min = 0.1,
  max = 0.9,
  step = 0.01,
  onChange,
  "aria-label": ariaLabel = "A/B 原画与鱼眼分屏擦除位置",
  "data-testid": dataTestId,
}: SplitCompareSliderProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = React.useState(false);

  const clampStep = React.useCallback(
    (raw: number) => {
      const clamped = Math.min(max, Math.max(min, raw));
      const stepped = Math.round(clamped / step) * step;
      return Number(Math.min(max, Math.max(min, stepped)).toFixed(4));
    },
    [max, min, step]
  );

  const updateFromClientX = React.useCallback(
    (clientX: number) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = (clientX - rect.left) / rect.width;
      onChange(clampStep(ratio));
    },
    [clampStep, onChange]
  );

  const percent = Math.min(99, Math.max(1, value * 100));

  return (
    <div
      ref={containerRef}
      role="slider"
      tabIndex={0}
      data-testid={dataTestId}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${Math.round(percent)}%`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
        updateFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!dragging && e.buttons !== 1) return;
        updateFromClientX(e.clientX);
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        setDragging(false);
      }}
      onPointerCancel={() => setDragging(false)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onChange(clampStep(value - step));
        } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onChange(clampStep(value + step));
        } else if (e.key === "Home") {
          e.preventDefault();
          onChange(min);
        } else if (e.key === "End") {
          e.preventDefault();
          onChange(max);
        }
      }}
      className="group absolute inset-0 z-30 h-full w-full cursor-ew-resize select-none focus-visible:outline-none"
    >
      {/* 可交互分屏拖拽手柄 */}
      <div
        style={{ left: `${percent}%` }}
        className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
      >
        <div
          className={cn(
            "flex h-9 w-5 items-center justify-center rounded-full border backdrop-blur-md transition-all duration-150",
            dragging
              ? "scale-105 border-zinc-400 bg-white/95 text-zinc-900 shadow-lg dark:border-zinc-300 dark:bg-zinc-900/95 dark:text-zinc-100"
              : "border-zinc-300/90 bg-white/90 text-zinc-700 group-hover:border-zinc-500 group-hover:text-zinc-950 shadow-md dark:border-zinc-600/80 dark:bg-zinc-950/85 dark:text-zinc-300 dark:group-hover:border-zinc-400 dark:group-hover:text-zinc-100"
          )}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </div>
      </div>
    </div>
  );
}
