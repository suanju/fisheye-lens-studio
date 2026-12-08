import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  Copy,
  FileJson2,
  FolderKanban,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { SpotlightCard } from "@/components/fx";
import {
  ActionButton,
  Checkbox,
  Input,
  Label,
  StudioSelect,
} from "@/components/ui/studio-primitives";
import { copyTextToClipboard } from "@/lib/fileExport";
import type { ParamDiffItem } from "@/lib/paramMeta";
import {
  PRESET_CATEGORY_LABELS,
  type FisheyeParams,
  type Preset,
  type PresetCategory,
} from "@/types/studio";

const CATEGORY_OPTIONS: Array<{ value: PresetCategory; label: string }> = [
  { value: "classic", label: "经典" },
  { value: "portrait", label: "人像" },
  { value: "cinema", label: "胶片" },
  { value: "creative", label: "创意" },
  { value: "overlay", label: "挂件" },
  { value: "custom", label: "自定义" },
];

function parseTagsInput(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export interface InspectorPresetSettingsViewProps {
  activePreset: Preset | undefined;
  liveParams: FisheyeParams;
  changedItems: ParamDiffItem[];
  isFactoryDefault: boolean;
  onBack: () => void;
  onOpenQuickSave: () => void;
  onUpdatePreset: (
    id: string,
    input: {
      name: string;
      description: string;
      category: PresetCategory;
      tags: string[];
      params: FisheyeParams;
    }
  ) => Promise<Preset | null>;
  onOverwriteActivePreset: () => Promise<void>;
  onDuplicatePreset: (id: string) => Promise<Preset | null>;
  onDeletePreset: (id: string) => Promise<void>;
  onRevertSingleParam: (key: keyof FisheyeParams, label: string) => void;
  onRevertAllToPreset: () => void;
  onResetFactoryDefault: () => void;
  onOpenPresetManager: (tab: "edit" | "io") => void;
}

/**
 * 右侧面板内联「预设设置」工作区：
 * - 自定义预设支持原地重命名、修改分类/描述/标签、同步实时参数、克隆与二次确认删除；
 * - 内置预设清晰展示模板信息并提供一键「存为新预设」与「克隆可编辑副本」；
 * - 内置实时「参数变更明细」表，支持逐项精准还原与一键复制当前预设 JSON。
 */
export function InspectorPresetSettingsView({
  activePreset,
  liveParams,
  changedItems,
  isFactoryDefault,
  onBack,
  onOpenQuickSave,
  onUpdatePreset,
  onOverwriteActivePreset,
  onDuplicatePreset,
  onDeletePreset,
  onRevertSingleParam,
  onRevertAllToPreset,
  onResetFactoryDefault,
  onOpenPresetManager,
}: InspectorPresetSettingsViewProps) {
  const [name, setName] = useState(activePreset?.name ?? "");
  const [category, setCategory] = useState<PresetCategory>(activePreset?.category ?? "custom");
  const [description, setDescription] = useState(activePreset?.description ?? "");
  const [tagsText, setTagsText] = useState((activePreset?.tags ?? []).join(", "));
  const [syncLiveParams, setSyncLiveParams] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const savedTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  // 当切换激活预设或参数更新时，同步表单字段
  useEffect(() => {
    setName(activePreset?.name ?? "");
    setCategory(activePreset?.category ?? "custom");
    setDescription(activePreset?.description ?? "");
    setTagsText((activePreset?.tags ?? []).join(", "));
    setSyncLiveParams(true);
    setConfirmDelete(false);
    setSavedToast(false);
  }, [activePreset?.id, activePreset?.updatedAt]);

  const isDirty = changedItems.length > 0;
  const isCustom = Boolean(activePreset && !activePreset.builtIn);

  const handleSaveMeta = async () => {
    if (!activePreset || activePreset.builtIn) return;
    const updated = await onUpdatePreset(activePreset.id, {
      name: name.trim() || activePreset.name,
      description: description.trim(),
      category,
      tags: parseTagsInput(tagsText),
      params: syncLiveParams ? { ...liveParams } : { ...activePreset.params },
    });
    if (updated) {
      setSavedToast(true);
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
      savedTimerRef.current = window.setTimeout(() => {
        setSavedToast(false);
        savedTimerRef.current = null;
      }, 1800);
    }
  };

  const handleCopyCurrentPresetJson = async () => {
    const payload = {
      version: 2,
      app: "Fisheye Lens Studio",
      exportedAt: new Date().toISOString(),
      presets: [
        {
          name: activePreset ? `${activePreset.name}${isDirty ? " (已微调)" : ""}` : "当前光学参数",
          description: activePreset?.description || "由右侧参数面板导出的光学预设快照",
          category: activePreset?.category || "custom",
          tags: activePreset?.tags || ["自定义"],
          favorite: Boolean(activePreset?.favorite),
          builtIn: false,
          params: { ...liveParams },
        },
      ],
    };
    const ok = await copyTextToClipboard(JSON.stringify(payload, null, 2));
    if (ok) {
      setCopiedJson(true);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedJson(false);
        copiedTimerRef.current = null;
      }, 1600);
    } else {
      // 无剪贴板权限时打开完整管理弹窗的导入导出页签兜底
      onOpenPresetManager("io");
    }
  };

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      {/* 子视图顶栏 */}
      <div className="flex shrink-0 items-center justify-between gap-2 pb-2 border-b border-zinc-200/80 dark:border-zinc-800/80">
        <div className="flex items-center gap-1.5 min-w-0">
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-zinc-700 dark:text-zinc-300" />
          <span className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            预设设置与参数管理
          </span>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 transition-colors hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <ArrowLeft className="h-3 w-3" />
          <span>返回调参</span>
        </button>
      </div>

      {/* 滚动设置内容 */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-1 pt-2.5 space-y-2.5">
        {/* 区块 1：当前预设属性配置 */}
        <SpotlightCard className="p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              当前预设属性
            </span>
            <span className="rounded border border-zinc-200/90 bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium leading-none text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              {isCustom ? "自定义 · 可编辑" : "内置模板 · 只读"}
            </span>
          </div>

          {isCustom && activePreset ? (
            <div className="space-y-2.5">
              <div className="grid grid-cols-[1fr_98px] gap-2">
                <div className="space-y-1 min-w-0">
                  <Label htmlFor="settings-preset-name">预设名称</Label>
                  <Input
                    id="settings-preset-name"
                    data-testid="input-inspector-settings-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="输入预设名称..."
                  />
                </div>

                <StudioSelect
                  label="风格分类"
                  value={category}
                  options={CATEGORY_OPTIONS}
                  onChange={setCategory}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="settings-preset-desc">场景描述</Label>
                <Input
                  id="settings-preset-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="填写适用直播或拍摄场景..."
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="settings-preset-tags">检索标签</Label>
                <Input
                  id="settings-preset-tags"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="逗号或空格分隔..."
                />
              </div>

              {isDirty && (
                <div className="flex items-center gap-2 pt-0.5">
                  <Checkbox
                    id="settings-sync-live-params"
                    checked={syncLiveParams}
                    onCheckedChange={setSyncLiveParams}
                  />
                  <Label
                    htmlFor="settings-sync-live-params"
                    className="cursor-pointer font-normal text-zinc-700 dark:text-zinc-300"
                  >
                    保存时同步写入当前已改的 {changedItems.length} 项参数
                  </Label>
                </div>
              )}

              <div className="flex items-center gap-1.5 pt-1">
                <ActionButton
                  data-testid="btn-inspector-save-settings"
                  size="xs"
                  tone="primary"
                  onClick={() => void handleSaveMeta()}
                  className="flex-1"
                >
                  {savedToast ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
                  <span>{savedToast ? "已保存设置" : "保存预设设置"}</span>
                </ActionButton>

                <ActionButton
                  size="xs"
                  tone="neutral"
                  onClick={() => void onDuplicatePreset(activePreset.id)}
                  title="克隆当前预设为新副本"
                >
                  <Copy className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  <span>克隆</span>
                </ActionButton>
              </div>

              {/* 二次确认安全删除行 */}
              <div className="pt-2 border-t border-zinc-200/80 dark:border-zinc-800/80">
                {!confirmDelete ? (
                  <button
                    type="button"
                    data-testid="btn-inspector-delete-preset"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-md py-1 text-[11px] font-medium text-zinc-500 transition-colors hover:bg-red-50 hover:text-red-700 dark:text-zinc-400 dark:hover:bg-red-950/60 dark:hover:text-red-300"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>删除此自定义预设</span>
                  </button>
                ) : (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-red-200/90 bg-red-50/70 px-2.5 py-1.5 dark:border-red-900/70 dark:bg-red-950/40">
                    <span className="truncate text-[11px] font-medium text-red-700 dark:text-red-300">
                      确认删除该预设？
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="rounded px-2 py-0.5 text-[11px] text-zinc-600 hover:bg-white/80 dark:text-zinc-300 dark:hover:bg-zinc-900/70"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        data-testid="btn-inspector-confirm-delete"
                        onClick={() => {
                          void onDeletePreset(activePreset.id);
                          setConfirmDelete(false);
                        }}
                        className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-red-700 dark:bg-red-700 dark:hover:bg-red-600"
                      >
                        确认删除
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {activePreset && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {activePreset.name}
                    </span>
                    <span className="shrink-0 rounded border border-zinc-200/90 bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                      {PRESET_CATEGORY_LABELS[activePreset.category] || "经典"}
                    </span>
                  </div>
                  {activePreset.description && (
                    <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                      {activePreset.description}
                    </p>
                  )}
                  {activePreset.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {activePreset.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded border border-zinc-200/80 bg-zinc-50 px-1.5 py-0.5 text-[10px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-400"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-lg border border-zinc-200/80 bg-zinc-50/90 p-2 text-[11px] leading-relaxed text-zinc-600 dark:border-zinc-800/80 dark:bg-zinc-900/55 dark:text-zinc-400">
                内置模板受保护不可覆写。可将当前调校参数直接存为新预设，或克隆一份独立副本进行自由命名与编辑。
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <ActionButton size="xs" tone="primary" onClick={onOpenQuickSave}>
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  <span>存为新预设</span>
                </ActionButton>
                <ActionButton
                  data-testid="btn-inspector-clone-builtin"
                  size="xs"
                  tone="neutral"
                  disabled={!activePreset}
                  onClick={() => activePreset && void onDuplicatePreset(activePreset.id)}
                >
                  <Copy className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                  <span>克隆可编辑副本</span>
                </ActionButton>
              </div>
            </div>
          )}
        </SpotlightCard>

        {/* 区块 2：参数修改明细（支持逐项精准还原） */}
        <SpotlightCard className="p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              参数变更明细
            </span>
            <span className="font-mono text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
              {isDirty ? `${changedItems.length} 项已修改` : "与预设一致"}
            </span>
          </div>

          {!isDirty ? (
            <div className="rounded-lg border border-dashed border-zinc-200/90 py-3 px-2.5 text-center text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
              当前全部 31 项光学与色彩参数与「{activePreset?.name || "抖音外置大猫眼鱼眼"}」完全一致
            </div>
          ) : (
            <div className="space-y-2">
              <div className="max-h-44 overflow-y-auto pr-0.5 space-y-1">
                {changedItems.map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-2 rounded-md border border-zinc-200/80 bg-zinc-50/85 px-2 py-1.5 text-[11px] dark:border-zinc-800/80 dark:bg-zinc-900/60"
                  >
                    <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                      {item.label}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-[10.5px]">
                      <span className="text-zinc-400 line-through dark:text-zinc-500">
                        {item.baselineText}
                      </span>
                      <span className="text-zinc-400 dark:text-zinc-600">→</span>
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                        {item.currentText}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRevertSingleParam(item.key, item.label)}
                        title={`还原「${item.label}」为 ${item.baselineText}`}
                        aria-label={`还原${item.label}`}
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-500 transition-colors hover:bg-zinc-200/80 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                <ActionButton size="xs" tone="neutral" onClick={onRevertAllToPreset}>
                  <RotateCcw className="h-3 w-3" />
                  <span>全部还原预设</span>
                </ActionButton>
                {isCustom ? (
                  <ActionButton
                    size="xs"
                    tone="primary"
                    onClick={() => void onOverwriteActivePreset()}
                  >
                    <Save className="h-3 w-3" />
                    <span>覆盖写入预设</span>
                  </ActionButton>
                ) : (
                  <ActionButton size="xs" tone="primary" onClick={onOpenQuickSave}>
                    <BookmarkPlus className="h-3 w-3" />
                    <span>另存为新预设</span>
                  </ActionButton>
                )}
              </div>
            </div>
          )}
        </SpotlightCard>

        {/* 区块 3：预设库与数据工具 */}
        <SpotlightCard className="p-3 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            预设库与数据工具
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <ActionButton
              data-testid="btn-inspector-copy-json"
              size="xs"
              tone="neutral"
              onClick={() => void handleCopyCurrentPresetJson()}
            >
              {copiedJson ? (
                <Check className="h-3.5 w-3.5 text-zinc-900 dark:text-zinc-100" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
              )}
              <span>{copiedJson ? "已复制 JSON" : "复制参数 JSON"}</span>
            </ActionButton>

            <ActionButton
              size="xs"
              tone="neutral"
              onClick={() => onOpenPresetManager("io")}
            >
              <FileJson2 className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
              <span>导入 / 导出</span>
            </ActionButton>

            <ActionButton
              size="xs"
              tone="neutral"
              onClick={() => onOpenPresetManager("edit")}
            >
              <FolderKanban className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
              <span>预设库管理</span>
            </ActionButton>

            <ActionButton
              size="xs"
              tone="neutral"
              disabled={isFactoryDefault}
              onClick={onResetFactoryDefault}
            >
              <RotateCcw className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
              <span>恢复出厂默认</span>
            </ActionButton>
          </div>
        </SpotlightCard>
      </div>
    </div>
  );
}
