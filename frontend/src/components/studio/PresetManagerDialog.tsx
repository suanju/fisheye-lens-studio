import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  FileUp,
  FolderPlus,
  Pencil,
  Save,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { AnimatedSegmentedControl } from "@/components/fx";
import {
  ActionButton,
  Checkbox,
  FileTriggerButton,
  Input,
  Label,
  ModalDialog,
  StatusPill,
  StudioSelect,
  Textarea,
} from "@/components/ui/studio-primitives";
import { copyTextToClipboard, downloadTextFile } from "@/lib/fileExport";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/useStudioStore";
import {
  PRESET_CATEGORY_LABELS,
  type PresetCategory,
} from "@/types/studio";

const CATEGORY_OPTIONS: Array<{ value: PresetCategory; label: string }> = [
  { value: "classic", label: "经典 (Classic)" },
  { value: "portrait", label: "人像 (Portrait)" },
  { value: "cinema", label: "胶片 (Cinema)" },
  { value: "creative", label: "创意 (Creative)" },
  { value: "overlay", label: "挂件 (Alpha Overlay)" },
  { value: "custom", label: "自定义 (Custom)" },
];

function parseTagsInput(raw: string): string[] {
  return raw
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export function PresetManagerDialog() {
  const open = useStudioStore((s) => s.presetManagerOpen);
  const initialTab = useStudioStore((s) => s.presetManagerTab);
  const targetId = useStudioStore((s) => s.presetManagerTargetId);
  const presets = useStudioStore((s) => s.presets);
  const liveParams = useStudioStore((s) => s.params);

  const setOpen = useStudioStore((s) => s.setPresetManagerOpen);
  const applyPreset = useStudioStore((s) => s.applyPreset);
  const createPreset = useStudioStore((s) => s.createPreset);
  const updateExistingPreset = useStudioStore((s) => s.updateExistingPreset);
  const duplicatePresetById = useStudioStore((s) => s.duplicatePresetById);
  const toggleFavoriteById = useStudioStore((s) => s.toggleFavoriteById);
  const deletePresetById = useStudioStore((s) => s.deletePresetById);
  const exportPresetsAsJson = useStudioStore((s) => s.exportPresetsAsJson);
  const importPresetsFromJson = useStudioStore((s) => s.importPresetsFromJson);

  const [tab, setTab] = useState<"edit" | "io">("edit");
  const [editingId, setEditingId] = useState<string | null>(null);

  // 标签页 1：新建与编辑表单字段
  const [name, setName] = useState("");
  const [category, setCategory] = useState<PresetCategory>("custom");
  const [description, setDescription] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [overwriteParamsWithLive, setOverwriteParamsWithLive] = useState(true);
  const [feedbackMsg, setFeedbackMsg] = useState("");

  // 标签页 2：批量管理与 JSON 导入导出状态
  const [selectedExportIds, setSelectedExportIds] = useState<string[]>([]);
  const [exportedJson, setExportedJson] = useState("");
  const [importJsonText, setImportJsonText] = useState("");
  const [copiedJson, setCopiedJson] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const customPresets = useMemo(() => presets.filter((p) => !p.builtIn), [presets]);
  const builtInCount = useMemo(() => presets.filter((p) => p.builtIn).length, [presets]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // 仅在弹窗打开或外部目标变更时初始化页签与编辑表单，避免内部收藏/新建/克隆触发 presets 变化时意外重置页签或清空提示
  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setFeedbackMsg("");

    const latestPresets = useStudioStore.getState().presets;
    const editable = targetId
      ? latestPresets.find((p) => p.id === targetId && !p.builtIn) || null
      : null;

    if (editable) {
      setEditingId(editable.id);
      setName(editable.name);
      setCategory(editable.category);
      setDescription(editable.description);
      setTagsText((editable.tags || []).join(", "));
      setOverwriteParamsWithLive(false);
    } else {
      setEditingId(null);
      setName("");
      setCategory("custom");
      setDescription("基于当前舞台实时光学参数保存的自定义圆镜风格");
      setTagsText("直播伴侣, 自定义");
      setOverwriteParamsWithLive(true);
    }
  }, [initialTab, open, targetId]);

  const selectPresetForEdit = (id: string | null) => {
    setFeedbackMsg("");
    if (!id) {
      setEditingId(null);
      setName("");
      setCategory("custom");
      setDescription("基于当前舞台实时光学参数保存的自定义圆镜风格");
      setTagsText("直播伴侣, 自定义");
      setOverwriteParamsWithLive(true);
      return;
    }
    const found = presets.find((p) => p.id === id && !p.builtIn);
    if (!found) return;
    setEditingId(found.id);
    setName(found.name);
    setCategory(found.category);
    setDescription(found.description);
    setTagsText((found.tags || []).join(", "));
    setOverwriteParamsWithLive(false);
  };

  const handleSaveNewPreset = async () => {
    const cleanName = name.trim() || `我的小圆镜预设 #${customPresets.length + 1}`;
    const saved = await createPreset({
      name: cleanName,
      description: description.trim(),
      category,
      tags: parseTagsInput(tagsText),
      params: { ...liveParams },
    });
    if (saved) {
      setFeedbackMsg(`已创建并启用新预设「${saved.name}」`);
      setEditingId(saved.id);
    }
  };

  const handleUpdateSelectedPreset = async () => {
    if (!editingId) return;
    const target = presets.find((p) => p.id === editingId && !p.builtIn);
    if (!target) return;
    const updated = await updateExistingPreset(editingId, {
      name: name.trim() || target.name,
      description: description.trim(),
      category,
      tags: parseTagsInput(tagsText),
      params: overwriteParamsWithLive ? { ...liveParams } : { ...target.params },
    });
    if (updated) {
      setFeedbackMsg(`已保存对预设「${updated.name}」的修改`);
    }
  };

  const handleDeleteEditingPreset = async () => {
    if (!editingId) return;
    await deletePresetById(editingId);
    selectPresetForEdit(null);
    setFeedbackMsg("已删除该自定义预设");
  };

  const toggleExportSelection = (id: string) => {
    setSelectedExportIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleGenerateExportJson = async () => {
    try {
      const json = await exportPresetsAsJson(selectedExportIds);
      setExportedJson(json);
      setFeedbackMsg(
        selectedExportIds.length > 0
          ? `已生成 ${selectedExportIds.length} 个勾选预设的 JSON 数据包`
          : `已生成全部 ${presets.length} 个预设的 JSON 数据包`
      );
    } catch (err) {
      setFeedbackMsg(`导出 JSON 失败: ${String(err)}`);
    }
  };

  const handleCopyExportJson = async () => {
    if (!exportedJson) return;
    const ok = await copyTextToClipboard(exportedJson);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    if (ok) {
      setCopiedJson(true);
      setFeedbackMsg("已复制导出 JSON 至剪贴板");
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedJson(false);
        copyTimerRef.current = null;
      }, 1500);
    } else {
      setFeedbackMsg("剪贴板写入受限，请手动选中文本框复制");
    }
  };

  const handleDownloadExportJson = () => {
    if (!exportedJson) return;
    const ok = downloadTextFile(
      exportedJson,
      "fisheye-studio-presets.json",
      "application/json;charset=utf-8"
    );
    if (ok) {
      setFeedbackMsg("已下载预设包 fisheye-studio-presets.json");
    }
  };

  const handleImportJson = async () => {
    const trimmed = importJsonText.trim();
    if (!trimmed) {
      setFeedbackMsg("请先粘贴预设 JSON 内容或从本地选择 .json 文件");
      return;
    }
    try {
      await importPresetsFromJson(trimmed);
      setImportJsonText("");
      setFeedbackMsg("JSON 预设包导入成功，已同步至预设库");
    } catch (err) {
      setFeedbackMsg(`导入失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleLoadJsonFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      setImportJsonText(content);
      setFeedbackMsg(`已读取文件 ${file.name}，点击「导入 JSON 预设包」完成导入`);
    };
    reader.readAsText(file, "utf-8");
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={setOpen}
      title="光学预设库管理中心"
      subtitle={`管理 ${builtInCount} 款多风格内置镜头与用户自定义预设，支持分类标签归档及 JSON 预设包跨机分享`}
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="w-80 shrink-0">
            <AnimatedSegmentedControl
              layoutId="preset-manager-tabs"
              value={tab}
              options={[
                { value: "edit", label: "保存 / 编辑预设" },
                { value: "io", label: "批量管理与导入导出" },
              ]}
              onChange={setTab}
              columns={2}
            />
          </div>

          {feedbackMsg && (
            <StatusPill tone="info" className="min-w-0 max-w-sm">
              <span className="truncate" title={feedbackMsg}>
                {feedbackMsg}
              </span>
            </StatusPill>
          )}
        </div>

        {/* ==================== 标签页 1：保存 / 编辑预设 ==================== */}
        {tab === "edit" && (
          <div className="grid grid-cols-[210px_1fr] gap-4 min-h-[340px]">
            {/* 左侧列表：新建预设与已有自定义预设 */}
            <div className="border-r border-zinc-200/90 dark:border-zinc-800/80 pr-3 flex flex-col gap-2 max-h-[min(370px,50vh)] overflow-y-auto no-scrollbar">
              <button
                type="button"
                onClick={() => selectPresetForEdit(null)}
                className={cn(
                  "w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs font-medium text-left transition-colors",
                  editingId === null
                    ? "border-zinc-900 bg-zinc-900 text-zinc-50 dark:border-zinc-500/80 dark:bg-zinc-800 dark:text-zinc-100"
                    : "border-zinc-200/90 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300 dark:hover:bg-zinc-900"
                )}
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0 opacity-85" />
                <span>从当前实时参数新建</span>
              </button>

              <div className="text-[11px] font-medium text-zinc-500 pt-1 px-1">
                已有自定义预设 ({customPresets.length})
              </div>

              {customPresets.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-300 dark:border-zinc-800 p-3 text-[11px] text-zinc-500 leading-relaxed">
                  暂无自定义预设。可在右侧输入名称保存当前舞台参数，或在预设栏克隆任意内置镜头。
                </div>
              ) : (
                customPresets.map((cp) => (
                  <button
                    key={cp.id}
                    type="button"
                    onClick={() => selectPresetForEdit(cp.id)}
                    className={cn(
                      "w-full px-2.5 py-2 rounded-lg border text-left transition-colors",
                      editingId === cp.id
                        ? "border-zinc-900 bg-zinc-900 text-zinc-50 dark:border-zinc-500/80 dark:bg-zinc-800/90 dark:text-white"
                        : "border-zinc-200/90 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800/80 dark:bg-zinc-950/60 dark:text-zinc-300 dark:hover:bg-zinc-900/70"
                    )}
                  >
                    <div className="text-xs font-medium truncate">{cp.name}</div>
                    <div
                      className={cn(
                        "text-[10px] mt-0.5 tabular-nums",
                        editingId === cp.id ? "text-zinc-300 dark:text-zinc-400" : "text-zinc-500"
                      )}
                    >
                      {PRESET_CATEGORY_LABELS[cp.category]} · K={cp.params.fisheye.toFixed(2)}
                    </div>
                  </button>
                ))
              )}
            </div>

            {/* 右侧编辑表单 */}
            <div className="space-y-3">
              <div className="grid grid-cols-[1fr_170px] gap-3">
                <div className="block space-y-1">
                  <Label htmlFor="preset-name-input">预设名称</Label>
                  <Input
                    id="preset-name-input"
                    data-testid="input-new-preset-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：我的抖音竖屏暖光小圆镜"
                  />
                </div>

                <StudioSelect
                  data-testid="select-new-preset-category"
                  label="风格分类"
                  value={category}
                  options={CATEGORY_OPTIONS}
                  onChange={setCategory}
                />
              </div>

              <div className="block space-y-1">
                <Label htmlFor="preset-desc-input">场景描述与备注</Label>
                <Input
                  id="preset-desc-input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="简要描述鱼眼畸变强度、两侧留白风格或适用直播场景..."
                />
              </div>

              <div className="block space-y-1">
                <Label htmlFor="preset-tags-input">检索标签 (逗号或空格分隔)</Label>
                <Input
                  id="preset-tags-input"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="例如：9:16, 特写, 赛博光环"
                />
              </div>

              {/* 当前舞台实时光学参数摘要 */}
              <div className="rounded-lg border border-zinc-200/90 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-900/55 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">
                    当前舞台实时光学参数快照
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400">
                    ROT {liveParams.rotateDeg}° · CROP {liveParams.cropMode}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 font-mono tabular-nums text-[11px]">
                  <StatusPill tone="info">K={liveParams.fisheye.toFixed(2)}</StatusPill>
                  <StatusPill tone="idle">ZOOM {liveParams.zoom.toFixed(2)}×</StatusPill>
                  <StatusPill tone="idle">R={liveParams.circleR.toFixed(2)}</StatusPill>
                  <StatusPill tone="idle">SIDES={liveParams.sidesMode.toUpperCase()}</StatusPill>
                  {liveParams.rimStyle !== "classic" && (
                    <StatusPill tone="info">RIM={liveParams.rimStyle.toUpperCase()}</StatusPill>
                  )}
                  <StatusPill tone="idle">GLOW={liveParams.rimGlow.toFixed(2)}</StatusPill>
                  <StatusPill tone="idle">TEMP={liveParams.temperature.toFixed(2)}</StatusPill>
                </div>

                {editingId !== null && (
                  <div className="flex items-center gap-2 pt-1 text-xs text-zinc-700 dark:text-zinc-300">
                    <Checkbox
                      id="overwrite-live-params"
                      checked={overwriteParamsWithLive}
                      onCheckedChange={setOverwriteParamsWithLive}
                    />
                    <Label
                      htmlFor="overwrite-live-params"
                      className="cursor-pointer font-normal"
                    >
                      更新时同时用当前舞台实时参数覆盖该预设的光学参数
                    </Label>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2">
                <div>
                  {editingId !== null && (
                    <ActionButton
                      size="sm"
                      tone="danger"
                      onClick={() => void handleDeleteEditingPreset()}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>删除该预设</span>
                    </ActionButton>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {editingId !== null && (
                    <ActionButton
                      size="sm"
                      tone="neutral"
                      onClick={() => void handleUpdateSelectedPreset()}
                    >
                      <Pencil className="w-3.5 h-3.5 text-zinc-600 dark:text-zinc-300" />
                      <span>保存修改</span>
                    </ActionButton>
                  )}

                  <ActionButton
                    data-testid="btn-confirm-save-preset"
                    size="sm"
                    tone="primary"
                    onClick={() => void handleSaveNewPreset()}
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{editingId !== null ? "另存为新预设" : "保存为新预设"}</span>
                  </ActionButton>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== 标签页 2：批量管理与 JSON 导入导出 ==================== */}
        {tab === "io" && (
          <div className="grid grid-cols-[1.05fr_1fr] gap-4 min-h-[360px]">
            {/* 左侧：全部预设批量勾选列表 */}
            <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/85 dark:border-zinc-800 dark:bg-zinc-900/40 p-3 flex flex-col min-h-0 max-h-[min(390px,52vh)]">
              <div className="flex items-center justify-between pb-2 mb-2 border-b border-zinc-200/90 dark:border-zinc-800/80">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  全部预设列表 ({presets.length})
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSelectedExportIds(presets.map((p) => p.id))}
                    className="text-zinc-700 hover:text-zinc-950 dark:text-zinc-200 dark:hover:text-white"
                  >
                    全选
                  </button>
                  <span className="text-zinc-300 dark:text-zinc-700">|</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedExportIds(presets.filter((p) => !p.builtIn).map((p) => p.id))
                    }
                    className="text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                  >
                    仅自定义
                  </button>
                  <span className="text-zinc-300 dark:text-zinc-700">|</span>
                  <button
                    type="button"
                    onClick={() => setSelectedExportIds([])}
                    className="text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                  >
                    清空
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-1.5">
                {presets.map((p) => {
                  const checked = selectedExportIds.includes(p.id);
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200/90 bg-white dark:border-zinc-800/80 dark:bg-zinc-950/70 px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <Checkbox
                          id={`export-preset-${p.id}`}
                          checked={checked}
                          onCheckedChange={() => toggleExportSelection(p.id)}
                        />
                        <label
                          htmlFor={`export-preset-${p.id}`}
                          className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer select-none"
                        >
                          <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">
                            {p.name}
                          </span>
                          <span className="shrink-0 text-[10px] text-zinc-500">
                            {p.builtIn ? "内置" : "自定义"}
                          </span>
                        </label>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          title="应用预览"
                          onClick={() => applyPreset(p.id)}
                          className="px-1.5 py-0.5 rounded text-[10px] bg-zinc-100 text-zinc-700 hover:bg-zinc-200 hover:text-zinc-950 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700 dark:hover:text-white"
                        >
                          应用
                        </button>
                        <button
                          type="button"
                          title={p.favorite ? "取消收藏" : "收藏"}
                          onClick={() => void toggleFavoriteById(p.id)}
                          className={cn(
                            "p-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800",
                            p.favorite ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-300 dark:text-zinc-600"
                          )}
                        >
                          <Star
                            className={cn(
                              "w-3.5 h-3.5",
                              p.favorite && "fill-zinc-900 dark:fill-zinc-200"
                            )}
                          />
                        </button>
                        <button
                          type="button"
                          title="克隆副本"
                          onClick={() => void duplicatePresetById(p.id)}
                          className="p-1 rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        {!p.builtIn && (
                          <>
                            <button
                              type="button"
                              title="编辑预设"
                              onClick={() => {
                                selectPresetForEdit(p.id);
                                setTab("edit");
                              }}
                              className="p-1 rounded text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="删除自定义预设"
                              onClick={() => void deletePresetById(p.id)}
                              className="p-1 rounded text-zinc-500 hover:bg-red-50 hover:text-red-600 dark:text-zinc-400 dark:hover:bg-red-950/70 dark:hover:text-red-300"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 右侧：JSON 导出与导入面板 */}
            <div className="space-y-3">
              {/* 导出卡片 */}
              <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/85 dark:border-zinc-800 dark:bg-zinc-900/40 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    导出 JSON 预设包{" "}
                    <span className="tabular-nums text-zinc-500 font-normal">
                      ({selectedExportIds.length > 0 ? `已选 ${selectedExportIds.length}` : "全部"})
                    </span>
                  </span>
                  <ActionButton
                    data-testid="btn-export-presets-json"
                    size="xs"
                    tone="primary"
                    className="shrink-0"
                    onClick={() => void handleGenerateExportJson()}
                  >
                    <Download className="w-3 h-3" />
                    <span>生成 JSON</span>
                  </ActionButton>
                </div>

                <Textarea
                  mono
                  readOnly
                  wrap="off"
                  value={exportedJson}
                  spellCheck={false}
                  placeholder="点击右上角「生成 JSON」输出格式化预设包代码..."
                  className="h-28 p-2 whitespace-pre overflow-x-auto"
                />

                <div className="flex items-center justify-end gap-1.5">
                  <ActionButton
                    size="xs"
                    tone="neutral"
                    disabled={!exportedJson}
                    onClick={() => void handleCopyExportJson()}
                  >
                    {copiedJson ? (
                      <Check className="w-3 h-3 text-zinc-900 dark:text-zinc-100" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedJson ? "已复制" : "复制 JSON"}</span>
                  </ActionButton>
                  <ActionButton
                    size="xs"
                    tone="neutral"
                    disabled={!exportedJson}
                    onClick={handleDownloadExportJson}
                  >
                    <Download className="w-3 h-3" />
                    <span>下载 .json</span>
                  </ActionButton>
                </div>
              </div>

              {/* 导入卡片 */}
              <div className="rounded-xl border border-zinc-200/90 bg-zinc-50/70 dark:border-zinc-800 dark:bg-zinc-900/40 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                    导入 JSON 预设包
                  </span>
                  <FileTriggerButton
                    size="xs"
                    tone="neutral"
                    accept=".json,application/json"
                    onFileSelect={handleLoadJsonFile}
                  >
                    <FileUp className="w-3 h-3 text-zinc-500 dark:text-zinc-400" />
                    <span>选择 .json 文件</span>
                  </FileTriggerButton>
                </div>

                <Textarea
                  mono
                  data-testid="textarea-import-presets"
                  value={importJsonText}
                  onChange={(e) => setImportJsonText(e.target.value)}
                  spellCheck={false}
                  placeholder="在此粘贴导出的 JSON 预设数组或数据包，支持批量导入..."
                  className="h-24 p-2"
                />

                <div className="flex justify-end">
                  <ActionButton
                    data-testid="btn-import-presets-json"
                    size="xs"
                    tone="primary"
                    onClick={() => void handleImportJson()}
                  >
                    <Upload className="w-3 h-3" />
                    <span>导入 JSON 预设包</span>
                  </ActionButton>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end pt-3 border-t border-zinc-200/90 dark:border-zinc-800/80">
          <ActionButton tone="neutral" onClick={() => setOpen(false)}>
            关闭窗口
          </ActionButton>
        </div>
      </div>
    </ModalDialog>
  );
}
