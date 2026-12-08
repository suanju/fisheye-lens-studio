import * as React from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AnimatePresence, motion, type HTMLMotionProps } from "motion/react";
import { RotateCcw, X } from "lucide-react";
import { cn } from "@/lib/utils";

type ActionTone = "primary" | "neutral" | "ghost" | "danger" | "live" | "glow";
type ActionSize = "xs" | "sm" | "md";

/**
 * 克制单色调按钮样式映射：摒弃高饱和霓虹色块，统一使用黑白灰阶层次；
 * 仅在正在录制等极少数关键状态保留低饱和暗红语义提示。
 */
const TONE_CLASSES: Record<ActionTone, string> = {
  primary:
    "bg-zinc-900 text-zinc-50 hover:bg-zinc-800 border-zinc-900 shadow-sm dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white dark:border-zinc-200/90",
  neutral:
    "bg-white text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 border-zinc-200/90 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-zinc-50 dark:border-zinc-800 dark:shadow-none",
  ghost:
    "bg-transparent text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 border-transparent dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100",
  danger:
    "bg-red-50 text-red-700 hover:bg-red-100 border-red-200/90 dark:bg-red-950/85 dark:text-red-200 dark:hover:bg-red-900/85 dark:border-red-800/70",
  live:
    "bg-zinc-900 text-zinc-50 hover:bg-zinc-800 border-zinc-900 shadow-sm dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white dark:border-zinc-300",
  glow:
    "bg-zinc-200/85 text-zinc-900 hover:bg-zinc-200 border-zinc-300 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700/90 dark:border-zinc-600/80",
};

const SIZE_CLASSES: Record<ActionSize, string> = {
  xs: "h-7 px-2.5 text-xs gap-1.5 rounded-md",
  sm: "h-8 px-3 text-xs gap-1.5 rounded-md",
  md: "h-9 px-4 text-[13px] gap-2 rounded-lg",
};

export interface ActionButtonProps extends Omit<HTMLMotionProps<"button">, "ref"> {
  tone?: ActionTone;
  size?: ActionSize;
}

export function ActionButton({
  tone = "neutral",
  size = "sm",
  className,
  children,
  disabled,
  ...rest
}: ActionButtonProps) {
  return (
    <motion.button
      type="button"
      disabled={disabled}
      whileHover={disabled ? undefined : { scale: 1.015 }}
      whileTap={disabled ? undefined : { scale: 0.98 }}
      transition={{ type: "spring", stiffness: 460, damping: 28, mass: 0.6 }}
      className={cn(
        "inline-flex items-center justify-center border font-medium transition-colors select-none whitespace-nowrap [&_svg]:shrink-0",
        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400",
        "disabled:opacity-45 disabled:pointer-events-none",
        TONE_CLASSES[tone],
        SIZE_CLASSES[size],
        className
      )}
      {...rest}
    >
      {children}
    </motion.button>
  );
}

export interface ParameterSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue?: number;
  baselineValue?: number;
  decimals?: number;
  unit?: string;
  hint?: string;
  onChange: (next: number) => void;
}

export function ParameterSlider({
  label,
  value,
  min,
  max,
  step,
  defaultValue,
  baselineValue,
  decimals = 2,
  unit = "",
  hint,
  onChange,
}: ParameterSliderProps) {
  const formatted = `${value.toFixed(decimals)}${unit}`;
  const isModifiedFromBaseline =
    baselineValue !== undefined && Math.abs(value - baselineValue) > 1e-3;
  const isModifiedFromDefault =
    defaultValue !== undefined && Math.abs(value - defaultValue) > 1e-3;

  const resetTarget = isModifiedFromBaseline
    ? baselineValue
    : isModifiedFromDefault
      ? defaultValue
      : undefined;

  const resetTitle = isModifiedFromBaseline && baselineValue !== undefined
    ? `点击还原为当前预设值 (${baselineValue.toFixed(decimals)}${unit})`
    : isModifiedFromDefault && defaultValue !== undefined
      ? `点击恢复出厂默认值 (${defaultValue.toFixed(decimals)}${unit})`
      : "当前与基准值一致";

  const handleReset = () => {
    if (resetTarget !== undefined) {
      onChange(resetTarget);
    }
  };

  return (
    <div className="space-y-1.5 py-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span
          className="inline-flex items-center gap-1.5 min-w-0 text-zinc-700 dark:text-zinc-300 font-medium"
          title={hint}
        >
          {isModifiedFromBaseline && (
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-zinc-900 dark:bg-zinc-100 shrink-0"
            />
          )}
          <span className="truncate">{label}</span>
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {isModifiedFromBaseline && (
            <button
              type="button"
              onClick={handleReset}
              title={resetTitle}
              aria-label={`还原${label}`}
              className="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200/80 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors"
            >
              <RotateCcw className="h-2.5 w-2.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleReset}
            title={resetTitle}
            className={cn(
              "font-mono tabular-nums text-[11px] border px-1.5 py-0.5 rounded transition-colors",
              isModifiedFromBaseline
                ? "text-zinc-950 bg-zinc-200/75 hover:bg-zinc-200 border-zinc-400/80 dark:text-white dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-zinc-600"
                : "text-zinc-700 hover:text-zinc-950 bg-zinc-100 hover:bg-zinc-200/80 border-zinc-200/90 dark:text-zinc-200 dark:hover:text-white dark:bg-zinc-800/85 dark:hover:bg-zinc-700/80 dark:border-zinc-700/70"
            )}
          >
            {formatted}
          </button>
        </div>
      </div>
      <SliderPrimitive.Root
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={(vals) => {
          if (vals[0] !== undefined) onChange(vals[0]);
        }}
        onDoubleClick={handleReset}
        className="relative flex w-full touch-none select-none items-center h-4 cursor-pointer"
      >
        <SliderPrimitive.Track className="relative h-1 w-full grow overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <SliderPrimitive.Range className="absolute h-full bg-zinc-800 dark:bg-zinc-300" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb className="block h-3.5 w-3.5 rounded-full border-2 border-zinc-800 bg-white dark:border-zinc-200 dark:bg-zinc-950 shadow transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400" />
      </SliderPrimitive.Root>
    </div>
  );
}

export interface ToggleRowProps {
  label: string;
  description?: string;
  checked: boolean;
  isModified?: boolean;
  onReset?: () => void;
  onCheckedChange: (checked: boolean) => void;
}

export function ToggleRow({
  label,
  description,
  checked,
  isModified = false,
  onReset,
  onCheckedChange,
}: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200">
          {isModified && (
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 rounded-full bg-zinc-900 dark:bg-zinc-100 shrink-0"
            />
          )}
          <span className="truncate">{label}</span>
        </div>
        {description && <div className="text-[11px] text-zinc-500 leading-relaxed mt-0.5">{description}</div>}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {isModified && onReset && (
          <button
            type="button"
            onClick={onReset}
            title={`还原${label}至当前预设值`}
            aria-label={`还原${label}`}
            className="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200/80 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors"
          >
            <RotateCcw className="h-2.5 w-2.5" />
          </button>
        )}
        <SwitchPrimitive.Root
          checked={checked}
          onCheckedChange={onCheckedChange}
          className="peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-zinc-300 transition-colors data-[state=checked]:bg-zinc-900 data-[state=checked]:border-zinc-900 data-[state=unchecked]:bg-zinc-200 dark:border-zinc-700 dark:data-[state=checked]:bg-zinc-200 dark:data-[state=checked]:border-zinc-200 dark:data-[state=unchecked]:bg-zinc-800"
        >
          <SwitchPrimitive.Thumb className="pointer-events-none block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-4 data-[state=checked]:bg-white data-[state=unchecked]:translate-x-0.5 dark:bg-zinc-400 dark:data-[state=checked]:bg-zinc-950" />
        </SwitchPrimitive.Root>
      </div>
    </div>
  );
}

export function StudioTabs({
  value,
  onValueChange,
  items,
  children,
}: {
  value: string;
  onValueChange: (v: string) => void;
  items: Array<{ value: string; label: string }>;
  children: React.ReactNode;
}) {
  return (
    <TabsPrimitive.Root value={value} onValueChange={onValueChange} className="flex flex-col h-full min-h-0">
      <TabsPrimitive.List className="grid grid-cols-4 gap-1 bg-zinc-100 p-1 rounded-lg border border-zinc-200/90 dark:bg-zinc-950/90 dark:border-zinc-800/90 shrink-0">
        {items.map((it) => (
          <TabsPrimitive.Trigger
            key={it.value}
            value={it.value}
            className="px-2 py-1.5 text-xs font-medium rounded-md text-zinc-500 transition-all data-[state=active]:bg-white data-[state=active]:text-zinc-950 data-[state=active]:shadow-sm dark:text-zinc-400 dark:data-[state=active]:bg-zinc-800 dark:data-[state=active]:text-white"
          >
            {it.label}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 mt-3 space-y-4">{children}</div>
    </TabsPrimitive.Root>
  );
}

export const StudioTabContent = TabsPrimitive.Content;

/**
 * 统一单色调状态徽章，使用 font-sans + tabular-nums 保证中文清晰且数字不抖动。
 */
export function StatusPill({
  tone = "idle",
  children,
  className,
}: {
  tone?: "idle" | "live" | "warn" | "info";
  children: React.ReactNode;
  className?: string;
}) {
  const palette = {
    idle: "bg-zinc-100/90 text-zinc-600 border-zinc-200/90 dark:bg-zinc-900/90 dark:text-zinc-400 dark:border-zinc-800",
    live: "bg-zinc-900 text-zinc-50 border-zinc-800 dark:bg-zinc-800/95 dark:text-zinc-100 dark:border-zinc-600/80",
    warn: "bg-zinc-100 text-zinc-800 border-zinc-300 dark:bg-zinc-900/95 dark:text-zinc-300 dark:border-zinc-600/80",
    info: "bg-zinc-100 text-zinc-700 border-zinc-200/90 dark:bg-zinc-900/90 dark:text-zinc-300 dark:border-zinc-800",
  }[tone];

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border tabular-nums whitespace-nowrap [&_svg]:shrink-0",
        palette,
        className
      )}
    >
      {children}
    </span>
  );
}

export function ModalDialog({
  open,
  onOpenChange,
  title,
  subtitle,
  children,
  maxWidthClass = "max-w-2xl",
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                className="fixed inset-0 z-40 bg-zinc-950/35 dark:bg-black/75 backdrop-blur-sm"
              />
            </DialogPrimitive.Overlay>
            <DialogPrimitive.Content
              forceMount
              className={cn(
                "fixed left-1/2 top-1/2 z-50 w-[94vw] -translate-x-1/2 -translate-y-1/2 focus:outline-none",
                maxWidthClass
              )}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 6 }}
                transition={{ type: "spring", stiffness: 400, damping: 30, mass: 0.7 }}
                className="flex max-h-[90vh] flex-col overflow-hidden rounded-xl border border-zinc-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-950 p-5 shadow-2xl"
              >
                <div className="flex shrink-0 items-start justify-between gap-4 border-b border-zinc-200/90 dark:border-zinc-800/80 pb-3 mb-4">
                  <div className="min-w-0">
                    <DialogPrimitive.Title className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      {title}
                    </DialogPrimitive.Title>
                    {subtitle && (
                      <DialogPrimitive.Description className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-relaxed">
                        {subtitle}
                      </DialogPrimitive.Description>
                    )}
                  </div>
                  <DialogPrimitive.Close
                    aria-label="关闭窗口"
                    title="关闭 (Esc)"
                    className="shrink-0 rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400"
                  >
                    <X className="w-4 h-4" />
                  </DialogPrimitive.Close>
                </div>
                <div className="min-h-0 flex-1 flex flex-col overflow-y-auto">{children}</div>
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  );
}

export { StudioSelect, StudioSelect as NativeSelect } from "@/components/ui/select";
export type { StudioSelectOption, StudioSelectProps } from "@/components/ui/select";
export { Input, NumberInput, SearchInput } from "@/components/ui/input";
export { Textarea } from "@/components/ui/textarea";
export { Checkbox } from "@/components/ui/checkbox";
export { Label } from "@/components/ui/label";
export { Separator } from "@/components/ui/separator";
export { ColorPicker } from "@/components/ui/color-picker";
export { SplitCompareSlider } from "@/components/ui/split-compare-slider";
export { FileTriggerButton } from "@/components/ui/file-trigger";
