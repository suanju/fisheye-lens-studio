import type React from "react";
import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/utils";

export interface StageDirectorHudProps {
  visible: boolean;
  isLive: boolean;
  isRecording: boolean;
  isPortrait: boolean;
  circleDiameterPx: number;
  fisheyeStrength: number;
  zoom: number;
  compareSplit: number | null;
}

interface DegreeTick {
  angleDeg: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  major: boolean;
  medium: boolean;
}

const DEGREE_TICKS: DegreeTick[] = Array.from({ length: 72 }, (_, idx) => {
  const angleDeg = idx * 5;
  const rad = (angleDeg * Math.PI) / 180;
  const major = angleDeg % 30 === 0;
  const medium = !major && angleDeg % 15 === 0;
  const outerR = 108;
  const innerR = major ? 97 : medium ? 101 : 104;
  return {
    angleDeg,
    x1: 120 + Math.cos(rad) * innerR,
    y1: 120 + Math.sin(rad) * innerR,
    x2: 120 + Math.cos(rad) * outerR,
    y2: 120 + Math.sin(rad) * outerR,
    major,
    medium,
  };
});

const POWER_POINTS: Array<{ left: string; top: string }> = [
  { left: "33.3333%", top: "33.3333%" },
  { left: "66.6667%", top: "33.3333%" },
  { left: "33.3333%", top: "66.6667%" },
  { left: "66.6667%", top: "66.6667%" },
];

export function StageDirectorHud({
  visible,
  isLive,
  isRecording,
  isPortrait,
  circleDiameterPx,
  fisheyeStrength,
  zoom,
  compareSplit,
}: StageDirectorHudProps): React.JSX.Element {
  const bracketAccent = isRecording
    ? "border-red-500/75 dark:border-red-400/65 drop-shadow-[0_1px_2px_rgba(0,0,0,0.35)] dark:drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
    : isLive
      ? "border-zinc-800/80 dark:border-zinc-200/75 drop-shadow-[0_1px_2px_rgba(255,255,255,0.45)] dark:drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
      : "border-zinc-500/65 dark:border-zinc-400/55 drop-shadow-[0_1px_2px_rgba(255,255,255,0.35)] dark:drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]";

  const splitPercent =
    compareSplit !== null ? Math.min(99, Math.max(1, compareSplit * 100)) : null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden select-none"
    >
      <AnimatePresence>
        {visible && (
          <motion.div
            key="stage-director-hud"
            initial={{ opacity: 0, scale: 1.015 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.99 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="pointer-events-none absolute inset-0"
          >
            {/* 三分法构图参考网格（兼顾暗底与纯白画廊底清晰可见） */}
            <div className="absolute inset-0">
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/10 shadow-[0_0_1px_rgba(0,0,0,0.4)]" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/10 shadow-[0_0_1px_rgba(0,0,0,0.4)]" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/10 shadow-[0_0_1px_rgba(0,0,0,0.4)]" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/10 shadow-[0_0_1px_rgba(0,0,0,0.4)]" />

              {POWER_POINTS.map((pt) => (
                <div
                  key={`${pt.left}-${pt.top}`}
                  style={{ left: pt.left, top: pt.top }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)]"
                >
                  <div className="h-2.5 w-px bg-zinc-300/45" />
                  <div className="absolute left-1/2 top-1/2 h-px w-2.5 -translate-x-1/2 -translate-y-1/2 bg-zinc-300/45" />
                </div>
              ))}
            </div>

            {/* 四角取景器安全框折角 */}
            <div
              className={cn(
                "absolute left-3 top-3 h-4 w-4 rounded-tl-sm border-l-2 border-t-2",
                bracketAccent
              )}
            />
            <div
              className={cn(
                "absolute right-3 top-3 h-4 w-4 rounded-tr-sm border-r-2 border-t-2",
                bracketAccent
              )}
            />
            <div
              className={cn(
                "absolute bottom-3 left-3 h-4 w-4 rounded-bl-sm border-b-2 border-l-2",
                bracketAccent
              )}
            />
            <div
              className={cn(
                "absolute bottom-3 right-3 h-4 w-4 rounded-br-sm border-b-2 border-r-2",
                bracketAccent
              )}
            />

            {/* 中心光学角度刻度环与十字准星 */}
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <div
                style={{ filter: "drop-shadow(0 1px 2px rgba(0, 0, 0, 0.55))" }}
                className="relative h-60 w-60 sm:h-72 sm:w-72"
              >
                <motion.svg
                  viewBox="0 0 240 240"
                  animate={{ rotate: 360 }}
                  transition={{
                    duration: 54,
                    ease: "linear",
                    repeat: Number.POSITIVE_INFINITY,
                  }}
                  className="absolute inset-0 h-full w-full"
                >
                  <circle
                    cx={120}
                    cy={120}
                    r={108}
                    fill="none"
                    stroke="rgba(255, 255, 255, 0.16)"
                    strokeWidth={0.8}
                    strokeDasharray="6 6"
                  />
                  {DEGREE_TICKS.map((tick) => (
                    <line
                      key={tick.angleDeg}
                      x1={tick.x1}
                      y1={tick.y1}
                      x2={tick.x2}
                      y2={tick.y2}
                      stroke={
                        tick.major
                          ? "rgba(228, 228, 231, 0.52)"
                          : tick.medium
                            ? "rgba(161, 161, 170, 0.36)"
                            : "rgba(161, 161, 170, 0.2)"
                      }
                      strokeWidth={tick.major ? 1.25 : 0.8}
                    />
                  ))}
                </motion.svg>

                {/* 反向缓转内环光学刻度弧 */}
                <motion.svg
                  viewBox="0 0 240 240"
                  animate={{ rotate: -360 }}
                  transition={{
                    duration: 36,
                    ease: "linear",
                    repeat: Number.POSITIVE_INFINITY,
                  }}
                  className="absolute inset-0 h-full w-full"
                >
                  <circle
                    cx={120}
                    cy={120}
                    r={84}
                    fill="none"
                    stroke="rgba(212, 212, 216, 0.2)"
                    strokeWidth={0.85}
                    strokeDasharray="24 42"
                  />
                </motion.svg>

                {/* 中心静态光学十字准星 */}
                <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
                  <div className="h-4 w-px bg-zinc-200/55" />
                  <div className="absolute left-1/2 top-1/2 h-px w-4 -translate-x-1/2 -translate-y-1/2 bg-zinc-200/55" />
                  <div className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-zinc-200/60" />
                </div>
              </div>
            </div>

            {/* 抖音 9:16 竖屏直播间安全避让区提示（贴合居中 9:16 画面区域） */}
            {isPortrait && (
              <div className="absolute inset-3 flex items-center justify-center">
                <div className="relative aspect-[9/16] h-full max-w-full">
                  {/* 顶部主播头像与在线榜避让区 */}
                  <div className="absolute inset-x-3 top-12 flex h-9 items-center justify-between gap-2 rounded-lg border border-dashed border-zinc-500/60 bg-zinc-950/70 px-2.5 shadow-[0_2px_10px_rgba(0,0,0,0.35)] backdrop-blur-[2px]">
                    <span className="truncate text-[10px] font-medium tracking-wide text-zinc-200">
                      抖音 9:16 主播头像 / 在线榜避让区
                    </span>
                    <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[9px] font-medium text-zinc-300 tabular-nums">
                      TOP SAFE
                    </span>
                  </div>

                  {/* 右侧点赞、分享与互动图标区 */}
                  <div className="absolute bottom-20 right-3 flex h-36 w-10 flex-col items-center justify-center rounded-lg border border-dashed border-zinc-500/60 bg-zinc-950/70 px-1 shadow-[0_2px_10px_rgba(0,0,0,0.35)] backdrop-blur-[2px]">
                    <span className="text-[10px] font-medium leading-tight tracking-tight text-zinc-200 [writing-mode:vertical-rl]">
                      右侧互动图标区
                    </span>
                  </div>

                  {/* 左下角公屏弹幕与小黄车安全区 */}
                  <div className="absolute bottom-11 left-3 flex h-24 w-[66%] flex-col justify-between rounded-lg border border-dashed border-zinc-500/60 bg-zinc-950/70 p-2.5 shadow-[0_2px_10px_rgba(0,0,0,0.35)] backdrop-blur-[2px]">
                    <span className="truncate text-[10px] font-medium tracking-wide text-zinc-200">
                      抖音 9:16 公屏弹幕 / 小黄车安全区
                    </span>
                    <span className="font-mono text-[9px] text-zinc-400 tabular-nums">
                      COMMENT &amp; GIFT OVERLAY ZONE
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* 右上角播控状态灯（ON AIR / REC / DIRECTOR HUD） */}
            <div className="absolute right-5 top-4 flex items-center gap-2">
              {isLive && (
                <div className="flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/90 dark:border-zinc-600/80 dark:bg-zinc-950/90 px-2.5 py-1 shadow-sm backdrop-blur-md">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-100 animate-pulse" />
                  <span className="font-mono text-[11px] font-semibold tracking-wider text-zinc-100">
                    ON AIR
                  </span>
                </div>
              )}

              {isRecording && (
                <div className="flex items-center gap-1.5 rounded-md border border-red-300 bg-red-50/90 dark:border-red-800/75 dark:bg-red-950/85 px-2.5 py-1 shadow-sm backdrop-blur-md">
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500 dark:bg-red-400 animate-pulse" />
                  <span className="font-mono text-[11px] font-semibold tracking-wider text-red-700 dark:text-red-200">
                    REC
                  </span>
                </div>
              )}

              {!isLive && !isRecording && (
                <div className="flex items-center gap-1.5 rounded-md border border-zinc-300/90 bg-white/90 dark:border-zinc-800 dark:bg-zinc-950/90 px-2.5 py-1 shadow-sm dark:shadow-md backdrop-blur-md">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-500 dark:bg-zinc-400" />
                  <span className="font-mono text-[10px] font-medium tracking-wider text-zinc-600 dark:text-zinc-400">
                    DIRECTOR HUD
                  </span>
                </div>
              )}
            </div>

            {/* 右下角光学参数实时读数 */}
            <div className="absolute bottom-4 right-5 flex items-center gap-2 rounded-md border border-zinc-300/90 bg-white/90 dark:border-zinc-800 dark:bg-zinc-950/90 px-2.5 py-1 shadow-sm dark:shadow-lg backdrop-blur-md">
              <span className="h-1.5 w-1.5 rounded-full bg-zinc-500 dark:bg-zinc-400" />
              <span className="font-mono text-[11px] font-medium tracking-tight text-zinc-800 dark:text-zinc-200 tabular-nums">
                {`K=${fisheyeStrength.toFixed(2)} · ZOOM ${zoom.toFixed(2)}× · Ø${circleDiameterPx}px`}
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* A/B 原画与鱼眼分屏擦除中线标识 */}
      <AnimatePresence>
        {splitPercent !== null && (
          <motion.div
            key="ab-compare-divider"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            style={{ left: `${splitPercent}%` }}
            className="pointer-events-none absolute inset-y-0 -translate-x-1/2"
          >
            {/* 顶部与底部分割线定位刻度 */}
            <div className="absolute left-1/2 top-0 h-3 w-0.5 -translate-x-1/2 bg-zinc-800 dark:bg-zinc-200" />
            <div className="absolute bottom-0 left-1/2 h-3 w-0.5 -translate-x-1/2 bg-zinc-800 dark:bg-zinc-200" />

            {/* 悬浮原画/鱼眼百分比胶囊 */}
            <div className="absolute left-1/2 top-12 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-zinc-300/95 bg-white/95 dark:border-zinc-600/80 dark:bg-zinc-950/90 px-2.5 py-1 shadow-lg backdrop-blur-md">
              <span className="text-[10px] font-medium tracking-wider text-zinc-500 dark:text-zinc-400">
                原画
              </span>
              <span className="text-[10px] text-zinc-300 dark:text-zinc-600">|</span>
              <span className="text-[10px] font-medium tracking-wider text-zinc-900 dark:text-zinc-100">
                鱼眼
              </span>
              <span className="ml-0.5 rounded bg-zinc-100 dark:bg-zinc-800 px-1 py-0.5 font-mono text-[9px] text-zinc-700 dark:text-zinc-300 tabular-nums">
                {`${Math.round(splitPercent)}%`}
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
