import { useId, useMemo, useState } from "react";
import {
  Copy,
  FileJson2,
  Pencil,
  Plus,
  Save,
  Star,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { ActionButton, SearchInput } from "@/components/ui/studio-primitives";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/useStudioStore";
import {
  areFisheyeParamsEqual,
  DEFAULT_FISHEYE_PARAMS,
  PRESET_CATEGORY_LABELS,
  RIM_STYLE_META_MAP,
  type FisheyeParams,
  type Preset,
  type PresetCategory,
} from "@/types/studio";

type FilterKey = "all" | "fav" | PresetCategory;

const FILTER_PILLS: Array<{ key: FilterKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "fav", label: "★ 收藏" },
  { key: "classic", label: "经典" },
  { key: "portrait", label: "人像" },
  { key: "cinema", label: "胶片" },
  { key: "creative", label: "创意" },
  { key: "overlay", label: "挂件" },
  { key: "custom", label: "自定义" },
];

/**
 * 极简单色分类徽章样式：统一中性灰阶，避免五颜六色分散焦点。
 */
const CATEGORY_BADGE_CLASSES: Record<PresetCategory, string> = {
  classic:
    "border-zinc-200/90 bg-zinc-100 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400",
  portrait:
    "border-zinc-200/90 bg-zinc-100 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400",
  cinema:
    "border-zinc-200/90 bg-zinc-100 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400",
  creative:
    "border-zinc-200/90 bg-zinc-100 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400",
  overlay:
    "border-zinc-200/90 bg-zinc-100 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
  custom:
    "border-zinc-200/90 bg-zinc-100 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
};

/**
 * 迷你光学镜片徽标：以克制单色调直观示意各预设的圆径、畸变弧度与底色形态。
 */
function MiniLensEmblem({ params }: { params: FisheyeParams }) {
  const uid = useId().replace(/:/g, "");
  const r = Math.max(10.5, Math.min(15.5, 13.5 * params.circleR));
  const bow = Math.min(9.5, Math.max(1.2, params.fisheye * 3.8));
  const rimStyle = params.rimStyle || "classic";

  let backdropStyle: React.CSSProperties = {
    background: "linear-gradient(135deg, #27272a 0%, #18181b 55%, #09090b 100%)",
  };
  if (params.transparent) {
    backdropStyle = {
      backgroundImage:
        "conic-gradient(#27272a 25%, #111114 0 50%, #27272a 0 75%, #111114 0)",
      backgroundSize: "8px 8px",
    };
  } else if (params.sidesMode === "white") {
    backdropStyle = {
      background: "linear-gradient(135deg, #f4f4f5 0%, #d4d4d8 100%)",
    };
  } else if (params.sidesMode === "black") {
    backdropStyle = {
      background: "#050507",
    };
  } else if (params.sidesMode === "ambient") {
    backdropStyle = {
      background: "radial-gradient(circle at 26% 24%, #52525b 0%, #18181b 58%, #09090b 100%)",
    };
  } else if (params.sidesMode === "grid") {
    backdropStyle = {
      backgroundColor: "#09090b",
      backgroundImage:
        "linear-gradient(rgba(212,212,216,0.18) 1px, transparent 1px), linear-gradient(90deg, rgba(212,212,216,0.18) 1px, transparent 1px)",
      backgroundSize: "6px 6px",
    };
  } else if (params.sidesMode === "custom") {
    backdropStyle = {
      background: params.customBgColor || "#18181b",
    };
  }

  return (
    <div
      style={backdropStyle}
      className="relative h-10 w-10 shrink-0 rounded-lg border border-zinc-300/85 dark:border-zinc-700/70 overflow-hidden shadow-inner flex items-center justify-center"
    >
      <svg viewBox="0 0 40 40" className="h-full w-full">
        <defs>
          <radialGradient id={`${uid}-ce`} cx="50%" cy="50%" r="50%">
            <stop offset="58%" stopColor="#09090b" stopOpacity={0} />
            <stop offset="70%" stopColor="#d99b52" stopOpacity={0.9} />
            <stop offset="78%" stopColor="#7690b2" stopOpacity={0.95} />
            <stop offset="87%" stopColor="#b5977e" stopOpacity={0.85} />
            <stop offset="96%" stopColor="#24191e" stopOpacity={0.95} />
            <stop offset="100%" stopColor="#120c0f" stopOpacity={1} />
          </radialGradient>
          <radialGradient id={`${uid}-rb`} cx="50%" cy="50%" r="50%">
            <stop offset="62%" stopColor="#09090b" stopOpacity={0} />
            <stop offset="72%" stopColor="#ef4444" stopOpacity={0.95} />
            <stop offset="80%" stopColor="#facc15" stopOpacity={0.95} />
            <stop offset="87%" stopColor="#22c55e" stopOpacity={0.95} />
            <stop offset="93%" stopColor="#06b6d4" stopOpacity={0.95} />
            <stop offset="100%" stopColor="#6366f1" stopOpacity={0.95} />
          </radialGradient>
          <linearGradient id={`${uid}-nn`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#06e5ff" />
            <stop offset="50%" stopColor="#8b5cf6" />
            <stop offset="100%" stopColor="#ff2288" />
          </linearGradient>
          <linearGradient id={`${uid}-fb`} x1="10%" y1="0%" x2="90%" y2="100%">
            <stop offset="0%" stopColor="#fde047" />
            <stop offset="45%" stopColor="#f97316" />
            <stop offset="100%" stopColor="#dc2626" />
          </linearGradient>
        </defs>

        {/* 镜圈创意边缘特效外环示意 */}
        {rimStyle === "cateye" && (
          <circle cx={20} cy={20} r={r + 3.4} fill={`url(#${uid}-ce)`} />
        )}
        {rimStyle === "rainbow" && (
          <circle cx={20} cy={20} r={r + 3.2} fill={`url(#${uid}-rb)`} />
        )}
        {rimStyle === "manhole" && (
          <>
            <circle cx={20} cy={20} r={r + 1.8} fill="none" stroke="#57534e" strokeWidth={3.6} />
            <circle
              cx={20}
              cy={20}
              r={r + 1.8}
              fill="none"
              stroke="#a8a29e"
              strokeWidth={2.0}
              strokeDasharray="2.3 2.3"
            />
            <circle cx={20} cy={20} r={r + 0.6} fill="none" stroke="#9a5228" strokeWidth={0.9} />
          </>
        )}
        {rimStyle === "lensbarrel" && (
          <>
            <circle cx={20} cy={20} r={r + 1.8} fill="none" stroke="#3f3f46" strokeWidth={3.2} />
            <circle
              cx={20}
              cy={20}
              r={r + 2.6}
              fill="none"
              stroke="#a1a1aa"
              strokeWidth={1.0}
              strokeDasharray="1.2 1.4"
            />
            <circle cx={20} cy={20} r={r + 0.8} fill="none" stroke="#dc2626" strokeWidth={1.0} />
          </>
        )}
        {rimStyle === "neon" && (
          <circle cx={20} cy={20} r={r + 1.4} fill="none" stroke={`url(#${uid}-nn)`} strokeWidth={2.4} />
        )}
        {rimStyle === "filmburn" && (
          <circle cx={20} cy={20} r={r + 1.6} fill="none" stroke={`url(#${uid}-fb)`} strokeWidth={2.8} strokeOpacity={0.9} />
        )}
        {rimStyle === "frost" && (
          <circle cx={20} cy={20} r={r + 1.4} fill="none" stroke="#bae6fd" strokeWidth={2.5} strokeDasharray="3.2 1.4" strokeOpacity={0.9} />
        )}
        {rimStyle === "radar" && (
          <>
            <circle cx={20} cy={20} r={r + 1.6} fill="none" stroke="#27272a" strokeWidth={2.8} />
            <circle cx={20} cy={20} r={r + 0.6} fill="none" stroke="#34d399" strokeWidth={1.5} strokeDasharray="1.1 2.2" />
          </>
        )}

        {/* 镜圈边缘微光环 */}
        {params.rimGlow > 0.04 && (
          <circle
            cx={20}
            cy={20}
            r={r + 1.2}
            fill="none"
            stroke="#e4e4e7"
            strokeWidth={2}
            strokeOpacity={Math.min(0.8, 0.25 + params.rimGlow * 0.5)}
          />
        )}

        {/* 光学色散双边错位示意 */}
        {params.chroma > 0.06 && (
          <>
            <circle
              cx={19.4}
              cy={20}
              r={r}
              fill="none"
              stroke="#d4d4d8"
              strokeWidth={0.85}
              strokeOpacity={0.55}
            />
            <circle
              cx={20.6}
              cy={20}
              r={r}
              fill="none"
              stroke="#a1a1aa"
              strokeWidth={0.85}
              strokeOpacity={0.55}
            />
          </>
        )}

        {/* 球面镜筒基底 */}
        <circle
          cx={20}
          cy={20}
          r={r}
          fill="#09090b"
          fillOpacity={0.88}
          stroke="#d4d4d8"
          strokeOpacity={0.55}
          strokeWidth={1.05}
        />

        {/* 径向畸变经纬弧线 */}
        <path
          d={`M 20 ${20 - r + 1.5} Q ${20 - bow} 20 20 ${20 + r - 1.5}`}
          fill="none"
          stroke="#d4d4d8"
          strokeOpacity={0.34}
          strokeWidth={0.8}
        />
        <path
          d={`M 20 ${20 - r + 1.5} Q ${20 + bow} 20 20 ${20 + r - 1.5}`}
          fill="none"
          stroke="#d4d4d8"
          strokeOpacity={0.34}
          strokeWidth={0.8}
        />
        <path
          d={`M ${20 - r + 1.5} 20 Q 20 ${20 - bow} ${20 + r - 1.5} 20`}
          fill="none"
          stroke="#d4d4d8"
          strokeOpacity={0.34}
          strokeWidth={0.8}
        />
        <path
          d={`M ${20 - r + 1.5} 20 Q 20 ${20 + bow} ${20 + r - 1.5} 20`}
          fill="none"
          stroke="#d4d4d8"
          strokeOpacity={0.34}
          strokeWidth={0.8}
        />

        {/* 镜面高光点 */}
        <ellipse
          cx={16.2}
          cy={15.2}
          rx={2.5}
          ry={1.4}
          transform="rotate(-32 16.2 15.2)"
          fill="#ffffff"
          fillOpacity={0.32}
        />
      </svg>
    </div>
  );
}

/**
 * 左侧光学风格预设库停靠栏：支持搜索、分类筛选、收藏及快捷克隆/覆盖保存。
 * 预设列表容器隐藏原生滚动条（支持滚轮顺滑滚动），保持界面极简整洁。
 */
export function PresetDock() {
  const presetDockOpen = useStudioStore((s) => s.presetDockOpen);
  const presets = useStudioStore((s) => s.presets);
  const activePresetId = useStudioStore((s) => s.activePresetId);
  const liveParams = useStudioStore((s) => s.params);

  const applyPreset = useStudioStore((s) => s.applyPreset);
  const toggleFavoriteById = useStudioStore((s) => s.toggleFavoriteById);
  const duplicatePresetById = useStudioStore((s) => s.duplicatePresetById);
  const overwriteActivePreset = useStudioStore((s) => s.overwriteActivePreset);
  const openPresetManager = useStudioStore((s) => s.openPresetManager);

  const [filter, setFilter] = useState<FilterKey>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const activePreset = useMemo(
    () => presets.find((p) => p.id === activePresetId),
    [presets, activePresetId]
  );

  const isDirty = useMemo(() => {
    const baseline = activePreset
      ? { ...DEFAULT_FISHEYE_PARAMS, ...activePreset.params }
      : DEFAULT_FISHEYE_PARAMS;
    return !areFisheyeParamsEqual(liveParams, baseline);
  }, [activePreset, liveParams]);

  const filteredPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return presets.filter((preset) => {
      if (filter === "fav" && !preset.favorite) return false;
      if (filter !== "all" && filter !== "fav" && preset.category !== filter) return false;
      if (!q) return true;
      const haystack = [
        preset.name,
        preset.description,
        PRESET_CATEGORY_LABELS[preset.category] || "",
        ...(preset.tags || []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [filter, presets, searchQuery]);

  const renderPresetCard = (preset: Preset) => {
    const isActive = preset.id === activePresetId;
    const p = { ...DEFAULT_FISHEYE_PARAMS, ...preset.params };

    return (
      <motion.div
        key={preset.id}
        role="button"
        tabIndex={0}
        data-testid={`preset-card-${preset.id}`}
        onClick={() => applyPreset(preset.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            applyPreset(preset.id);
          }
        }}
        whileHover={{ y: -1 }}
        transition={{ type: "spring", stiffness: 420, damping: 30 }}
        className={cn(
          "group relative overflow-hidden rounded-xl border p-2.5 text-left cursor-pointer transition-colors select-none",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400",
          isActive
            ? "border-zinc-400/90 bg-white shadow-sm dark:border-zinc-500/80 dark:bg-zinc-900 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
            : "border-zinc-200/90 bg-white/70 hover:border-zinc-300 hover:bg-white dark:border-zinc-800/90 dark:bg-zinc-950/60 dark:hover:border-zinc-700/90 dark:hover:bg-zinc-900/75"
        )}
      >
        <div className="relative z-10 flex items-start gap-2.5">
          <MiniLensEmblem params={p} />

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <span
                className={cn(
                  "truncate text-xs font-medium tracking-tight",
                  isActive
                    ? "text-zinc-950 dark:text-zinc-50"
                    : "text-zinc-800 group-hover:text-zinc-950 dark:text-zinc-200 dark:group-hover:text-white"
                )}
              >
                {preset.name}
              </span>

              <button
                type="button"
                data-testid={`btn-fav-${preset.id}`}
                aria-label={preset.favorite ? "取消收藏预设" : "收藏预设"}
                title={preset.favorite ? "取消收藏" : "加入收藏"}
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleFavoriteById(preset.id);
                }}
                className={cn(
                  "shrink-0 rounded p-0.5 transition-colors",
                  preset.favorite
                    ? "text-zinc-900 hover:text-black dark:text-zinc-100 dark:hover:text-white"
                    : "text-zinc-300 hover:text-zinc-600 dark:text-zinc-600 dark:hover:text-zinc-300"
                )}
              >
                <Star
                  className={cn(
                    "w-3.5 h-3.5",
                    preset.favorite && "fill-zinc-900 dark:fill-zinc-200"
                  )}
                />
              </button>
            </div>

            <div className="mt-0.5 flex items-center gap-1.5">
              <span
                className={cn(
                  "inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium border leading-none",
                  CATEGORY_BADGE_CLASSES[preset.category] || CATEGORY_BADGE_CLASSES.custom
                )}
              >
                {PRESET_CATEGORY_LABELS[preset.category] || "自定义"}
              </span>
              {!preset.builtIn && (
                <span className="text-[10px] text-zinc-500">用户预设</span>
              )}
              {isActive && isDirty && (
                <span className="text-[10px] font-medium text-zinc-700 dark:text-zinc-300">● 已修改</span>
              )}
            </div>
          </div>
        </div>

        {preset.description && (
          <p className="relative z-10 mt-1.5 text-[11px] leading-snug text-zinc-500 line-clamp-2">
            {preset.description}
          </p>
        )}

        {/* 光学关键参数标签 */}
        <div className="relative z-10 mt-2 flex flex-wrap items-center gap-1 font-mono tabular-nums text-[10px]">
          <span
            className={cn(
              "rounded px-1.5 py-0.5 border",
              isActive
                ? "border-zinc-900 bg-zinc-900 text-zinc-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                : "border-zinc-200/90 bg-zinc-100/90 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-400"
            )}
          >
            K={p.fisheye.toFixed(2)}
          </span>

          <span className="rounded px-1.5 py-0.5 border border-zinc-200/90 bg-zinc-100/90 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-400">
            {p.cropMode === "source" ? "SRC" : p.cropMode}
          </span>

          {p.transparent ? (
            <span className="rounded px-1.5 py-0.5 border border-zinc-300 bg-zinc-200/75 text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 font-medium">
              ALPHA
            </span>
          ) : null}

          {p.rimStyle && p.rimStyle !== "classic" ? (
            <span className="rounded px-1.5 py-0.5 border border-zinc-300 bg-zinc-100 text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800/90 dark:text-zinc-100 font-sans font-medium">
              {RIM_STYLE_META_MAP[p.rimStyle]?.shortLabel || p.rimStyle}
            </span>
          ) : null}

          {p.rimGlow > 0.04 ? (
            <span className="rounded px-1.5 py-0.5 border border-zinc-200/90 bg-zinc-100/90 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-300">
              GLOW
            </span>
          ) : null}

          {p.chroma > 0.04 ? (
            <span className="rounded px-1.5 py-0.5 border border-zinc-200/90 bg-zinc-100/90 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-300">
              CA {p.chroma.toFixed(2)}
            </span>
          ) : (
            <span className="rounded px-1.5 py-0.5 border border-zinc-200/90 bg-zinc-100/90 text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-400">
              {p.zoom.toFixed(2)}×
            </span>
          )}
        </div>

        {/* 选中卡片的快捷操作行 */}
        {isActive && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 mt-2.5 pt-2 border-t border-zinc-200/90 dark:border-zinc-800/90 flex items-center gap-1.5"
          >
            <button
              type="button"
              data-testid="btn-duplicate-active-preset"
              onClick={() => void duplicatePresetById(preset.id)}
              className="flex-1 inline-flex items-center justify-center gap-1 h-7 px-2 rounded-md border border-zinc-200/90 bg-zinc-100 hover:bg-zinc-200/80 text-[11px] font-medium text-zinc-800 dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:hover:bg-zinc-700/80 dark:text-zinc-200 transition-colors"
            >
              <Copy className="w-3 h-3 text-zinc-500 dark:text-zinc-400" />
              <span>克隆副本</span>
            </button>

            {!preset.builtIn && isDirty && (
              <button
                type="button"
                data-testid="btn-overwrite-active-preset"
                onClick={() => void overwriteActivePreset()}
                className="flex-1 inline-flex items-center justify-center gap-1 h-7 px-2 rounded-md border border-zinc-900 bg-zinc-900 hover:bg-zinc-800 text-[11px] font-medium text-zinc-50 dark:border-zinc-300 dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 transition-colors"
              >
                <Save className="w-3 h-3" />
                <span>覆盖保存</span>
              </button>
            )}

            {!preset.builtIn && (
              <button
                type="button"
                title="编辑该预设名称、分类与标签"
                onClick={() => openPresetManager("edit", preset.id)}
                className="inline-flex items-center justify-center h-7 px-2 rounded-md border border-zinc-200/90 bg-zinc-100 hover:bg-zinc-200 text-[11px] text-zinc-700 dark:border-zinc-700/80 dark:bg-zinc-800/70 dark:hover:bg-zinc-700 dark:text-zinc-300 transition-colors"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </motion.div>
    );
  };

  return (
    <AnimatePresence initial={false}>
      {presetDockOpen && (
        <motion.aside
          key="preset-dock"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 272, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={{ type: "spring", stiffness: 360, damping: 32, mass: 0.7 }}
          className="shrink-0 border-r border-zinc-200/90 bg-zinc-50/95 dark:border-zinc-800/90 dark:bg-zinc-900/50 overflow-hidden flex flex-col min-h-0"
        >
          <div className="w-[272px] h-full flex flex-col min-h-0 p-3 gap-2.5">
            {/* 顶部标题与搜索框 */}
            <div className="space-y-2 shrink-0">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold tracking-wide text-zinc-800 dark:text-zinc-200">
                  光学风格预设库
                </span>
                <span className="font-mono tabular-nums text-[11px] text-zinc-600 bg-white border border-zinc-200/90 dark:text-zinc-400 dark:bg-zinc-900 dark:border-zinc-800 px-2 py-0.5 rounded-full leading-none">
                  {filteredPresets.length} / {presets.length}
                </span>
              </div>

              <SearchInput
                data-testid="input-preset-search"
                value={searchQuery}
                onValueChange={setSearchQuery}
                placeholder="搜索预设名称、风格或标签..."
              />

              {/* 分类筛选胶囊 */}
              <div className="flex flex-wrap gap-1">
                {FILTER_PILLS.map((pill) => {
                  const active = filter === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => setFilter(pill.key)}
                      className={cn(
                        "px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors",
                        active
                          ? "border-zinc-900 bg-zinc-900 text-zinc-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"
                          : "border-zinc-200/90 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800/90 dark:bg-zinc-950/60 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
                      )}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 可滚轮滚动的预设卡片列表（隐藏滚动条） */}
            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar space-y-2">
              {filteredPresets.length > 0 ? (
                filteredPresets.map(renderPresetCard)
              ) : (
                <div className="rounded-xl border border-dashed border-zinc-300 bg-white/70 dark:border-zinc-800 dark:bg-zinc-950/40 p-5 text-center space-y-1.5">
                  <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                    未找到匹配的光学预设
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFilter("all");
                      setSearchQuery("");
                    }}
                    className="text-[11px] text-zinc-700 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white underline underline-offset-2"
                  >
                    重置筛选条件
                  </button>
                </div>
              )}
            </div>

            {/* 底部固定操作栏：新建预设 / 导入导出 */}
            <div className="shrink-0 pt-2 border-t border-zinc-200/90 dark:border-zinc-800/90 grid grid-cols-2 gap-1.5">
              <ActionButton
                data-testid="btn-quick-new-preset"
                size="sm"
                tone="primary"
                onClick={() => openPresetManager("edit", null)}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>新建预设</span>
              </ActionButton>

              <ActionButton
                size="sm"
                tone="neutral"
                onClick={() => openPresetManager("io", null)}
              >
                <FileJson2 className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                <span>导入 / 导出</span>
              </ActionButton>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
