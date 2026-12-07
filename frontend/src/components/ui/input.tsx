import * as React from "react";
import { Minus, Plus, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = "text", ...props }, ref) => {
    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          "flex h-8 w-full rounded-md border px-2.5 py-1 text-xs shadow-sm transition-colors",
          "border-zinc-200/90 bg-white text-zinc-900 placeholder:text-zinc-400 hover:border-zinc-300",
          "dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:shadow-none dark:hover:border-zinc-700",
          "focus-visible:outline-none focus-visible:border-zinc-400 focus-visible:ring-1 focus-visible:ring-zinc-400/40 dark:focus-visible:border-zinc-500 dark:focus-visible:ring-zinc-500/40",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";

export interface SearchInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "onChange"> {
  value: string;
  onValueChange: (value: string) => void;
  clearLabel?: string;
}

export const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  ({ className, value, onValueChange, clearLabel = "清空搜索", ...props }, ref) => {
    return (
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
        <Input
          ref={ref}
          type="text"
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          className={cn("rounded-lg bg-zinc-50 pl-8 pr-7 dark:bg-zinc-950/90", className)}
          {...props}
        />
        {value && (
          <button
            type="button"
            onClick={() => onValueChange("")}
            aria-label={clearLabel}
            className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-zinc-400 transition-colors hover:bg-zinc-200/80 hover:text-zinc-800 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  }
);
SearchInput.displayName = "SearchInput";

export interface NumberInputProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  unit?: string;
  className?: string;
  inputClassName?: string;
  showSteppers?: boolean;
  disabled?: boolean;
  "aria-label"?: string;
  "data-testid"?: string;
}

/**
 * 导播台数值输入组件（兼容深浅色主题）：
 * - 隐藏浏览器原生微调箭头，改用统一单色调减/加步进按钮；
 * - 支持自由输入、失焦钳位校验与上下方向键步进，全局 tabular-nums 防抖动。
 */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  decimals,
  unit,
  className,
  inputClassName,
  showSteppers = true,
  disabled = false,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: NumberInputProps) {
  const formatValue = React.useCallback(
    (num: number) => {
      if (decimals !== undefined) {
        return Number(num.toFixed(decimals)).toString();
      }
      return String(num);
    },
    [decimals]
  );

  const [draft, setDraft] = React.useState<string>(() => formatValue(value));
  const [focused, setFocused] = React.useState(false);

  React.useEffect(() => {
    if (!focused) {
      setDraft(formatValue(value));
    }
  }, [focused, formatValue, value]);

  const clampAndRound = React.useCallback(
    (raw: number) => {
      let next = raw;
      if (min !== undefined) next = Math.max(min, next);
      if (max !== undefined) next = Math.min(max, next);
      if (decimals !== undefined) {
        next = Number(next.toFixed(decimals));
      } else {
        const stepStr = String(step);
        const dotIdx = stepStr.indexOf(".");
        const precision = dotIdx >= 0 ? stepStr.length - dotIdx - 1 : 0;
        next = Number(next.toFixed(precision));
      }
      return next;
    },
    [decimals, max, min, step]
  );

  const commitDraft = (rawText: string) => {
    const parsed = Number.parseFloat(rawText);
    if (Number.isNaN(parsed)) {
      setDraft(formatValue(value));
      return;
    }
    const next = clampAndRound(parsed);
    onChange(next);
    setDraft(formatValue(next));
  };

  const stepBy = (dir: -1 | 1) => {
    if (disabled) return;
    const next = clampAndRound(value + dir * step);
    onChange(next);
    setDraft(formatValue(next));
  };

  return (
    <div
      className={cn(
        "inline-flex h-8 items-center overflow-hidden rounded-md border shadow-sm transition-colors",
        "border-zinc-200/90 bg-white hover:border-zinc-300 focus-within:border-zinc-400 focus-within:ring-1 focus-within:ring-zinc-400/40",
        "dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none dark:hover:border-zinc-700 dark:focus-within:border-zinc-500 dark:focus-within:ring-zinc-500/40",
        disabled && "pointer-events-none opacity-50",
        className
      )}
    >
      {showSteppers && (
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled || (min !== undefined && value <= min)}
          onClick={() => stepBy(-1)}
          aria-label="减少数值"
          className="flex h-full w-6 shrink-0 items-center justify-center border-r border-zinc-200/90 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800/90 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 disabled:opacity-35"
        >
          <Minus className="h-3 w-3" />
        </button>
      )}

      <input
        data-testid={dataTestId}
        aria-label={ariaLabel}
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={draft}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          commitDraft(draft);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") {
            e.preventDefault();
            stepBy(1);
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            stepBy(-1);
          } else if (e.key === "Enter") {
            commitDraft(draft);
            (e.target as HTMLInputElement).blur();
          }
        }}
        onChange={(e) => {
          const text = e.target.value;
          setDraft(text);
          const parsed = Number.parseFloat(text);
          if (!Number.isNaN(parsed)) {
            if (
              (min === undefined || parsed >= min) &&
              (max === undefined || parsed <= max)
            ) {
              onChange(parsed);
            }
          }
        }}
        className={cn(
          "h-full min-w-0 flex-1 bg-transparent px-2 text-right font-mono text-xs tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none",
          inputClassName
        )}
      />

      {unit && (
        <span className="shrink-0 pr-2 font-mono text-[10.5px] text-zinc-500 select-none">
          {unit}
        </span>
      )}

      {showSteppers && (
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled || (max !== undefined && value >= max)}
          onClick={() => stepBy(1)}
          aria-label="增加数值"
          className="flex h-full w-6 shrink-0 items-center justify-center border-l border-zinc-200/90 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800/90 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 disabled:opacity-35"
        >
          <Plus className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
