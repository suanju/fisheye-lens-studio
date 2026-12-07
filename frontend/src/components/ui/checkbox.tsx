import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface CheckboxProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/**
 * 克制单色调复选框组件（兼容深浅色主题），替代原生 <input type="checkbox">。
 */
export const Checkbox = React.forwardRef<HTMLButtonElement, CheckboxProps>(
  ({ checked, onCheckedChange, className, disabled, ...props }, ref) => {
    return (
      <button
        ref={ref}
        type="button"
        role="checkbox"
        aria-checked={checked}
        data-state={checked ? "checked" : "unchecked"}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "peer inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors select-none",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-zinc-400",
          "disabled:cursor-not-allowed disabled:opacity-45",
          checked
            ? "border-zinc-900 bg-zinc-900 text-zinc-50 shadow-sm dark:border-zinc-200 dark:bg-zinc-100 dark:text-zinc-950"
            : "border-zinc-300 bg-white text-transparent hover:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:hover:border-zinc-500",
          className
        )}
        {...props}
      >
        <Check
          className={cn(
            "h-3 w-3 stroke-[2.75] transition-transform duration-150",
            checked ? "scale-100 opacity-100" : "scale-75 opacity-0"
          )}
        />
      </button>
    );
  }
);
Checkbox.displayName = "Checkbox";
