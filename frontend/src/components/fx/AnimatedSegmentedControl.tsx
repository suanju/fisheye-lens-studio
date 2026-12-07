import type React from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  badge?: string;
  dot?: boolean;
}

export interface AnimatedSegmentedControlProps<T extends string> {
  layoutId: string;
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (value: T) => void;
  columns?: 2 | 3 | 4;
  className?: string;
}

const COLUMN_CLASSES: Record<2 | 3 | 4, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
};

export function AnimatedSegmentedControl<T extends string>({
  layoutId,
  value,
  options,
  onChange,
  columns,
  className,
}: AnimatedSegmentedControlProps<T>): React.JSX.Element {
  const resolvedColumns: 2 | 3 | 4 =
    columns ?? (options.length <= 2 ? 2 : options.length === 3 ? 3 : 4);

  return (
    <div
      role="radiogroup"
      className={cn(
        "relative grid gap-1 rounded-lg border border-zinc-200/90 bg-zinc-100/95 p-1 shadow-inner dark:border-zinc-800/90 dark:bg-zinc-950/90",
        COLUMN_CLASSES[resolvedColumns],
        className
      )}
    >
      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isActive}
            onClick={() => onChange(option.value)}
            className={cn(
              "relative z-10 flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium select-none transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400/70",
              isActive
                ? "text-zinc-950 dark:text-zinc-50"
                : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
            )}
          >
            {isActive && (
              <motion.div
                layoutId={layoutId}
                transition={{
                  type: "spring",
                  stiffness: 420,
                  damping: 32,
                }}
                className="pointer-events-none absolute inset-0 -z-10 rounded-md border border-zinc-200/90 bg-white shadow-sm dark:border-zinc-700/90 dark:bg-zinc-800 dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]"
              />
            )}

            <span className="truncate tabular-nums">{option.label}</span>

            {option.dot && (
              <span
                aria-hidden="true"
                className={cn(
                  "pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full transition-colors",
                  isActive
                    ? "bg-zinc-900 dark:bg-zinc-100"
                    : "bg-zinc-500 dark:bg-zinc-400"
                )}
              />
            )}

            {option.badge !== undefined && option.badge.length > 0 && (
              <span
                className={cn(
                  "shrink-0 rounded border px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums transition-colors",
                  isActive
                    ? "border-zinc-300 bg-zinc-100 text-zinc-900 dark:border-zinc-600 dark:bg-zinc-700/80 dark:text-zinc-100"
                    : "border-zinc-200/90 bg-zinc-200/60 text-zinc-600 dark:border-zinc-700/70 dark:bg-zinc-800/80 dark:text-zinc-400"
                )}
              >
                {option.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
