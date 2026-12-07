import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  mono?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, mono = false, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        className={cn(
          "flex w-full rounded-lg border p-2.5 text-xs shadow-sm transition-colors resize-none",
          "border-zinc-200/90 bg-zinc-50/90 text-zinc-900 placeholder:text-zinc-400 hover:border-zinc-300",
          "dark:border-zinc-800 dark:bg-zinc-950/90 dark:text-zinc-200 dark:placeholder:text-zinc-600 dark:shadow-none dark:hover:border-zinc-700/90",
          "focus-visible:outline-none focus-visible:border-zinc-400 focus-visible:ring-1 focus-visible:ring-zinc-400/40 dark:focus-visible:border-zinc-500 dark:focus-visible:ring-zinc-500/40",
          "disabled:cursor-not-allowed disabled:opacity-50",
          mono && "font-mono text-[11px] leading-relaxed",
          className
        )}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";
