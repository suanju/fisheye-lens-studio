import { useEffect, useState } from "react";
import type React from "react";
import { CheckCircle2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { BrandLogo } from "@/components/studio/BrandLogo";

export interface ShutterFlashProps {
  triggerKey: number;
  savedLabel?: string;
}

export function ShutterFlash({
  triggerKey,
  savedLabel = "已捕获原画级 PNG 快照",
}: ShutterFlashProps): React.JSX.Element {
  const [activeToastKey, setActiveToastKey] = useState<number>(0);

  useEffect(() => {
    if (triggerKey <= 0) {
      return;
    }
    setActiveToastKey(triggerKey);
    const timerId = window.setTimeout(() => {
      setActiveToastKey((prev) => (prev === triggerKey ? 0 : prev));
    }, 2400);
    return () => window.clearTimeout(timerId);
  }, [triggerKey]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-40 overflow-hidden select-none"
    >
      {/* 纯白快门瞬间闪光动效 */}
      {triggerKey > 0 && (
        <motion.div
          key={`shutter-flash-${triggerKey}`}
          initial={{ opacity: 0.8 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          style={{
            background:
              "radial-gradient(circle at 50% 50%, rgba(255,255,255,0.95) 0%, rgba(244,244,245,0.75) 55%, rgba(255,255,255,0.5) 100%)",
          }}
          className="pointer-events-none absolute inset-0"
        />
      )}

      {/* 抓拍完成悬浮提示胶囊 */}
      <AnimatePresence>
        {activeToastKey > 0 && (
          <motion.div
            key={`shutter-toast-${activeToastKey}`}
            style={{ x: "-50%" }}
            initial={{ opacity: 0, y: -16, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.95 }}
            transition={{ type: "spring", stiffness: 440, damping: 28 }}
            className="pointer-events-none absolute left-1/2 top-4 flex items-center gap-2 whitespace-nowrap rounded-full border border-zinc-200/95 bg-white/95 px-3.5 py-1.5 text-xs font-medium text-zinc-900 shadow-lg backdrop-blur-md dark:border-zinc-700 dark:bg-zinc-950/95 dark:text-zinc-100"
          >
            <BrandLogo size={16} showHousing={false} className="animate-spin [animation-duration:4s]" />
            <span className="tabular-nums">{savedLabel}</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-zinc-700 dark:text-zinc-200" />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
