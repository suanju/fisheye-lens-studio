import { useEffect, useRef, useState } from "react";
import { ArrowLeft, BookmarkPlus } from "lucide-react";
import { SpotlightCard } from "@/components/fx";
import {
  Checkbox,
  Input,
  Label,
  StatusPill,
  StudioSelect,
} from "@/components/ui/studio-primitives";
import type { ParamDiffItem } from "@/lib/paramMeta";
import {
  RIM_STYLE_META_MAP,
  type FisheyeParams,
  type Preset,
  type PresetCategory,
} from "@/types/studio";

const CATEGORY_OPTIONS: Array<{ value: PresetCategory; label: string }> = [
  { value: "custom", label: "自定义" },
  { value: "classic", label: "经典" },
  { value: "portrait", label: "人像" },
  { value: "cinema", label: "胶片" },
  { value: "creative", label: "创意" },
  { value: "overlay", label: "挂件" },
];

function parseTagsInput(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export interface InspectorQuickSaveViewProps {
  formId: string;
  activePreset: Preset | undefined;
  customPresetCount: number;
  liveParams: FisheyeParams;
  changedItems: ParamDiffItem[];
  onSave: (draft: {
    name: string;
    description: string;
    category: PresetCategory;
    tags: string[];
    favorite: boolean;
  }) => Promise<void>;
  onCancel: () => void;
}

/**
 * 右侧面板内联「快速保存预设」工作区：
 * 不遮挡中央实时预览舞台，直接基于当前 31 项光学与色彩参数创建新预设。
 */
export function InspectorQuickSaveView({
  formId,
  activePreset,
  customPresetCount,
  liveParams,
  changedItems,
  onSave,
  onCancel,
}: InspectorQuickSaveViewProps) {
  const defaultSuggestedName = activePreset
    ? `${activePreset.name} · ${changedItems.length > 0 ? "调校" : "自定义"}`
    : `我的小圆镜预设 #${customPresetCount + 1}`;

  const [name, setName] = useState(defaultSuggestedName);
  const [category, setCategory] = useState<PresetCategory>(
    activePreset && !activePreset.builtIn ? activePreset.category : "custom"
  );
  const [description, setDescription] = useState(
    changedItems.length > 0 && activePreset
      ? `基于「${activePreset.name}」微调 ${changedItems.length} 项光学参数`
      : "基于当前舞台实时光学参数保存的自定义圆镜风格"
  );
  const [tagsText, setTagsText] = useState(
    activePreset?.tags?.length ? activePreset.tags.slice(0, 3).join(", ") : "直播伴侣, 自定义"
  );
  const [markFavorite, setMarkFavorite] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(timer);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onSave({
        name: name.trim() || defaultSuggestedName,
        description: description.trim(),
        category,
        tags: parseTagsInput(tagsText),
        favorite: markFavorite,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };

  const rimLabel = RIM_STYLE_META_MAP[liveParams.rimStyle || "classic"]?.shortLabel;

  return (
    <div className="flex flex-1 min-h-0 flex-col" onKeyDown={handleKeyDown}>
      {/* 子视图顶栏 */}
      <div className="flex shrink-0 items-center justify-between gap-2 pb-2 border-b border-zinc-200/80 dark:border-zinc-800/80">
        <div className="flex items-center gap-1.5 min-w-0">
          <BookmarkPlus className="h-3.5 w-3.5 shrink-0 text-zinc-700 dark:text-zinc-300" />
          <span className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            保存当前参数为新预设
          </span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <ArrowLeft className="h-3 w-3" />
          <span>返回调参</span>
        </button>
      </div>

      {/* 表单与快照摘要滚动区 */}
      <form
        id={formId}
        onSubmit={(e) => void handleSubmit(e)}
        className="flex-1 min-h-0 overflow-y-auto pr-1 pt-2.5 space-y-2.5"
      >
        <SpotlightCard className="p-3 space-y-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            预设基本信息
          </div>

          <div className="grid grid-cols-[1fr_98px] gap-2">
            <div className="space-y-1.5 min-w-0">
              <Label htmlFor="inspector-save-name">预设名称</Label>
              <Input
                ref={nameInputRef}
                id="inspector-save-name"
                data-testid="input-inspector-save-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：抖音暖肤小圆镜"
                disabled={submitting}
              />
            </div>

            <StudioSelect
              data-testid="select-inspector-save-category"
              label="风格分类"
              value={category}
              options={CATEGORY_OPTIONS}
              onChange={setCategory}
              disabled={submitting}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="inspector-save-desc">场景描述（选填）</Label>
            <Input
              id="inspector-save-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="描述鱼眼畸变手感、留白风格或适用场景..."
              disabled={submitting}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="inspector-save-tags">检索标签（逗号或空格分隔）</Label>
            <Input
              id="inspector-save-tags"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="例如：9:16, 特写, 直播伴侣"
              disabled={submitting}
            />
          </div>

          <div className="flex items-center gap-2 pt-1 border-t border-zinc-200/80 dark:border-zinc-800/80">
            <Checkbox
              id="inspector-save-favorite"
              checked={markFavorite}
              onCheckedChange={setMarkFavorite}
              disabled={submitting}
            />
            <Label
              htmlFor="inspector-save-favorite"
              className="cursor-pointer font-normal text-zinc-700 dark:text-zinc-300"
            >
              保存后自动加入星标收藏
            </Label>
          </div>
        </SpotlightCard>

        {/* 当前待保存的光学参数快照 */}
        <SpotlightCard className="p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              待保存参数快照
            </span>
            <span className="font-mono text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
              {changedItems.length > 0 ? `较原预设改 ${changedItems.length} 项` : "全量 31 项"}
            </span>
          </div>

          <div className="flex flex-wrap gap-1 font-mono tabular-nums text-[10.5px]">
            <StatusPill tone="info" className="px-2 py-0.5 text-[10.5px]">
              K={liveParams.fisheye.toFixed(2)}
            </StatusPill>
            <StatusPill tone="idle" className="px-2 py-0.5 text-[10.5px]">
              ZOOM {liveParams.zoom.toFixed(2)}×
            </StatusPill>
            <StatusPill tone="idle" className="px-2 py-0.5 text-[10.5px]">
              R={liveParams.circleR.toFixed(2)}
            </StatusPill>
            <StatusPill tone="idle" className="px-2 py-0.5 text-[10.5px]">
              SCALE {liveParams.circleScale.toFixed(2)}×
            </StatusPill>
            <StatusPill tone="idle" className="px-2 py-0.5 text-[10.5px]">
              {liveParams.sidesMode.toUpperCase()}
            </StatusPill>
            <StatusPill tone="idle" className="px-2 py-0.5 text-[10.5px]">
              {liveParams.cropMode === "source" ? "SRC" : liveParams.cropMode}
            </StatusPill>
            {liveParams.rotateDeg !== 0 && (
              <StatusPill tone="idle" className="px-2 py-0.5 text-[10.5px]">
                ROT {liveParams.rotateDeg}°
              </StatusPill>
            )}
            {liveParams.rimStyle !== "classic" && rimLabel && (
              <StatusPill tone="info" className="px-2 py-0.5 font-sans text-[10.5px]">
                镜圈 · {rimLabel}
              </StatusPill>
            )}
            {liveParams.transparent && (
              <StatusPill tone="warn" className="px-2 py-0.5 text-[10.5px]">
                ALPHA
              </StatusPill>
            )}
          </div>

          {changedItems.length > 0 && (
            <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400 pt-0.5">
              已调整：
              {changedItems
                .slice(0, 5)
                .map((item) => item.label)
                .join("、")}
              {changedItems.length > 5 ? ` 等 ${changedItems.length} 项` : ""}
            </p>
          )}
        </SpotlightCard>
      </form>
    </div>
  );
}
