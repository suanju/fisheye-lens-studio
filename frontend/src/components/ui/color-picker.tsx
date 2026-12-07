import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, Palette } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const STUDIO_SWATCHES = [
  "#09090b",
  "#111216",
  "#18181b",
  "#27272a",
  "#0f172a",
  "#1e1b4b",
  "#083344",
  "#064e3b",
  "#451a03",
  "#4c0519",
  "#d4d4d8",
  "#fafafa",
];

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function normalizeHex(raw: string): string | null {
  const cleaned = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return (
      "#" +
      cleaned
        .split("")
        .map((c) => c + c)
        .join("")
        .toLowerCase()
    );
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  return null;
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const norm = normalizeHex(hex) ?? "#111216";
  const r = Number.parseInt(norm.slice(1, 3), 16) / 255;
  const g = Number.parseInt(norm.slice(3, 5), 16) / 255;
  const b = Number.parseInt(norm.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) h += 360;

  const s = max === 0 ? 0 : delta / max;
  const v = max;
  return { h, s, v };
}

function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;

  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toHex = (ch: number) =>
    Math.round(clamp(ch + m, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0");

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export interface ColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}

/**
 * 导播台自定义取色器组件（兼容深浅色主题）：
 * - 完全替代原生 <input type="color">，消除 Windows 系统老旧拾色窗；
 * - Portal 浮动弹层内置二维饱和度/明度面板、色相滑条、暗房常用色板与 HEX 精准录入。
 */
export function ColorPicker({
  value,
  onChange,
  className,
  "aria-label": ariaLabel = "选择颜色",
  "data-testid": dataTestId,
}: ColorPickerProps) {
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const popoverRef = React.useRef<HTMLDivElement | null>(null);
  const svPadRef = React.useRef<HTMLDivElement | null>(null);
  const hueBarRef = React.useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = React.useState(false);
  const [coords, setCoords] = React.useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [hsv, setHsv] = React.useState(() => hexToHsv(value));
  const [hexDraft, setHexDraft] = React.useState(() => (normalizeHex(value) ?? "#111216").toUpperCase());

  React.useEffect(() => {
    const norm = normalizeHex(value);
    if (!norm) return;
    setHexDraft(norm.toUpperCase());
    setHsv((prev) => {
      const next = hexToHsv(norm);
      if (next.s === 0 || next.v === 0) {
        return { h: prev.h, s: next.s, v: next.v };
      }
      return next;
    });
  }, [value]);

  const updatePopoverPosition = React.useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const popWidth = 244;
    const popHeight = 278;
    const margin = 8;

    let left = rect.right - popWidth;
    left = clamp(left, margin, window.innerWidth - popWidth - margin);

    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= popHeight + margin
        ? rect.bottom + 6
        : Math.max(margin, rect.top - popHeight - 6);

    setCoords({ top, left });
  }, []);

  React.useEffect(() => {
    if (!open) return;
    updatePopoverPosition();

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const handleReposition = () => updatePopoverPosition();

    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updatePopoverPosition]);

  const updateFromSvPointer = (clientX: number, clientY: number) => {
    const pad = svPadRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const s = clamp((clientX - rect.left) / rect.width, 0, 1);
    const v = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    const nextHsv = { h: hsv.h, s, v };
    setHsv(nextHsv);
    const nextHex = hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v);
    setHexDraft(nextHex.toUpperCase());
    onChange(nextHex);
  };

  const updateFromHuePointer = (clientX: number) => {
    const bar = hueBarRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const h = ratio * 360;
    const nextHsv = { h, s: hsv.s, v: hsv.v };
    setHsv(nextHsv);
    const nextHex = hsvToHex(nextHsv.h, nextHsv.s, nextHsv.v);
    setHexDraft(nextHex.toUpperCase());
    onChange(nextHex);
  };

  const displayHex = (normalizeHex(value) ?? "#111216").toUpperCase();
  const pureHueHex = hsvToHex(hsv.h, 1, 1);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={dataTestId}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "inline-flex h-8 items-center gap-2 rounded-md border px-2 text-xs shadow-sm transition-colors",
          "border-zinc-200/90 bg-white text-zinc-800 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950",
          "dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100",
          "focus-visible:outline-none focus-visible:border-zinc-400 focus-visible:ring-1 focus-visible:ring-zinc-400/40 dark:focus-visible:border-zinc-500",
          open && "border-zinc-400 bg-zinc-50 dark:border-zinc-600 dark:bg-zinc-800/90",
          className
        )}
      >
        <span
          className="h-4 w-4 shrink-0 rounded-[4px] border border-black/15 shadow-inner dark:border-white/20"
          style={{ backgroundColor: displayHex }}
        />
        <span className="font-mono text-[11px] tabular-nums">{displayHex}</span>
        <ChevronDown
          className={cn(
            "h-3 w-3 shrink-0 text-zinc-400 transition-transform duration-150 dark:text-zinc-500",
            open && "rotate-180 text-zinc-800 dark:text-zinc-200"
          )}
        />
      </button>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={popoverRef}
                role="dialog"
                aria-label="色彩拾取面板"
                initial={{ opacity: 0, scale: 0.96, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: -4 }}
                transition={{ duration: 0.14, ease: "easeOut" }}
                style={{ top: coords.top, left: coords.left }}
                className="fixed z-[70] w-[244px] rounded-xl border border-zinc-200/90 bg-white/95 p-3 text-zinc-900 shadow-2xl backdrop-blur-md space-y-2.5 select-none dark:border-zinc-800 dark:bg-zinc-950/95 dark:text-zinc-100"
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Palette className="h-3.5 w-3.5" />
                    <span>背景色彩拾取</span>
                  </span>
                  <span className="font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                    {displayHex}
                  </span>
                </div>

                {/* 二维饱和度 / 明度面板 */}
                <div
                  ref={svPadRef}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    updateFromSvPointer(e.clientX, e.clientY);
                  }}
                  onPointerMove={(e) => {
                    if (e.buttons !== 1) return;
                    updateFromSvPointer(e.clientX, e.clientY);
                  }}
                  style={{ backgroundColor: pureHueHex }}
                  className="relative h-28 w-full cursor-crosshair overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800"
                >
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white to-transparent" />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black to-transparent" />
                  <div
                    style={{
                      left: `${hsv.s * 100}%`,
                      top: `${(1 - hsv.v) * 100}%`,
                      backgroundColor: displayHex,
                    }}
                    className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
                  />
                </div>

                {/* 色相滑轨 */}
                <div
                  ref={hueBarRef}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    updateFromHuePointer(e.clientX);
                  }}
                  onPointerMove={(e) => {
                    if (e.buttons !== 1) return;
                    updateFromHuePointer(e.clientX);
                  }}
                  style={{
                    background:
                      "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)",
                  }}
                  className="relative h-3 w-full cursor-ew-resize rounded-full border border-zinc-200 dark:border-zinc-800"
                >
                  <div
                    style={{
                      left: `${(hsv.h / 360) * 100}%`,
                      backgroundColor: pureHueHex,
                    }}
                    className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
                  />
                </div>

                {/* 常用导播暗房色板 */}
                <div className="grid grid-cols-6 gap-1.5 pt-0.5">
                  {STUDIO_SWATCHES.map((swatch) => {
                    const active = displayHex.toLowerCase() === swatch.toLowerCase();
                    const isLight = swatch === "#fafafa" || swatch === "#d4d4d8";
                    return (
                      <button
                        key={swatch}
                        type="button"
                        title={swatch.toUpperCase()}
                        onClick={() => {
                          onChange(swatch);
                          setHexDraft(swatch.toUpperCase());
                        }}
                        style={{ backgroundColor: swatch }}
                        className={cn(
                          "relative flex h-6 w-full items-center justify-center rounded-md border transition-transform hover:scale-105",
                          active
                            ? "border-zinc-900 ring-1 ring-zinc-400 dark:border-zinc-200 dark:ring-zinc-300/60"
                            : "border-black/15 dark:border-white/15"
                        )}
                      >
                        {active && (
                          <Check
                            className={cn(
                              "h-3 w-3 stroke-[2.5]",
                              isLight ? "text-zinc-900" : "text-white"
                            )}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* HEX 精准输入 */}
                <div className="flex items-center gap-2 pt-0.5">
                  <span className="shrink-0 font-mono text-[10.5px] text-zinc-500">HEX</span>
                  <Input
                    value={hexDraft}
                    maxLength={7}
                    spellCheck={false}
                    onChange={(e) => {
                      const raw = e.target.value.toUpperCase();
                      setHexDraft(raw);
                      const norm = normalizeHex(raw);
                      if (norm) onChange(norm);
                    }}
                    onBlur={() => {
                      const norm = normalizeHex(hexDraft);
                      setHexDraft((norm ?? displayHex).toUpperCase());
                    }}
                    className="h-7 font-mono text-[11px] uppercase tabular-nums"
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}
