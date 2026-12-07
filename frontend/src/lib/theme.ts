import { flushSync } from "react-dom";
import type { ResolvedTheme, ThemeMode } from "@/types/studio";

export const THEME_STORAGE_KEY = "fisheye_lens_studio_theme_v1";

interface ActiveViewTransition {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition: () => void;
}

let activeViewTransition: ActiveViewTransition | null = null;
let fallbackCleanupRaf1: number | null = null;
let fallbackCleanupRaf2: number | null = null;

function isValidThemeMode(value: unknown): value is ThemeMode {
  return value === "dark" || value === "light" || value === "system";
}

/**
 * 读取持久化主题偏好；首次打开默认使用暗黑导播台主题，同时完整支持浅色与跟随系统。
 */
export function readStoredThemeMode(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemeMode(raw)) {
      return raw;
    }
  } catch {
    // 忽略受限环境下的 localStorage 读取异常
  }
  return "dark";
}

export function saveThemeMode(mode: ThemeMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // 忽略本地存储配额或隐私模式写入异常
  }
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "dark";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function resolveThemeMode(mode: ThemeMode): ResolvedTheme {
  return mode === "system" ? getSystemTheme() : mode;
}

function clearPendingFallbackRafs(): void {
  if (fallbackCleanupRaf1 !== null) {
    window.cancelAnimationFrame(fallbackCleanupRaf1);
    fallbackCleanupRaf1 = null;
  }
  if (fallbackCleanupRaf2 !== null) {
    window.cancelAnimationFrame(fallbackCleanupRaf2);
    fallbackCleanupRaf2 = null;
  }
}

/**
 * 同步将解析后的主题应用至 <html> 根节点（用于启动初始化，不触发过渡动效）。
 */
export function applyThemeToDocument(resolved: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
}

/**
 * 高帧率无顿挫主题切换调度器：
 * - 优先使用 Chromium / WebView2 原生 View Transitions API，在快照期间屏蔽零散 CSS transition
 *   并配合 React flushSync 原子提交全部 DOM / SVG 状态，随后由 GPU 合成线程执行单纹理交叉淡入；
 * - 彻底消除全页面上千节点同时重绘 background/border/box-shadow/svg 带来的卡顿与按钮滞后感；
 * - 若快速连续切换，自动平稳打断前一次过渡；在不支持 View Transitions 或减少动效环境下，
 *   降级为单帧原子切换，同样零拖影、零错位。
 */
export function runThemeTransition(
  resolved: ResolvedTheme,
  commitReactState: () => void,
  options?: {
    animate?: boolean;
    onSettled?: () => void;
  }
): void {
  const animate = options?.animate ?? true;
  const onSettled = options?.onSettled;

  if (typeof document === "undefined") {
    commitReactState();
    onSettled?.();
    return;
  }

  const root = document.documentElement;
  const prefersReduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  clearPendingFallbackRafs();

  // 若用户快速连点主题开关，立即平稳打断上一次未完成的合成动画
  if (activeViewTransition) {
    try {
      activeViewTransition.skipTransition();
    } catch {
      // 忽略已完成的 ViewTransition 打断异常
    }
    activeViewTransition = null;
  }

  const applyAtomicDomAndReact = (useFlushSync: boolean) => {
    root.classList.add("theme-switching-instant");
    applyThemeToDocument(resolved);
    if (useFlushSync) {
      try {
        flushSync(commitReactState);
      } catch {
        commitReactState();
      }
    } else {
      commitReactState();
    }
    // 冲刷当前样式计算，使 instant 无过渡切换完整落盘至当前帧快照
    void window.getComputedStyle(root).color;
  };

  const cleanupInstant = () => {
    root.classList.remove("theme-switching-instant");
  };

  const docWithVT = document as Document & {
    startViewTransition?: (callback: () => void) => ActiveViewTransition;
  };

  if (animate && !prefersReduced && typeof docWithVT.startViewTransition === "function") {
    root.classList.add("theme-vt-fade");
    try {
      const vt = docWithVT.startViewTransition(() => {
        applyAtomicDomAndReact(true);
      });
      activeViewTransition = vt;

      void vt.ready
        .catch(() => {
          // 过渡被打断时忽略 Promise 拒绝
        })
        .finally(() => {
          // 新旧两帧 GPU 纹理捕获完毕后立即恢复常规交互悬停过渡
          cleanupInstant();
        });

      void vt.finished
        .catch(() => {
          // 过渡被打断时忽略 Promise 拒绝
        })
        .finally(() => {
          if (activeViewTransition === vt) {
            activeViewTransition = null;
            root.classList.remove("theme-vt-fade");
          }
          cleanupInstant();
          onSettled?.();
        });
      return;
    } catch {
      root.classList.remove("theme-vt-fade");
      cleanupInstant();
    }
  }

  // 降级路径：在单帧内原子同步完成切换，避免各组件 transition-colors 时长不一产生顿挫
  applyAtomicDomAndReact(false);
  fallbackCleanupRaf1 = window.requestAnimationFrame(() => {
    fallbackCleanupRaf1 = null;
    fallbackCleanupRaf2 = window.requestAnimationFrame(() => {
      fallbackCleanupRaf2 = null;
      cleanupInstant();
      onSettled?.();
    });
  });
}

/**
 * 订阅操作系统深浅色外观变更事件，供「跟随系统」模式实时响应。
 */
export function subscribeToSystemTheme(listener: (systemTheme: ResolvedTheme) => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mql = window.matchMedia("(prefers-color-scheme: dark)");
  const handleChange = (event: MediaQueryListEvent) => {
    listener(event.matches ? "dark" : "light");
  };
  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", handleChange);
    return () => mql.removeEventListener("change", handleChange);
  }
  mql.addListener(handleChange);
  return () => mql.removeListener(handleChange);
}
