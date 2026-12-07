import type React from "react";
import { RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SectionCardHeaderProps {
  title: string;
  extraBadge?: React.ReactNode;
  diffFromPreset: number;
  canReset: boolean;
  resetTarget: "preset" | "default";
  onReset: () => void;
  testId?: string;
}

/**
 * 参数分组卡片头部：统一左侧标题 + 修改计数微标 + 右侧分组级快捷重置按钮。
 */
export function SectionCardHeader({
  title,
  extraBadge,
  diffFromPreset,
  canReset,
  resetTarget,
  onReset,
  testId,
}: SectionCardHeaderProps) {
  const isPresetRevert = diffFromPreset > 0 && resetTarget === "preset";
  const buttonLabel = isPresetRevert ? "还原" : resetTarget === "default" && canReset ? "默认" : "重置";
  const tooltip = isPresetRevert
    ? `还原「${title}」已修改的 ${diffFromPreset} 项参数至当前预设值`
    : canReset
      ? `恢复「${title}」为出厂默认值`
      : `「${title}」已处于默认状态`;

  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-1.5 min-w-0">
        <div className="truncate text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          {title}
        </div>
        {extraBadge}
        {diffFromPreset > 0 && (
          <span className="shrink-0 rounded-full border border-zinc-300/90 bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[9.5px] font-medium leading-none tabular-nums text-zinc-800 dark:border-zinc-600/80 dark:bg-zinc-800 dark:text-zinc-200">
            {diffFromPreset}
          </span>
        )}
      </div>

      <button
        type="button"
        data-testid={testId}
        disabled={!canReset}
        onClick={onReset}
        title={tooltip}
        className={cn(
          "inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium transition-colors select-none",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400",
          isPresetRevert
            ? "border border-zinc-300/90 bg-zinc-100 text-zinc-900 hover:bg-zinc-200/80 dark:border-zinc-700 dark:bg-zinc-800/90 dark:text-zinc-100 dark:hover:bg-zinc-700/90"
            : canReset
              ? "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
              : "text-zinc-400 opacity-35 pointer-events-none dark:text-zinc-600"
        )}
      >
        <RotateCcw className="h-2.5 w-2.5" />
        <span>{buttonLabel}</span>
      </button>
    </div>
  );
}
