import { useEffect, useState } from "react";
import {
  Code2,
  Copy,
  FolderKanban,
  Minus,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Settings2,
  Smartphone,
  Square,
  Sun,
  X,
} from "lucide-react";
import { BrandLogo } from "@/components/studio/BrandLogo";
import { ActionButton, StatusPill } from "@/components/ui/studio-primitives";
import { windowControls } from "@/lib/wailsBridge";
import { useStudioStore } from "@/store/useStudioStore";
import { areFisheyeParamsEqual, DEFAULT_FISHEYE_PARAMS } from "@/types/studio";

export const SNAPSHOT_TRIGGER_EVENT = "fisheye:take-snapshot";

/**
 * 无边框桌面窗口自定义标题栏与顶部导播控制区：
 * - 整条标题栏空白处支持拖拽移动窗口及双击最大化/还原；
 * - 全部交互按钮与右侧系统控制键自动排除拖拽热区。
 */
export function HeaderBar() {
  const params = useStudioStore((s) => s.params);
  const presets = useStudioStore((s) => s.presets);
  const activePresetId = useStudioStore((s) => s.activePresetId);
  const videoConfig = useStudioStore((s) => s.videoConfig);
  const presetDockOpen = useStudioStore((s) => s.presetDockOpen);
  const telemetry = useStudioStore((s) => s.telemetry);
  const themeMode = useStudioStore((s) => s.themeMode);
  const resolvedTheme = useStudioStore((s) => s.resolvedTheme);

  const togglePresetDock = useStudioStore((s) => s.togglePresetDock);
  const openPresetManager = useStudioStore((s) => s.openPresetManager);
  const resetParams = useStudioStore((s) => s.resetParams);
  const setVideoConfig = useStudioStore((s) => s.setVideoConfig);
  const setSettingsOpen = useStudioStore((s) => s.setSettingsOpen);
  const openShaderExporter = useStudioStore((s) => s.openShaderExporter);
  const toggleTheme = useStudioStore((s) => s.toggleTheme);
  const flushPersistSettings = useStudioStore((s) => s.flushPersistSettings);

  const [isMaximised, setIsMaximised] = useState(false);

  const isPortraitCanvas = videoConfig.canvasHeight > videoConfig.canvasWidth;

  const activePreset = presets.find((p) => p.id === activePresetId);
  const baselineParams = activePreset
    ? { ...DEFAULT_FISHEYE_PARAMS, ...activePreset.params }
    : DEFAULT_FISHEYE_PARAMS;
  const isDirty = !areFisheyeParamsEqual(params, baselineParams);

  // 监听窗口尺寸变化，同步最大化/向下还原图标状态
  useEffect(() => {
    let mounted = true;
    const syncMaximised = () => {
      void windowControls.isMaximised().then((max) => {
        if (mounted) setIsMaximised(max);
      });
    };
    syncMaximised();
    window.addEventListener("resize", syncMaximised);
    return () => {
      mounted = false;
      window.removeEventListener("resize", syncMaximised);
    };
  }, []);

  const handleToggleMaximise = async () => {
    const next = await windowControls.toggleMaximise();
    setIsMaximised(next);
  };

  const handleHeaderDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, input, select, [role='button']")) {
      return;
    }
    void handleToggleMaximise();
  };

  const toggleCanvasOrientation = () => {
    if (isPortraitCanvas) {
      void setVideoConfig({ canvasWidth: 1920, canvasHeight: 1080 });
    } else {
      void setVideoConfig({ canvasWidth: 1080, canvasHeight: 1920 });
    }
  };

  const isDarkTheme = resolvedTheme === "dark";
  const themeTooltip = `当前：${isDarkTheme ? "暗色" : "亮色"}主题${
    themeMode === "system" ? "（跟随系统）" : ""
  } · 点击切换为${isDarkTheme ? "亮色" : "暗色"}主题 (快捷键 T)`;

  return (
    <header
      onDoubleClick={handleHeaderDoubleClick}
      className="window-drag-region h-12 shrink-0 border-b border-zinc-200/90 bg-white dark:border-zinc-800/90 dark:bg-zinc-950 pl-3.5 pr-1.5 flex items-center justify-between gap-3"
    >
      {/* 左侧区域：定制 SVG 品牌标识与当前输出画布规格（可拖拽移动窗口） */}
      <div className="flex items-center gap-2.5 min-w-0">
        <BrandLogo
          size={28}
          isLive={telemetry.virtualCamActive}
          isRecording={telemetry.recordingActive}
        />
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-[13px] font-semibold text-zinc-900 dark:text-zinc-100 tracking-tight whitespace-nowrap">
            Fisheye Lens Studio
          </h1>
          <StatusPill tone="idle" className="hidden xl:inline-flex shrink-0 font-mono text-[10.5px]">
            {videoConfig.canvasWidth}×{videoConfig.canvasHeight} · {videoConfig.fps}FPS ·{" "}
            {videoConfig.pixelFormat.toUpperCase()}
          </StatusPill>
        </div>
      </div>

      {/* 中间区域：侧栏开关、画布横竖屏切换、当前预设状态与预设管理入口 */}
      <div className="window-no-drag flex items-center gap-1.5 shrink-0">
        <ActionButton
          data-testid="btn-toggle-preset-dock"
          size="xs"
          tone={presetDockOpen ? "glow" : "neutral"}
          onClick={togglePresetDock}
          title={presetDockOpen ? "收起左侧光学预设库侧栏" : "展开左侧光学预设库侧栏"}
        >
          {presetDockOpen ? (
            <PanelLeftClose className="w-3.5 h-3.5 text-zinc-800 dark:text-zinc-200" />
          ) : (
            <PanelLeftOpen className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
          )}
          <span>预设栏</span>
        </ActionButton>

        <ActionButton
          data-testid="btn-toggle-orientation"
          size="xs"
          tone={isPortraitCanvas ? "glow" : "neutral"}
          onClick={toggleCanvasOrientation}
          title="一键切换横屏 (1920×1080) 与抖音竖屏 (1080×1920) 输出画布"
        >
          {isPortraitCanvas ? (
            <>
              <Smartphone className="w-3.5 h-3.5 text-zinc-800 dark:text-zinc-200" />
              <span className="tabular-nums">9:16 竖屏</span>
            </>
          ) : (
            <>
              <Monitor className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
              <span className="tabular-nums">16:9 横屏</span>
            </>
          )}
        </ActionButton>

        {/* 当前激活预设与修改状态指示条 */}
        <div
          title={
            activePreset
              ? `当前预设：${activePreset.name}${isDirty ? "（实时参数已修改，可保存或重置）" : ""}`
              : "当前光学参数状态"
          }
          className="hidden min-[1360px]:inline-flex items-center gap-2 h-7 px-2.5 rounded-md border border-zinc-200/90 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900/75 text-xs max-w-[180px] 2xl:max-w-[220px]"
        >
          <span className="text-zinc-400 dark:text-zinc-500 shrink-0">预设</span>
          <span className="font-medium text-zinc-800 dark:text-zinc-200 truncate">
            {activePreset?.name || "抖音外置大猫眼鱼眼"}
          </span>
          {isDirty && (
            <span className="inline-flex items-center gap-1 shrink-0 text-[10px] font-medium text-zinc-700 bg-zinc-200/80 border border-zinc-300 dark:text-zinc-200 dark:bg-zinc-800 dark:border-zinc-600/80 px-1.5 py-0.5 rounded-full leading-none">
              <span className="h-1 w-1 rounded-full bg-zinc-700 dark:bg-zinc-200" />
              <span>已修改</span>
            </span>
          )}
        </div>

        <ActionButton
          data-testid="btn-open-preset-manager"
          size="xs"
          tone={isDirty ? "glow" : "neutral"}
          onClick={() =>
            openPresetManager(
              "edit",
              activePreset && !activePreset.builtIn ? activePreset.id : null
            )
          }
          title="打开预设管理中心：新建、重命名、分类标签与 JSON 导入导出"
        >
          <FolderKanban className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
          <span>预设库管理</span>
          {isDirty && (
            <span className="min-[1360px]:hidden h-1.5 w-1.5 rounded-full bg-zinc-700 dark:bg-zinc-200" />
          )}
        </ActionButton>
      </div>

      {/* 右侧区域：参数重置、导出着色器、主题切换、音视频设置及无边框窗口系统控制键 */}
      <div className="window-no-drag flex items-center gap-1.5 shrink-0">
        <ActionButton size="xs" tone="ghost" onClick={resetParams} title="恢复默认实体猫眼鱼眼参数">
          <RotateCcw className="w-3.5 h-3.5" />
          <span>重置</span>
        </ActionButton>

        <ActionButton
          data-testid="btn-export-shader"
          size="xs"
          tone="neutral"
          onClick={() => void openShaderExporter()}
          title="查看、复制或下载兼容 OBS obs-shaderfilter 插件的 .shader 滤镜代码"
        >
          <Code2 className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
          <span>导出 .shader</span>
        </ActionButton>

        <ActionButton
          data-testid="btn-toggle-theme"
          size="xs"
          tone="neutral"
          onClick={toggleTheme}
          title={themeTooltip}
          aria-label={themeTooltip}
          className="px-2"
        >
          <span className="h-3.5 w-3.5 inline-flex items-center justify-center">
            {isDarkTheme ? (
              <Sun className="w-3.5 h-3.5 text-zinc-300" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-zinc-700" />
            )}
          </span>
          <span className="hidden xl:inline">{isDarkTheme ? "亮色" : "暗色"}</span>
        </ActionButton>

        <ActionButton
          data-testid="btn-open-settings"
          size="xs"
          tone="primary"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings2 className="w-3.5 h-3.5" />
          <span>音视频设置</span>
        </ActionButton>

        {/* 无边框窗口系统控制区：最小化 / 最大化还原 / 关闭 */}
        <div className="h-4 w-px bg-zinc-200 dark:bg-zinc-800 ml-1 mr-0.5" />
        <div className="flex items-center">
          <button
            type="button"
            data-testid="btn-window-minimize"
            onClick={() => void windowControls.minimise()}
            title="最小化"
            aria-label="最小化窗口"
            className="h-8 w-8 inline-flex items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/90 dark:hover:text-zinc-100 transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="btn-window-maximize"
            onClick={() => void handleToggleMaximise()}
            title={isMaximised ? "向下还原" : "最大化"}
            aria-label={isMaximised ? "向下还原窗口" : "最大化窗口"}
            className="h-8 w-8 inline-flex items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800/90 dark:hover:text-zinc-100 transition-colors"
          >
            {isMaximised ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
          </button>
          <button
            type="button"
            data-testid="btn-window-close"
            onClick={() => {
              void flushPersistSettings().finally(() => {
                void windowControls.close();
              });
            }}
            title="保存设置并关闭"
            aria-label="关闭窗口"
            className="h-8 w-8 inline-flex items-center justify-center rounded-md text-zinc-500 hover:bg-red-500 hover:text-white dark:text-zinc-400 dark:hover:bg-red-900/75 dark:hover:text-red-100 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
