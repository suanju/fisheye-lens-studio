/**
 * 高精度前后台融合帧节拍器：
 * - 前台可见时以 requestAnimationFrame 锁相驱动，搭配浮点累加器在 60Hz/120Hz/144Hz 显示器上输出精准 24/30/50/60 FPS；
 * - 窗口最小化或被抖音直播伴侣、全屏游戏遮挡导致 rAF 暂停时，由独立 Web Worker 高频心跳无缝接管，
 *   配合后端 Windows timeBeginPeriod(1) 与 WebView2 防降频参数保障后台持续满帧推流；
 * - 在帧间隔内同步触发 onPollReadback，第一时间回收已就绪的 WebGL2 PBO 异步读回槽，压低端到端推流延迟。
 */
export interface FramePacerOptions {
  targetFps: number;
  onRenderFrame: () => void;
  onPollReadback?: () => void;
}

const WORKER_SCRIPT = `
let timer = null;
self.onmessage = function (e) {
  const data = e.data || {};
  if (data.type === "start") {
    if (timer !== null) clearInterval(timer);
    const ms = Math.max(2, Math.min(20, Number(data.intervalMs) || 4));
    timer = setInterval(function () {
      self.postMessage(0);
    }, ms);
  } else if (data.type === "stop") {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }
};
`;

export class StreamingFramePacer {
  private readonly targetFps: number;
  private readonly frameIntervalMs: number;
  private readonly onRenderFrame: () => void;
  private readonly onPollReadback?: () => void;

  private running = false;
  private rafId = 0;
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private fallbackTimerId: number | null = null;

  private nextDueMs = 0;
  private lastRenderedMs = 0;

  constructor(opts: FramePacerOptions) {
    this.targetFps = Math.max(15, Math.min(120, opts.targetFps || 30));
    this.frameIntervalMs = 1000 / this.targetFps;
    this.onRenderFrame = opts.onRenderFrame;
    this.onPollReadback = opts.onPollReadback;
  }

  start() {
    if (this.running) return;
    this.running = true;

    const now = performance.now();
    this.nextDueMs = now;
    this.lastRenderedMs = 0;

    // 启动独立 Worker 心跳（以半帧周期唤醒，确保后台最小化时零漂移满帧驱动并及时回收 PBO）
    const tickIntervalMs = Math.max(3, Math.min(8, Math.floor(this.frameIntervalMs / 2)));
    if (typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof URL !== "undefined") {
      try {
        const blob = new Blob([WORKER_SCRIPT], { type: "application/javascript" });
        this.workerUrl = URL.createObjectURL(blob);
        const w = new Worker(this.workerUrl);
        w.onmessage = () => {
          this.handleTick(performance.now(), false);
        };
        w.postMessage({ type: "start", intervalMs: tickIntervalMs });
        this.worker = w;
      } catch {
        this.worker = null;
      }
    }

    if (!this.worker) {
      this.fallbackTimerId = window.setInterval(() => {
        this.handleTick(performance.now(), false);
      }, tickIntervalMs);
    }

    const rafLoop = () => {
      if (!this.running) return;
      // 统一使用 performance.now() 时钟源，避免 rAF timeline 时间戳与 Worker performance.now() 相位偏移导致帧率抖动
      this.handleTick(performance.now(), true);
      this.rafId = window.requestAnimationFrame(rafLoop);
    };
    this.rafId = window.requestAnimationFrame(rafLoop);
  }

  private handleTick(now: number, fromRaf: boolean) {
    if (!this.running) return;

    // 若 rAF 处于前台活跃状态，给予 rAF 轻微提前窗口（2.2ms），避免 60Hz 显示器下因 0.3ms 抖动跳帧
    const leadToleranceMs = fromRaf ? Math.min(2.5, this.frameIntervalMs * 0.16) : 0.4;

    // 当窗口可见且由 Worker 触发时，仅在距上次渲染超过 1.15 帧（说明 rAF 已暂停或被遮挡）时介入渲染，
    // 平时仅用于回收已完成的 GPU PBO 读回以降低延迟。
    const pageVisible = typeof document === "undefined" || document.visibilityState === "visible";
    if (!fromRaf && pageVisible && this.lastRenderedMs > 0) {
      const sinceLast = now - this.lastRenderedMs;
      if (sinceLast < this.frameIntervalMs * 1.15) {
        this.onPollReadback?.();
        return;
      }
    }

    if (now + leadToleranceMs < this.nextDueMs) {
      this.onPollReadback?.();
      return;
    }

    // 推进单调目标时间戳，若落后超过 2 帧则重新对齐防止爆发补帧
    if (now - this.nextDueMs > this.frameIntervalMs * 2) {
      this.nextDueMs = now + this.frameIntervalMs;
    } else {
      this.nextDueMs += this.frameIntervalMs;
    }
    this.lastRenderedMs = now;
    this.onRenderFrame();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.fallbackTimerId !== null) {
      window.clearInterval(this.fallbackTimerId);
      this.fallbackTimerId = null;
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: "stop" });
        this.worker.terminate();
      } catch {
        // 忽略清理异常
      }
      this.worker = null;
    }
    if (this.workerUrl) {
      try {
        URL.revokeObjectURL(this.workerUrl);
      } catch {
        // 忽略清理异常
      }
      this.workerUrl = null;
    }
  }
}
