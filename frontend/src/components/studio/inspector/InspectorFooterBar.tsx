import { ArrowLeft, BookmarkPlus, RotateCcw, Save } from "lucide-react";
import { ActionButton } from "@/components/ui/studio-primitives";
import { cn } from "@/lib/utils";
import type { InspectorPanelMode } from "@/components/studio/inspector/InspectorPresetHeader";

export interface InspectorFooterBarProps {
  panelMode: InspectorPanelMode;
  saveFormId: string;
  activeTabLabel: string;
  tabDiffFromPreset: number;
  tabCanReset: boolean;
  tabResetTarget: "preset" | "default";
  isDirty: boolean;
  isCustomPreset: boolean;
  isFactoryDefault: boolean;
  onResetCurrentTab: () => void;
  onRevertToActivePreset: () => void;
  onResetFactoryDefault: () => void;
  onOverwriteActivePreset: () => void;
  onOpenQuickSave: () => void;
  onBackToParams: () => void;
}

/**
 * 右侧面板底部固定操作坞（与左侧 PresetDock 底部操作栏高度与边线视觉对齐）：
 * - 调参模式下提供当前页签重置、还原当前预设、恢复出厂默认、覆盖保存与另存新预设；
 * - 保存与设置模式下自动切换为对应上下文确认/返回操作。
 */
export function InspectorFooterBar({
  panelMode,
  saveFormId,
  activeTabLabel,
  tabDiffFromPreset,
  tabCanReset,
  tabResetTarget,
  isDirty,
  isCustomPreset,
  isFactoryDefault,
  onResetCurrentTab,
  onRevertToActivePreset,
  onResetFactoryDefault,
  onOverwriteActivePreset,
  onOpenQuickSave,
  onBackToParams,
}: InspectorFooterBarProps) {
  if (panelMode === "save") {
    return (
      <div className="shrink-0 pt-2.5 border-t border-zinc-200/90 dark:border-zinc-800/90 grid grid-cols-2 gap-1.5">
        <ActionButton size="sm" tone="neutral" onClick={onBackToParams}>
          <span>取消返回</span>
        </ActionButton>
        <ActionButton
          data-testid="btn-inspector-confirm-quick-save"
          type="submit"
          form={saveFormId}
          size="sm"
          tone="primary"
        >
          <Save className="h-3.5 w-3.5" />
          <span>确认保存预设</span>
        </ActionButton>
      </div>
    );
  }

  if (panelMode === "settings") {
    return (
      <div className="shrink-0 pt-2.5 border-t border-zinc-200/90 dark:border-zinc-800/90">
        <ActionButton size="sm" tone="neutral" onClick={onBackToParams} className="w-full">
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>返回参数调校</span>
        </ActionButton>
      </div>
    );
  }

  const tabResetLabel =
    tabDiffFromPreset > 0 && tabResetTarget === "preset"
      ? `还原「${activeTabLabel}」(${tabDiffFromPreset})`
      : tabCanReset
        ? `重置「${activeTabLabel}」默认`
        : `「${activeTabLabel}」已默认`;

  return (
    <div className="shrink-0 pt-2 border-t border-zinc-200/90 dark:border-zinc-800/90 space-y-2">
      {/* 精简辅助行：当前页签快捷重置 + 出厂默认重置 */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <button
          type="button"
          data-testid="btn-inspector-reset-tab"
          disabled={!tabCanReset}
          onClick={onResetCurrentTab}
          title={
            tabDiffFromPreset > 0
              ? `仅还原「${activeTabLabel}」页签下已修改的参数至当前预设值`
              : tabCanReset
                ? `仅恢复「${activeTabLabel}」页签参数为出厂默认值`
                : `「${activeTabLabel}」页签参数已处于默认状态`
          }
          className={cn(
            "inline-flex items-center gap-1 rounded px-1 py-0.5 font-medium tabular-nums transition-colors select-none",
            tabDiffFromPreset > 0
              ? "text-zinc-800 hover:bg-zinc-200/75 hover:text-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white"
              : tabCanReset
                ? "text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                : "text-zinc-400 opacity-50 pointer-events-none dark:text-zinc-600"
          )}
        >
          <RotateCcw className="h-3 w-3 shrink-0" />
          <span className="truncate">{tabResetLabel}</span>
        </button>

        {isDirty ? (
          <button
            type="button"
            data-testid="btn-inspector-reset-factory"
            disabled={isFactoryDefault}
            onClick={onResetFactoryDefault}
            title="丢弃所有调整并恢复至原版出厂默认参数"
            className="shrink-0 rounded px-1 py-0.5 text-zinc-500 transition-colors hover:bg-zinc-200/60 hover:text-zinc-900 disabled:opacity-40 disabled:pointer-events-none dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
          >
            恢复出厂默认
          </button>
        ) : (
          <span className="shrink-0 text-zinc-400 dark:text-zinc-500 select-none">
            {isFactoryDefault ? "已为出厂默认" : "与当前预设一致"}
          </span>
        )}
      </div>

      {/* 主操作按钮行：按当前状态平滑呈现，零换行零裁切 */}
      <div className="flex items-center gap-1.5">
        {!isDirty ? (
          <>
            <ActionButton
              data-testid="btn-inspector-reset-all"
              size="sm"
              tone="neutral"
              disabled={isFactoryDefault}
              onClick={onResetFactoryDefault}
              title="将全部 31 项光学与色彩参数恢复为出厂默认值"
              className="flex-1"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>重置默认</span>
            </ActionButton>
            <ActionButton
              data-testid="btn-inspector-quick-save"
              size="sm"
              tone="primary"
              onClick={onOpenQuickSave}
              title="将当前参数保存为新的自定义预设"
              className="flex-1"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              <span>存为新预设</span>
            </ActionButton>
          </>
        ) : isCustomPreset ? (
          <>
            <ActionButton
              data-testid="btn-inspector-revert-preset"
              size="sm"
              tone="neutral"
              onClick={onRevertToActivePreset}
              title="放弃未保存的调整，还原当前自定义预设"
              className="shrink-0 px-2.5"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>还原</span>
            </ActionButton>
            <ActionButton
              data-testid="btn-inspector-quick-save"
              size="sm"
              tone="neutral"
              onClick={onOpenQuickSave}
              title="保留原预设并将当前修改另存为新预设"
              className="flex-1"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              <span>另存为</span>
            </ActionButton>
            <ActionButton
              data-testid="btn-inspector-overwrite-save"
              size="sm"
              tone="primary"
              onClick={onOverwriteActivePreset}
              title="将当前调整直接覆盖保存到正在编辑的自定义预设"
              className="flex-1"
            >
              <Save className="h-3.5 w-3.5" />
              <span>覆盖保存</span>
            </ActionButton>
          </>
        ) : (
          <>
            <ActionButton
              data-testid="btn-inspector-revert-preset"
              size="sm"
              tone="neutral"
              onClick={onRevertToActivePreset}
              title="放弃未保存的调整，还原当前预设原始参数"
              className="flex-1"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>还原预设</span>
            </ActionButton>
            <ActionButton
              data-testid="btn-inspector-quick-save"
              size="sm"
              tone="primary"
              onClick={onOpenQuickSave}
              title="内置预设不可覆写，将当前调校参数保存为新预设"
              className="flex-1"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              <span>存为新预设</span>
            </ActionButton>
          </>
        )}
      </div>
    </div>
  );
}
