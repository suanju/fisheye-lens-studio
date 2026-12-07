import type React from "react";
import { motion, useMotionTemplate, useMotionValue } from "motion/react";
import { cn } from "@/lib/utils";

export interface SpotlightCardProps {
  children: React.ReactNode;
  className?: string;
  glowColor?: string;
}

export function SpotlightCard({
  children,
  className,
  glowColor = "var(--spotlight-glow)",
}: SpotlightCardProps): React.JSX.Element {
  const pointerX = useMotionValue(-300);
  const pointerY = useMotionValue(-300);

  const radialSurface = useMotionTemplate`radial-gradient(240px circle at ${pointerX}px ${pointerY}px, ${glowColor}, transparent 78%)`;
  const radialRim = useMotionTemplate`radial-gradient(160px circle at ${pointerX}px ${pointerY}px, var(--spotlight-rim), transparent 72%)`;

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    pointerX.set(e.clientX - bounds.left);
    pointerY.set(e.clientY - bounds.top);
  };

  return (
    <div
      onPointerMove={handlePointerMove}
      className={cn(
        "group/spotlight isolate relative overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors duration-200 hover:border-zinc-300/90 dark:border-zinc-800/90 dark:bg-zinc-950/75 dark:shadow-none dark:hover:border-zinc-700/90",
        className
      )}
    >
      {/* 随光标移动的极淡中性表面高光（零 React 重渲染） */}
      <motion.div
        aria-hidden="true"
        style={{ background: radialSurface }}
        className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] opacity-0 transition-opacity duration-300 group-hover/spotlight:opacity-100"
      />

      {/* 随光标移动的 1px 边框微光 */}
      <motion.div
        aria-hidden="true"
        style={{
          padding: "1px",
          background: radialRim,
          WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
        }}
        className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 transition-opacity duration-300 group-hover/spotlight:opacity-100"
      />

      {/* 卡片顶部极细中性高光线 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-4 top-0 -z-10 h-px bg-gradient-to-r from-transparent via-zinc-900/[0.06] dark:via-white/[0.06] to-transparent"
      />

      {children}
    </div>
  );
}
