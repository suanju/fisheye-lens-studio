import { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { AnimatedSegmentedControl, SpotlightCard } from "@/components/fx";
import { RimStyleGlyph } from "@/components/studio/RimStyleGlyph";
import { InspectorFooterBar } from "@/components/studio/inspector/InspectorFooterBar";
import {
  InspectorPresetHeader,
  type InspectorPanelMode,
} from "@/components/studio/inspector/InspectorPresetHeader";
import { InspectorPresetSettingsView } from "@/components/studio/inspector/InspectorPresetSettingsView";
import { InspectorQuickSaveView } from "@/components/studio/inspector/InspectorQuickSaveView";
import { SectionCardHeader } from "@/components/studio/inspector/SectionCardHeader";
import {
  ColorPicker,
  NumberInput,
  ParameterSlider,
  ToggleRow,
} from "@/components/ui/studio-primitives";
import {
  getChangedParamItems,
  getChangedParamKeys,
  getGroupResetState,
  isParamKeyEqual,
  PARAM_GROUPS,
  TAB_LABELS,
  TAB_PARAM_KEYS,
  type InspectorTab,
} from "@/lib/paramMeta";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/useStudioStore";
import {
  areFisheyeParamsEqual,
  DEFAULT_FISHEYE_PARAMS,
  RIM_STYLE_CATALOG,
  RIM_STYLE_META_MAP,
  type CropMode,
  type SidesMode,
} from "@/types/studio";

type RotateOptionKey = "0" | "90" | "180" | "270";

const QUICK_SAVE_FORM_ID = "inspector-quick-save-form";

const SIDES_OPTIONS: Array<{ value: SidesMode; label: string }> = [
  { value: "blur", label: "两侧模糊" },
  { value: "ambient", label: "流光晕染" },
  { value: "grid", label: "赛博暗格" },
  { value: "black", label: "纯黑留白" },
  { value: "white", label: "纯白画廊" },
  { value: "custom", label: "自定义色" },
];

const CROP_OPTIONS: Array<{ value: CropMode; label: string }> = [
  { value: "9:16", label: "9:16 竖屏" },
  { value: "3:4", label: "3:4 人像" },
  { value: "1:1", label: "1:1 正方" },
  { value: "source", label: "原始比例" },
];

const ROTATE_OPTIONS: Array<{ value: RotateOptionKey; label: string }> = [
  { value: "0", label: "0°" },
  { value: "90", label: "90°" },
  { value: "180", label: "180°" },
  { value: "270", label: "270°" },
];

const CARD_VARIANTS = {
  hidden: { opacity: 0, y: 8 },
  visible: (idx: number) => ({
    opacity: 1,
    y: 0,
    transition: {
      delay: idx * 0.04,
      type: "spring" as const,
      stiffness: 380,
      damping: 28,
      mass: 0.65,
    },
  }),
};

export function InspectorPanel() {
  const [activeTab, setActiveTab] = useState<InspectorTab>("optics");
  const [panelMode, setPanelMode] = useState<InspectorPanelMode>("params");

  const params = useStudioStore((s) => s.params);
  const presets = useStudioStore((s) => s.presets);
  const activePresetId = useStudioStore((s) => s.activePresetId);

  const setParam = useStudioStore((s) => s.setParam);
  const setRimStyle = useStudioStore((s) => s.setRimStyle);
  const setCropMode = useStudioStore((s) => s.setCropMode);
  const setRotateDeg = useStudioStore((s) => s.setRotateDeg);
  const applyPreset = useStudioStore((s) => s.applyPreset);
  const resetParams = useStudioStore((s) => s.resetParams);
  const revertToActivePreset = useStudioStore((s) => s.revertToActivePreset);
  const resetParamKeys = useStudioStore((s) => s.resetParamKeys);
  const createPreset = useStudioStore((s) => s.createPreset);
  const updateExistingPreset = useStudioStore((s) => s.updateExistingPreset);
  const overwriteActivePreset = useStudioStore((s) => s.overwriteActivePreset);
  const duplicatePresetById = useStudioStore((s) => s.duplicatePresetById);
  const toggleFavoriteById = useStudioStore((s) => s.toggleFavoriteById);
  const deletePresetById = useStudioStore((s) => s.deletePresetById);
  const openPresetManager = useStudioStore((s) => s.openPresetManager);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === activePresetId),
    [presets, activePresetId]
  );

  const baselineParams = useMemo(
    () => (activePreset ? { ...DEFAULT_FISHEYE_PARAMS, ...activePreset.params } : DEFAULT_FISHEYE_PARAMS),
    [activePreset]
  );

  const changedItems = useMemo(
    () => getChangedParamItems(params, baselineParams),
    [params, baselineParams]
  );

  const isDirty = changedItems.length > 0;
  const isCustomPreset = Boolean(activePreset && !activePreset.builtIn);
  const isFactoryDefault = useMemo(
    () => areFisheyeParamsEqual(params, DEFAULT_FISHEYE_PARAMS),
    [params]
  );

  const customPresetCount = useMemo(
    () => presets.filter((p) => !p.builtIn).length,
    [presets]
  );

  const inspectorTabOptions = useMemo(
    () => [
      {
        value: "optics" as const,
        label: TAB_LABELS.optics,
        dot: getChangedParamKeys(params, baselineParams, TAB_PARAM_KEYS.optics).length > 0,
      },
      {
        value: "texture" as const,
        label: TAB_LABELS.texture,
        dot: getChangedParamKeys(params, baselineParams, TAB_PARAM_KEYS.texture).length > 0,
      },
      {
        value: "backdrop" as const,
        label: TAB_LABELS.backdrop,
        dot: getChangedParamKeys(params, baselineParams, TAB_PARAM_KEYS.backdrop).length > 0,
      },
      {
        value: "transform" as const,
        label: TAB_LABELS.transform,
        dot: getChangedParamKeys(params, baselineParams, TAB_PARAM_KEYS.transform).length > 0,
      },
    ],
    [params, baselineParams]
  );

  const activeTabResetState = useMemo(
    () => getGroupResetState(params, baselineParams, TAB_PARAM_KEYS[activeTab]),
    [params, baselineParams, activeTab]
  );

  const opticsGroupState = useMemo(
    () => getGroupResetState(params, baselineParams, PARAM_GROUPS.optics),
    [params, baselineParams]
  );
  const rimFxGroupState = useMemo(
    () => getGroupResetState(params, baselineParams, PARAM_GROUPS.rimFx),
    [params, baselineParams]
  );
  const barrelGroupState = useMemo(
    () => getGroupResetState(params, baselineParams, PARAM_GROUPS.barrel),
    [params, baselineParams]
  );
  const backdropGroupState = useMemo(
    () => getGroupResetState(params, baselineParams, PARAM_GROUPS.backdrop),
    [params, baselineParams]
  );
  const geometryGroupState = useMemo(
    () => getGroupResetState(params, baselineParams, PARAM_GROUPS.geometry),
    [params, baselineParams]
  );
  const colorGroupState = useMemo(
    () => getGroupResetState(params, baselineParams, PARAM_GROUPS.color),
    [params, baselineParams]
  );

  const activeRimMeta =
    RIM_STYLE_META_MAP[params.rimStyle || "classic"] || RIM_STYLE_META_MAP.classic;
  const sameRimStyleAsBaseline =
    (params.rimStyle || "classic") === (baselineParams.rimStyle || "classic");

  const showBgColorPicker =
    params.sidesMode === "custom" ||
    params.sidesMode === "ambient" ||
    params.sidesMode === "grid";

  const showBlurRadiusSlider =
    params.sidesMode === "blur" || params.sidesMode === "ambient";

  const showBgDarkSlider =
    params.sidesMode === "blur" ||
    params.sidesMode === "ambient" ||
    params.sidesMode === "grid";

  const currentRotateKey = (
    [0, 90, 180, 270].includes(params.rotateDeg) ? String(params.rotateDeg) : "0"
  ) as RotateOptionKey;

  const isSrcAspectModified = !isParamKeyEqual(params, baselineParams, "srcAspect");
  const isBgColorModified = !isParamKeyEqual(params, baselineParams, "customBgColor");

  return (
    <aside className="w-[352px] shrink-0 border-l border-zinc-200/90 bg-zinc-50/95 dark:border-zinc-800/90 dark:bg-zinc-900/55 p-3 flex flex-col min-h-0 gap-2.5">
      {/* 区域 1：顶部当前预设上下文栏（快速切换、状态徽标、收藏、预设设置入口） */}
      <InspectorPresetHeader
        presets={presets}
        activePreset={activePreset}
        activePresetId={activePresetId}
        changedCount={changedItems.length}
        panelMode={panelMode}
        onSelectPreset={(id) => {
          applyPreset(id);
          if (panelMode === "save") {
            setPanelMode("params");
          }
        }}
        onToggleFavorite={(id) => void toggleFavoriteById(id)}
        onToggleSettings={() =>
          setPanelMode((prev) => (prev === "settings" ? "params" : "settings"))
        }
        onOpenDiffInSettings={() => setPanelMode("settings")}
        onOpenPresetManager={() =>
          openPresetManager("edit", activePreset && !activePreset.builtIn ? activePreset.id : null)
        }
      />

      {/* 区域 2：主工作区（在 参数调校 / 快速保存预设 / 预设设置 之间平滑切换） */}
      <div className="flex-1 min-h-0 flex flex-col">
        <AnimatePresence mode="wait" initial={false}>
          {panelMode === "params" && (
            <motion.div
              key="mode-params"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex-1 min-h-0 flex flex-col"
            >
              <AnimatedSegmentedControl
                layoutId="inspector-main-tabs"
                value={activeTab}
                options={inspectorTabOptions}
                onChange={setActiveTab}
                columns={4}
              />

              <div className="flex-1 min-h-0 overflow-y-auto pr-1 mt-2.5">
                <AnimatePresence mode="wait" initial={false}>
                  {activeTab === "optics" && (
                    <motion.div
                      key="optics"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.14, ease: "easeOut" }}
                      className="space-y-2.5"
                    >
                      <motion.div custom={0} initial="hidden" animate="visible" variants={CARD_VARIANTS}>
                        <SpotlightCard className="p-3 space-y-2.5">
                          <SectionCardHeader
                            title="径向鱼眼曲线 (Exponential Curve)"
                            testId="btn-reset-group-optics"
                            diffFromPreset={opticsGroupState.diffFromPreset}
                            canReset={opticsGroupState.canReset}
                            resetTarget={opticsGroupState.resetTarget}
                            onReset={() =>
                              resetParamKeys(
                                PARAM_GROUPS.optics,
                                opticsGroupState.resetTarget,
                                "径向鱼眼曲线"
                              )
                            }
                          />
                          <ParameterSlider
                            label="鱼眼强度 (FISHEYE)"
                            value={params.fisheye}
                            min={0}
                            max={2.6}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.fisheye}
                            baselineValue={baselineParams.fisheye}
                            hint="0 = 不变形，参考实体猫眼默认 1.50（常用 1.2 ~ 2.0）"
                            onChange={(v) => setParam("fisheye", v)}
                          />
                          <ParameterSlider
                            label="圆内放大 (ZOOM)"
                            value={params.zoom}
                            min={0.85}
                            max={1.95}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.zoom}
                            baselineValue={baselineParams.zoom}
                            onChange={(v) => setParam("zoom", v)}
                          />
                          <ParameterSlider
                            label="圆径大小 (CIRCLE_R)"
                            value={params.circleR}
                            min={0.65}
                            max={1.65}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.circleR}
                            baselineValue={baselineParams.circleR}
                            hint="0.98 = 独立小圆镜，1.38 = 满幅实体大猫眼（上下露弧形黑边）"
                            onChange={(v) => setParam("circleR", v)}
                          />
                          <ParameterSlider
                            label="画布圆镜放大倍率"
                            value={params.circleScale}
                            min={0.75}
                            max={1.55}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.circleScale}
                            baselineValue={baselineParams.circleScale}
                            unit="×"
                            hint="等价于 OBS 中将上层竖屏源等比放大至 1400px 高度以增大圆镜占比"
                            onChange={(v) => setParam("circleScale", v)}
                          />
                          <ParameterSlider
                            label="圆周羽化抗锯齿 (FEATHER)"
                            value={params.feather}
                            min={0.002}
                            max={0.06}
                            step={0.002}
                            decimals={3}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.feather}
                            baselineValue={baselineParams.feather}
                            onChange={(v) => setParam("feather", v)}
                          />
                        </SpotlightCard>
                      </motion.div>
                    </motion.div>
                  )}

                  {activeTab === "texture" && (
                    <motion.div
                      key="texture"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.14, ease: "easeOut" }}
                      className="space-y-2.5"
                    >
                      <motion.div custom={0} initial="hidden" animate="visible" variants={CARD_VARIANTS}>
                        <SpotlightCard className="p-3 space-y-3">
                          <SectionCardHeader
                            title="镜圈边缘特效 (Rim FX)"
                            testId="btn-reset-group-rimfx"
                            extraBadge={
                              <span className="shrink-0 rounded-md border border-zinc-300/90 bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium leading-none text-zinc-800 dark:border-zinc-700/80 dark:bg-zinc-800/90 dark:text-zinc-200">
                                {activeRimMeta.label}
                              </span>
                            }
                            diffFromPreset={rimFxGroupState.diffFromPreset}
                            canReset={rimFxGroupState.canReset}
                            resetTarget={rimFxGroupState.resetTarget}
                            onReset={() =>
                              resetParamKeys(
                                PARAM_GROUPS.rimFx,
                                rimFxGroupState.resetTarget,
                                "镜圈边缘特效"
                              )
                            }
                          />

                          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="镜圈边缘特效风格">
                            {RIM_STYLE_CATALOG.map((item) => {
                              const active = (params.rimStyle || "classic") === item.value;
                              return (
                                <button
                                  key={item.value}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  data-testid={`inspector-rim-${item.value}`}
                                  onClick={() => setRimStyle(item.value)}
                                  title={`${item.label}：${item.tagline}`}
                                  className={cn(
                                    "flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors select-none",
                                    item.value === "cateye" && "col-span-2",
                                    active
                                      ? "border-zinc-400 bg-zinc-100 text-zinc-950 shadow-sm dark:border-zinc-400/80 dark:bg-zinc-800/95 dark:text-zinc-50 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                                      : "border-zinc-200/90 bg-zinc-50/80 text-zinc-600 hover:border-zinc-300 hover:bg-zinc-100/90 hover:text-zinc-900 dark:border-zinc-800/90 dark:bg-zinc-950/65 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-900/80 dark:hover:text-zinc-200"
                                  )}
                                >
                                  <RimStyleGlyph style={item.value} size={22} className="shrink-0" />
                                  <div className="min-w-0 flex-1">
                                    <div
                                      className={cn(
                                        "truncate text-[11.5px] font-medium leading-tight",
                                        active
                                          ? "text-zinc-950 dark:text-zinc-50"
                                          : "text-zinc-800 dark:text-zinc-200"
                                      )}
                                    >
                                      {item.label}
                                    </div>
                                    <div className="truncate text-[10px] text-zinc-500 mt-0.5">
                                      {item.tagline}
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>

                          {params.rimStyle !== "classic" && (
                            <div className="pt-2 border-t border-zinc-200/80 dark:border-zinc-800/80 space-y-2">
                              <ParameterSlider
                                label="特效强度 (RIM_INTENSITY)"
                                value={params.rimIntensity}
                                min={0}
                                max={1.5}
                                step={0.01}
                                defaultValue={activeRimMeta.defaultIntensity}
                                baselineValue={
                                  sameRimStyleAsBaseline
                                    ? baselineParams.rimIntensity
                                    : activeRimMeta.defaultIntensity
                                }
                                hint="控制镜圈发光、质感浮雕与立体落影强度"
                                onChange={(v) => setParam("rimIntensity", v)}
                              />
                              <ParameterSlider
                                label="边缘宽度 (RIM_WIDTH)"
                                value={params.rimWidth}
                                min={0.35}
                                max={1.85}
                                step={0.01}
                                unit="×"
                                defaultValue={activeRimMeta.defaultWidth}
                                baselineValue={
                                  sameRimStyleAsBaseline
                                    ? baselineParams.rimWidth
                                    : activeRimMeta.defaultWidth
                                }
                                hint="缩放镜圈彩虹光带、铸铁边框或冰霜蔓延厚度"
                                onChange={(v) => setParam("rimWidth", v)}
                              />
                              <ParameterSlider
                                label="色调 / 相位偏移 (RIM_HUE)"
                                value={params.rimHue}
                                min={-180}
                                max={180}
                                step={1}
                                decimals={0}
                                unit="°"
                                defaultValue={0}
                                baselineValue={sameRimStyleAsBaseline ? baselineParams.rimHue : 0}
                                hint={activeRimMeta.hueHint}
                                onChange={(v) => setParam("rimHue", v)}
                              />
                              <ParameterSlider
                                label="动态流速 (RIM_SPEED)"
                                value={params.rimSpeed}
                                min={0}
                                max={2}
                                step={0.05}
                                defaultValue={activeRimMeta.defaultSpeed}
                                baselineValue={
                                  sameRimStyleAsBaseline
                                    ? baselineParams.rimSpeed
                                    : activeRimMeta.defaultSpeed
                                }
                                hint="0.00 = 静态真实光学质感；增大开启流光或慢速旋转"
                                onChange={(v) => setParam("rimSpeed", v)}
                              />
                            </div>
                          )}
                        </SpotlightCard>
                      </motion.div>

                      <motion.div custom={1} initial="hidden" animate="visible" variants={CARD_VARIANTS}>
                        <SpotlightCard className="p-3 space-y-2.5">
                          <SectionCardHeader
                            title="物理镜筒与光学散射"
                            testId="btn-reset-group-barrel"
                            diffFromPreset={barrelGroupState.diffFromPreset}
                            canReset={barrelGroupState.canReset}
                            resetTarget={barrelGroupState.resetTarget}
                            onReset={() =>
                              resetParamKeys(
                                PARAM_GROUPS.barrel,
                                barrelGroupState.resetTarget,
                                "物理镜筒与光学散射"
                              )
                            }
                          />
                          <ParameterSlider
                            label="中心暗角 (VIGNETTE)"
                            value={params.vignette}
                            min={0}
                            max={1}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.vignette}
                            baselineValue={baselineParams.vignette}
                            onChange={(v) => setParam("vignette", v)}
                          />
                          <ParameterSlider
                            label="镜筒边缘黑圈 (RIM_DARK)"
                            value={params.rimDark}
                            min={0}
                            max={1}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.rimDark}
                            baselineValue={baselineParams.rimDark}
                            onChange={(v) => setParam("rimDark", v)}
                          />
                          <ParameterSlider
                            label="径向边缘模糊 (EDGE_BLUR)"
                            value={params.edgeBlur}
                            min={0}
                            max={1}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.edgeBlur}
                            baselineValue={baselineParams.edgeBlur}
                            hint="模拟真实广角玻璃边缘场曲，并抑制高频闪烁"
                            onChange={(v) => setParam("edgeBlur", v)}
                          />
                          <ParameterSlider
                            label="边缘色散彩边 (CHROMA)"
                            value={params.chroma}
                            min={0}
                            max={1}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.chroma}
                            baselineValue={baselineParams.chroma}
                            hint="0.2 ~ 0.4 可获得轻微复古光学彩边"
                            onChange={(v) => setParam("chroma", v)}
                          />
                          <ParameterSlider
                            label="光学微光环叠加 (RIM_GLOW)"
                            value={params.rimGlow}
                            min={0}
                            max={1}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.rimGlow}
                            baselineValue={baselineParams.rimGlow}
                            hint="可在任意镜圈特效之上额外叠加极细玻璃边缘高光"
                            onChange={(v) => setParam("rimGlow", v)}
                          />
                        </SpotlightCard>
                      </motion.div>

                      <motion.div custom={2} initial="hidden" animate="visible" variants={CARD_VARIANTS}>
                        <SpotlightCard className="p-3">
                          <ToggleRow
                            label="圆外 Alpha 透明通道 (TRANSPARENT)"
                            description="开启后圆外完全透明，配合 UnityCapture 虚拟摄像头可在直播伴侣中悬浮叠加"
                            checked={params.transparent}
                            isModified={!isParamKeyEqual(params, baselineParams, "transparent")}
                            onReset={() => resetParamKeys(["transparent"], "preset", "圆外透明通道")}
                            onCheckedChange={(v) => setParam("transparent", v)}
                          />
                        </SpotlightCard>
                      </motion.div>
                    </motion.div>
                  )}

                  {activeTab === "backdrop" && (
                    <motion.div
                      key="backdrop"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.14, ease: "easeOut" }}
                      className="space-y-2.5"
                    >
                      <motion.div custom={0} initial="hidden" animate="visible" variants={CARD_VARIANTS}>
                        <SpotlightCard className="p-3 space-y-3">
                          <SectionCardHeader
                            title="两侧留白填充模式"
                            testId="btn-reset-group-backdrop"
                            diffFromPreset={backdropGroupState.diffFromPreset}
                            canReset={backdropGroupState.canReset}
                            resetTarget={backdropGroupState.resetTarget}
                            onReset={() =>
                              resetParamKeys(
                                PARAM_GROUPS.backdrop,
                                backdropGroupState.resetTarget,
                                "两侧留白填充"
                              )
                            }
                          />

                          <AnimatedSegmentedControl
                            layoutId="sides-mode-seg"
                            value={params.sidesMode}
                            options={SIDES_OPTIONS}
                            onChange={(mode) => setParam("sidesMode", mode)}
                            columns={3}
                          />

                          {(showBlurRadiusSlider || showBgDarkSlider) && (
                            <div className="pt-1 space-y-2">
                              {showBlurRadiusSlider && (
                                <ParameterSlider
                                  label="高斯模糊半径"
                                  value={params.bgBlur}
                                  min={2}
                                  max={60}
                                  step={1}
                                  decimals={0}
                                  unit=" px"
                                  defaultValue={DEFAULT_FISHEYE_PARAMS.bgBlur}
                                  baselineValue={baselineParams.bgBlur}
                                  onChange={(v) => setParam("bgBlur", v)}
                                />
                              )}
                              {showBgDarkSlider && (
                                <ParameterSlider
                                  label="背景压暗强度"
                                  value={params.bgDark}
                                  min={0}
                                  max={0.9}
                                  step={0.01}
                                  defaultValue={DEFAULT_FISHEYE_PARAMS.bgDark}
                                  baselineValue={baselineParams.bgDark}
                                  onChange={(v) => setParam("bgDark", v)}
                                />
                              )}
                            </div>
                          )}

                          {showBgColorPicker && (
                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/80 dark:border-zinc-800/70">
                              <span className="inline-flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300">
                                {isBgColorModified && (
                                  <span
                                    aria-hidden="true"
                                    className="h-1.5 w-1.5 rounded-full bg-zinc-900 dark:bg-zinc-100 shrink-0"
                                  />
                                )}
                                <span>
                                  {params.sidesMode === "ambient"
                                    ? "流光氛围主色调"
                                    : params.sidesMode === "grid"
                                      ? "赛博暗格线条色彩"
                                      : "背景自定义填充色"}
                                </span>
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {isBgColorModified && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      resetParamKeys(["customBgColor"], "preset", "背景填充色")
                                    }
                                    title={`还原背景色为 ${baselineParams.customBgColor.toUpperCase()}`}
                                    aria-label="还原背景填充色"
                                    className="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200/80 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors"
                                  >
                                    <RotateCcw className="h-2.5 w-2.5" />
                                  </button>
                                )}
                                <ColorPicker
                                  data-testid="picker-custom-bg-color"
                                  aria-label="选择背景填充颜色"
                                  value={params.customBgColor}
                                  onChange={(hex) => setParam("customBgColor", hex)}
                                />
                              </div>
                            </div>
                          )}
                        </SpotlightCard>
                      </motion.div>
                    </motion.div>
                  )}

                  {activeTab === "transform" && (
                    <motion.div
                      key="transform"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.14, ease: "easeOut" }}
                      className="space-y-2.5"
                    >
                      <motion.div custom={0} initial="hidden" animate="visible" variants={CARD_VARIANTS}>
                        <SpotlightCard className="p-3 space-y-3">
                          <SectionCardHeader
                            title="源画面旋转与预裁剪"
                            testId="btn-reset-group-geometry"
                            diffFromPreset={geometryGroupState.diffFromPreset}
                            canReset={geometryGroupState.canReset}
                            resetTarget={geometryGroupState.resetTarget}
                            onReset={() =>
                              resetParamKeys(
                                PARAM_GROUPS.geometry,
                                geometryGroupState.resetTarget,
                                "源画面旋转与预裁剪"
                              )
                            }
                          />

                          <div className="space-y-1.5">
                            <span className="block text-xs text-zinc-700 dark:text-zinc-300">
                              画面旋转角度
                            </span>
                            <AnimatedSegmentedControl
                              layoutId="rotate-deg-seg"
                              value={currentRotateKey}
                              options={ROTATE_OPTIONS}
                              onChange={(val) =>
                                setRotateDeg(Number.parseInt(val, 10) as 0 | 90 | 180 | 270)
                              }
                              columns={4}
                            />
                          </div>

                          <div className="space-y-1.5 pt-0.5">
                            <span className="block text-xs text-zinc-700 dark:text-zinc-300">
                              源画面预裁剪 (16:9 摄像头自动裁竖屏)
                            </span>
                            <AnimatedSegmentedControl
                              layoutId="crop-mode-seg"
                              value={params.cropMode}
                              options={CROP_OPTIONS}
                              onChange={(mode) => setCropMode(mode)}
                              columns={2}
                            />
                          </div>

                          <div className="flex items-center justify-between gap-2 text-xs pt-1">
                            <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                              {isSrcAspectModified && (
                                <span
                                  aria-hidden="true"
                                  className="h-1.5 w-1.5 rounded-full bg-zinc-900 dark:bg-zinc-100 shrink-0"
                                />
                              )}
                              <span>源宽高比 (SRC_ASPECT)</span>
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {isSrcAspectModified && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    resetParamKeys(["srcAspect"], "preset", "源宽高比")
                                  }
                                  title={`还原源宽高比为 ${baselineParams.srcAspect.toFixed(4)}`}
                                  aria-label="还原源宽高比"
                                  className="inline-flex h-5 w-5 items-center justify-center rounded text-zinc-500 hover:bg-zinc-200/80 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-colors"
                                >
                                  <RotateCcw className="h-2.5 w-2.5" />
                                </button>
                              )}
                              <NumberInput
                                data-testid="input-src-aspect"
                                aria-label="源宽高比"
                                min={0.25}
                                max={3.0}
                                step={0.01}
                                decimals={4}
                                value={params.srcAspect}
                                onChange={(v) => setParam("srcAspect", v)}
                                className="h-7 w-28"
                              />
                            </div>
                          </div>

                          <ParameterSlider
                            label="画面水平平移 (Pan X)"
                            value={params.panX}
                            min={-0.35}
                            max={0.35}
                            step={0.005}
                            decimals={3}
                            defaultValue={0}
                            baselineValue={baselineParams.panX}
                            onChange={(v) => setParam("panX", v)}
                          />
                          <ParameterSlider
                            label="画面垂直平移 (Pan Y)"
                            value={params.panY}
                            min={-0.35}
                            max={0.35}
                            step={0.005}
                            decimals={3}
                            defaultValue={0}
                            baselineValue={baselineParams.panY}
                            onChange={(v) => setParam("panY", v)}
                          />

                          <ToggleRow
                            label="水平镜像翻转 (自拍视角)"
                            checked={params.mirrorX}
                            isModified={!isParamKeyEqual(params, baselineParams, "mirrorX")}
                            onReset={() => resetParamKeys(["mirrorX"], "preset", "水平镜像翻转")}
                            onCheckedChange={(v) => setParam("mirrorX", v)}
                          />
                          <ToggleRow
                            label="垂直倒置翻转"
                            checked={params.flipY}
                            isModified={!isParamKeyEqual(params, baselineParams, "flipY")}
                            onReset={() => resetParamKeys(["flipY"], "preset", "垂直倒置翻转")}
                            onCheckedChange={(v) => setParam("flipY", v)}
                          />
                        </SpotlightCard>
                      </motion.div>

                      <motion.div custom={1} initial="hidden" animate="visible" variants={CARD_VARIANTS}>
                        <SpotlightCard className="p-3 space-y-2">
                          <SectionCardHeader
                            title="OBS 色彩校正滤镜"
                            testId="btn-reset-group-color"
                            diffFromPreset={colorGroupState.diffFromPreset}
                            canReset={colorGroupState.canReset}
                            resetTarget={colorGroupState.resetTarget}
                            onReset={() =>
                              resetParamKeys(
                                PARAM_GROUPS.color,
                                colorGroupState.resetTarget,
                                "OBS 色彩校正滤镜"
                              )
                            }
                          />
                          <ParameterSlider
                            label="色温冷暖 (Temperature)"
                            value={params.temperature}
                            min={-0.5}
                            max={0.5}
                            step={0.01}
                            defaultValue={DEFAULT_FISHEYE_PARAMS.temperature}
                            baselineValue={baselineParams.temperature}
                            hint="负值偏冷蓝，正值偏暖金肤色"
                            onChange={(v) => setParam("temperature", v)}
                          />
                          <ParameterSlider
                            label="亮度 (Brightness)"
                            value={params.brightness}
                            min={-0.35}
                            max={0.35}
                            step={0.01}
                            defaultValue={0}
                            baselineValue={baselineParams.brightness}
                            onChange={(v) => setParam("brightness", v)}
                          />
                          <ParameterSlider
                            label="对比度 (Contrast)"
                            value={params.contrast}
                            min={0.6}
                            max={1.6}
                            step={0.01}
                            defaultValue={1.0}
                            baselineValue={baselineParams.contrast}
                            onChange={(v) => setParam("contrast", v)}
                          />
                          <ParameterSlider
                            label="饱和度 (Saturation)"
                            value={params.saturation}
                            min={0.0}
                            max={1.8}
                            step={0.01}
                            defaultValue={1.0}
                            baselineValue={baselineParams.saturation}
                            onChange={(v) => setParam("saturation", v)}
                          />
                        </SpotlightCard>
                      </motion.div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          )}

          {panelMode === "save" && (
            <motion.div
              key="mode-save"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex-1 min-h-0 flex flex-col"
            >
              <InspectorQuickSaveView
                formId={QUICK_SAVE_FORM_ID}
                activePreset={activePreset}
                customPresetCount={customPresetCount}
                liveParams={params}
                changedItems={changedItems}
                onSave={async (draft) => {
                  const saved = await createPreset({
                    name: draft.name,
                    description: draft.description,
                    category: draft.category,
                    tags: draft.tags,
                    params: { ...params },
                    favorite: draft.favorite,
                  });
                  if (saved) {
                    setPanelMode("params");
                  }
                }}
                onCancel={() => setPanelMode("params")}
              />
            </motion.div>
          )}

          {panelMode === "settings" && (
            <motion.div
              key="mode-settings"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex-1 min-h-0 flex flex-col"
            >
              <InspectorPresetSettingsView
                activePreset={activePreset}
                liveParams={params}
                changedItems={changedItems}
                isFactoryDefault={isFactoryDefault}
                onBack={() => setPanelMode("params")}
                onOpenQuickSave={() => setPanelMode("save")}
                onUpdatePreset={updateExistingPreset}
                onOverwriteActivePreset={overwriteActivePreset}
                onDuplicatePreset={duplicatePresetById}
                onDeletePreset={deletePresetById}
                onRevertSingleParam={(key, label) => resetParamKeys([key], "preset", label)}
                onRevertAllToPreset={revertToActivePreset}
                onResetFactoryDefault={resetParams}
                onOpenPresetManager={(tab) =>
                  openPresetManager(
                    tab,
                    activePreset && !activePreset.builtIn ? activePreset.id : null
                  )
                }
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 区域 3：底部固定重置与预设保存操作坞 */}
      <InspectorFooterBar
        panelMode={panelMode}
        saveFormId={QUICK_SAVE_FORM_ID}
        activeTabLabel={TAB_LABELS[activeTab]}
        tabDiffFromPreset={activeTabResetState.diffFromPreset}
        tabCanReset={activeTabResetState.canReset}
        tabResetTarget={activeTabResetState.resetTarget}
        isDirty={isDirty}
        isCustomPreset={isCustomPreset}
        isFactoryDefault={isFactoryDefault}
        onResetCurrentTab={() =>
          resetParamKeys(
            TAB_PARAM_KEYS[activeTab],
            activeTabResetState.resetTarget,
            `${TAB_LABELS[activeTab]}页签`
          )
        }
        onRevertToActivePreset={revertToActivePreset}
        onResetFactoryDefault={resetParams}
        onOverwriteActivePreset={() => void overwriteActivePreset()}
        onOpenQuickSave={() => setPanelMode("save")}
        onBackToParams={() => setPanelMode("params")}
      />
    </aside>
  );
}
