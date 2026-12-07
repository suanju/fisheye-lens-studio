import { useMemo } from "react";
import { FolderKanban, SlidersHorizontal, Star } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { Preset } from "@/types/studio";

export type InspectorPanelMode = "params" | "save" | "settings";

export interface InspectorPresetHeaderProps {
  presets: Preset[];
  activePreset: Preset | undefined;
  activePresetId: string;
  changedCount: number;
  panelMode: InspectorPanelMode;
  onSelectPreset: (presetId: string) => void;
  onToggleFavorite: (presetId: string) => void;
  onToggleSettings: () => void;
  onOpenDiffInSettings: () => void;
  onOpenPresetManager: () => void;
}

/**
 * 右侧参数面板顶部预设上下文栏：
 * - 第一行展示当前预设属性（内置/自定义）、已修改参数计数（可点击直达差异明细）、收藏与「预设设置」开关；
 * - 第二行提供分组式快速预设切换器（自定义预设置顶）及预设库管理入口。
 */
export function InspectorPresetHeader({
  presets,
  activePreset,
  activePresetId,
  changedCount,
  panelMode,
  onSelectPreset,
  onToggleFavorite,
  onToggleSettings,
  onOpenDiffInSettings,
  onOpenPresetManager,
}: InspectorPresetHeaderProps) {
  const customPresets = useMemo(() => presets.filter((p) => !p.builtIn), [presets]);
  const builtInPresets = useMemo(() => presets.filter((p) => p.builtIn), [presets]);

  const isSettingsOpen = panelMode === "settings";
  const hasValue = presets.some((p) => p.id === activePresetId);

  return (
    <div className="shrink-0 rounded-xl border border-zinc-200/90 bg-white p-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-zinc-800/90 dark:bg-zinc-950/75 dark:shadow-none space-y-2">
      {/* 第一行：当前预设标识 + 修改状态 + 收藏与预设设置 */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="shrink-0 text-[11px] font-semibold tracking-wide text-zinc-500 dark:text-zinc-400">
            当前预设
          </span>

          {activePreset && (
            <span className="shrink-0 rounded border border-zinc-200/90 bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium leading-none text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              {activePreset.builtIn ? "内置" : "自定义"}
            </span>
          )}

          {changedCount > 0 && (
            <button
              type="button"
              data-testid="btn-inspector-dirty-badge"
              onClick={onOpenDiffInSettings}
              title="点击在预设设置中查看修改明细并逐项还原"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-zinc-300 bg-zinc-200/80 px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums text-zinc-900 transition-colors hover:bg-zinc-300/75 dark:border-zinc-600/80 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700/90"
            >
              <span className="h-1 w-1 rounded-full bg-zinc-800 dark:bg-zinc-200" />
              <span>已改 {changedCount} 项</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="btn-inspector-favorite"
            disabled={!activePreset}
            onClick={() => activePreset && onToggleFavorite(activePreset.id)}
            title={activePreset?.favorite ? "取消收藏当前预设" : "收藏当前预设"}
            aria-label={activePreset?.favorite ? "取消收藏当前预设" : "收藏当前预设"}
            className={cn(
              "inline-flex h-6 w-6 items-center justify-center rounded-md border transition-colors",
              "disabled:opacity-40 disabled:pointer-events-none",
              activePreset?.favorite
                ? "border-zinc-300 bg-zinc-100 text-zinc-900 hover:bg-zinc-200/80 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                : "border-transparent text-zinc-400 hover:border-zinc-200 hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-500 dark:hover:border-zinc-800 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
            )}
          >
            <Star
              className={cn(
                "h-3.5 w-3.5",
                activePreset?.favorite && "fill-zinc-900 dark:fill-zinc-100"
              )}
            />
          </button>

          <button
            type="button"
            data-testid="btn-inspector-preset-settings"
            onClick={onToggleSettings}
            title={isSettingsOpen ? "返回参数调校面板" : "打开预设设置、变更明细与管理选项"}
            aria-pressed={isSettingsOpen}
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors select-none",
              "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400",
              isSettingsOpen
                ? "border-zinc-900 bg-zinc-900 text-zinc-50 dark:border-zinc-200 dark:bg-zinc-100 dark:text-zinc-950"
                : "border-zinc-200/90 bg-zinc-50 text-zinc-700 hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            )}
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>预设设置</span>
          </button>
        </div>
      </div>

      {/* 第二行：快速预设下拉切换器 + 预设库管理中心入口 */}
      <div className="flex items-center gap-1.5">
        <Select
          value={hasValue ? activePresetId : undefined}
          onValueChange={onSelectPreset}
          disabled={presets.length === 0}
        >
          <SelectTrigger
            data-testid="select-inspector-active-preset"
            aria-label="快速切换光学预设"
            className="h-8 flex-1 min-w-0 font-medium"
          >
            <SelectValue placeholder={activePreset?.name || "选择光学预设..."} />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {customPresets.length > 0 && (
              <>
                <SelectGroup>
                  <SelectLabel>自定义预设 ({customPresets.length})</SelectLabel>
                  {customPresets.map((preset) => (
                    <SelectItem key={preset.id} value={preset.id}>
                      {preset.favorite ? `★ ${preset.name}` : preset.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
              </>
            )}
            <SelectGroup>
              <SelectLabel>内置光学预设 ({builtInPresets.length})</SelectLabel>
              {builtInPresets.map((preset) => (
                <SelectItem key={preset.id} value={preset.id}>
                  {preset.favorite ? `★ ${preset.name}` : preset.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <button
          type="button"
          data-testid="btn-inspector-open-manager"
          onClick={onOpenPresetManager}
          title="打开完整预设库管理中心（批量编辑 / JSON 导入导出）"
          aria-label="打开完整预设库管理中心"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-zinc-200/90 bg-white text-zinc-600 shadow-sm transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <FolderKanban className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
