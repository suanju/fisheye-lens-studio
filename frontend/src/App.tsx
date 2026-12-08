import { useEffect } from "react";
import { HeaderBar } from "@/components/studio/HeaderBar";
import { InspectorPanel } from "@/components/studio/InspectorPanel";
import { ObsSettingsDialog } from "@/components/studio/ObsSettingsDialog";
import { PresetDock } from "@/components/studio/PresetDock";
import { PresetManagerDialog } from "@/components/studio/PresetManagerDialog";
import { PreviewStage } from "@/components/studio/PreviewStage";
import { ShaderExportDialog } from "@/components/studio/ShaderExportDialog";
import { StatusBar } from "@/components/studio/StatusBar";
import { VirtualCamPermissionDialog } from "@/components/studio/VirtualCamPermissionDialog";
import { applyThemeToDocument, subscribeToSystemTheme } from "@/lib/theme";
import { globalFrameStreamer, windowControls } from "@/lib/wailsBridge";
import { useStudioStore } from "@/store/useStudioStore";

export default function App() {
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const syncSystemTheme = useStudioStore((s) => s.syncSystemTheme);
  const toggleTheme = useStudioStore((s) => s.toggleTheme);
  const toggleHud = useStudioStore((s) => s.toggleHud);
  const toggleCompareMode = useStudioStore((s) => s.toggleCompareMode);
  const toggleVirtualCam = useStudioStore((s) => s.toggleVirtualCam);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // 退出默认保存：监听页面卸载 / 隐藏事件（含 Alt+F4、任务栏关闭与系统注销），
  // 立即通过同步 sendBeacon 将最新工作台配置落盘至 SQLite，并关闭回环 SharedWorker 帧通道释放句柄。
  useEffect(() => {
    const flushOnExit = () => {
      useStudioStore.getState().flushPersistSettingsBeacon();
      globalFrameStreamer.close();
    };
    window.addEventListener("beforeunload", flushOnExit);
    window.addEventListener("pagehide", flushOnExit);
    return () => {
      window.removeEventListener("beforeunload", flushOnExit);
      window.removeEventListener("pagehide", flushOnExit);
    };
  }, []);

  // 仅在首次挂载时同步根节点主题类与 Wails 无边框窗口底色；
  // 后续切换统一由 store 的 GPU View Transition 原子调度，避免根组件全树重渲染
  useEffect(() => {
    const initial = useStudioStore.getState().resolvedTheme;
    applyThemeToDocument(initial);
    void windowControls.syncThemeBackground(initial);
  }, []);

  useEffect(() => {
    return subscribeToSystemTheme(() => {
      syncSystemTheme();
    });
  }, [syncSystemTheme]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        const role = target.getAttribute("role");
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          target.isContentEditable ||
          role === "combobox" ||
          role === "listbox" ||
          role === "option" ||
          target.closest("[role='dialog'], [role='listbox'], [data-radix-popper-content-wrapper]")
        ) {
          return;
        }
      }

      if (e.code === "KeyG") {
        e.preventDefault();
        toggleHud();
      } else if (e.code === "KeyC") {
        e.preventDefault();
        toggleCompareMode();
      } else if (e.code === "KeyV") {
        e.preventDefault();
        void toggleVirtualCam();
      } else if (e.code === "KeyT") {
        e.preventDefault();
        toggleTheme();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleCompareMode, toggleHud, toggleTheme, toggleVirtualCam]);

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100 overflow-hidden ring-1 ring-inset ring-zinc-200/90 dark:ring-zinc-800/90">
      <HeaderBar />
      <main className="flex-1 min-h-0 flex overflow-hidden">
        <PresetDock />
        <PreviewStage />
        <InspectorPanel />
      </main>
      <StatusBar />
      <PresetManagerDialog />
      <ObsSettingsDialog />
      <ShaderExportDialog />
      <VirtualCamPermissionDialog />
    </div>
  );
}
