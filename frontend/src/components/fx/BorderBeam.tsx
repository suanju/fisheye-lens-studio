import type React from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/useStudioStore";

export interface BorderBeamProps {
  active?: boolean;
  tone?: "mono" | "blue" | "emerald" | "rose" | "amber";
  durationSec?: number;
  className?: string;
}

interface BeamSpectrum {
  conic: string;
  auraShadow: string;
}

/**
 * 克制单色调边框微光配置：整体保持低饱和银灰微光，仅在录制状态保留柔和暗红提示。
 */
const BEAM_SPECTRUMS: Record<NonNullable<BorderBeamProps["tone"]>, BeamSpectrum> = {
  mono: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(212,212,216,0.22) 90deg, rgba(244,244,245,0.68) 108deg, transparent 118deg, transparent 246deg, rgba(161,161,170,0.16) 270deg, rgba(212,212,216,0.42) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 12px -4px rgba(244, 244, 245, 0.14)",
  },
  blue: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(212,212,216,0.22) 90deg, rgba(244,244,245,0.68) 108deg, transparent 118deg, transparent 246deg, rgba(161,161,170,0.16) 270deg, rgba(212,212,216,0.42) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 12px -4px rgba(244, 244, 245, 0.14)",
  },
  emerald: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(212,212,216,0.24) 90deg, rgba(244,244,245,0.72) 108deg, transparent 118deg, transparent 246deg, rgba(161,161,170,0.18) 270deg, rgba(228,228,231,0.46) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 12px -4px rgba(244, 244, 245, 0.16)",
  },
  rose: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(220,38,38,0.22) 90deg, rgba(248,113,113,0.68) 108deg, transparent 118deg, transparent 246deg, rgba(185,28,28,0.16) 270deg, rgba(248,113,113,0.42) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 14px -4px rgba(220, 38, 38, 0.2)",
  },
  amber: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(212,212,216,0.22) 90deg, rgba(244,244,245,0.65) 108deg, transparent 118deg, transparent 246deg, rgba(161,161,170,0.16) 270deg, rgba(212,212,216,0.4) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 12px -4px rgba(244, 244, 245, 0.14)",
  },
};

const LIGHT_BEAM_SPECTRUMS: Record<NonNullable<BorderBeamProps["tone"]>, BeamSpectrum> = {
  mono: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(63,63,70,0.22) 90deg, rgba(24,24,27,0.68) 108deg, transparent 118deg, transparent 246deg, rgba(113,113,122,0.16) 270deg, rgba(63,63,70,0.42) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 12px -4px rgba(24, 24, 27, 0.14)",
  },
  blue: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(63,63,70,0.22) 90deg, rgba(24,24,27,0.68) 108deg, transparent 118deg, transparent 246deg, rgba(113,113,122,0.16) 270deg, rgba(63,63,70,0.42) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 12px -4px rgba(24, 24, 27, 0.14)",
  },
  emerald: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(63,63,70,0.24) 90deg, rgba(24,24,27,0.72) 108deg, transparent 118deg, transparent 246deg, rgba(113,113,122,0.18) 270deg, rgba(63,63,70,0.46) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 12px -4px rgba(24, 24, 27, 0.16)",
  },
  rose: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(220,38,38,0.24) 90deg, rgba(220,38,38,0.72) 108deg, transparent 118deg, transparent 246deg, rgba(185,28,28,0.18) 270deg, rgba(220,38,38,0.46) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 14px -4px rgba(220, 38, 38, 0.22)",
  },
  amber: {
    conic:
      "conic-gradient(from 0deg, transparent 0deg, transparent 66deg, rgba(63,63,70,0.22) 90deg, rgba(24,24,27,0.65) 108deg, transparent 118deg, transparent 246deg, rgba(113,113,122,0.16) 270deg, rgba(63,63,70,0.4) 288deg, transparent 298deg, transparent 360deg)",
    auraShadow: "0 0 12px -4px rgba(24, 24, 27, 0.14)",
  },
};

export function BorderBeam({
  active = true,
  tone = "mono",
  durationSec = 5.2,
  className,
}: BorderBeamProps): React.JSX.Element | null {
  const resolvedTheme = useStudioStore((s) => s.resolvedTheme);

  if (!active) {
    return null;
  }

  const spectrum = (resolvedTheme === "dark" ? BEAM_SPECTRUMS : LIGHT_BEAM_SPECTRUMS)[tone];
  const cycleSec = Math.max(0.8, durationSec);

  return (
    <div
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 rounded-[inherit]", className)}
    >
      {/* 柔和克制的边框呼吸微光 */}
      <motion.div
        initial={{ opacity: 0.35 }}
        animate={{ opacity: [0.3, 0.65, 0.3] }}
        transition={{
          duration: cycleSec * 0.8,
          ease: "easeInOut",
          repeat: Number.POSITIVE_INFINITY,
        }}
        style={{ boxShadow: spectrum.auraShadow }}
        className="pointer-events-none absolute inset-0 rounded-[inherit]"
      />

      {/* 1px 轮廓流光掩膜环 */}
      <div
        style={{
          padding: "1px",
          WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
        }}
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      >
        <motion.div
          style={{
            x: "-50%",
            y: "-50%",
            background: spectrum.conic,
          }}
          animate={{ rotate: 360 }}
          transition={{
            duration: cycleSec,
            ease: "linear",
            repeat: Number.POSITIVE_INFINITY,
          }}
          className="absolute left-1/2 top-1/2 aspect-square w-[240%]"
        />
      </div>
    </div>
  );
}
