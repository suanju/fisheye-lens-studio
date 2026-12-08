import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

const EMPTY_VALUE_SENTINEL = "__STUDIO_SELECT_EMPTY__";

const Select = SelectPrimitive.Root;
const SelectGroup = SelectPrimitive.Group;
const SelectValue = SelectPrimitive.Value;

const SelectTrigger = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Trigger
    ref={ref}
    className={cn(
      "group flex h-8 w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1 text-xs shadow-sm transition-colors",
      "border-zinc-200/90 bg-white text-zinc-800 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950",
      "data-[state=open]:border-zinc-400 data-[state=open]:bg-zinc-50",
      "dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100",
      "dark:data-[state=open]:border-zinc-600 dark:data-[state=open]:bg-zinc-800/90",
      "focus:outline-none focus-visible:border-zinc-400 focus-visible:ring-1 focus-visible:ring-zinc-400/50 dark:focus-visible:border-zinc-500 dark:focus-visible:ring-zinc-500/40",
      "disabled:cursor-not-allowed disabled:opacity-50",
      "[&>span]:line-clamp-1 [&>span]:text-left",
      className
    )}
    {...props}
  >
    {children}
    <SelectPrimitive.Icon asChild>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-150 group-hover:text-zinc-700 group-data-[state=open]:rotate-180 group-data-[state=open]:text-zinc-900 dark:text-zinc-500 dark:group-hover:text-zinc-300 dark:group-data-[state=open]:text-zinc-200" />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectScrollUpButton = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.ScrollUpButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollUpButton
    ref={ref}
    className={cn(
      "flex cursor-default items-center justify-center py-1 text-zinc-500 dark:text-zinc-400",
      className
    )}
    {...props}
  >
    <ChevronUp className="h-3.5 w-3.5" />
  </SelectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName;

const SelectScrollDownButton = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.ScrollDownButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollDownButton
    ref={ref}
    className={cn(
      "flex cursor-default items-center justify-center py-1 text-zinc-500 dark:text-zinc-400",
      className
    )}
    {...props}
  >
    <ChevronDown className="h-3.5 w-3.5" />
  </SelectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName = SelectPrimitive.ScrollDownButton.displayName;

const SelectContent = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = "popper", ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      ref={ref}
      position={position}
      sideOffset={4}
      className={cn(
        "relative z-[60] max-h-64 min-w-[8rem] overflow-hidden rounded-lg border shadow-2xl backdrop-blur-md",
        "border-zinc-200/90 bg-white/95 text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950/95 dark:text-zinc-100",
        "data-[state=open]:animate-in data-[state=closed]:animate-out",
        "data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
        "data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
        "data-[side=bottom]:slide-in-from-top-1.5 data-[side=left]:slide-in-from-right-1.5 data-[side=right]:slide-in-from-left-1.5 data-[side=top]:slide-in-from-bottom-1.5",
        position === "popper" &&
          "data-[side=bottom]:translate-y-0.5 data-[side=top]:-translate-y-0.5",
        className
      )}
      {...props}
    >
      <SelectScrollUpButton />
      <SelectPrimitive.Viewport
        className={cn(
          "p-1",
          position === "popper" &&
            "w-full min-w-[var(--radix-select-trigger-width)] max-w-[min(92vw,36rem)]"
        )}
      >
        {children}
      </SelectPrimitive.Viewport>
      <SelectScrollDownButton />
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectLabel = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Label
    ref={ref}
    className={cn("px-2 py-1 text-[11px] font-semibold text-zinc-500", className)}
    {...props}
  />
));
SelectLabel.displayName = SelectPrimitive.Label.displayName;

interface SelectItemExtraProps {
  badge?: string;
  badgeTone?: "default" | "muted" | "warn";
}

const SelectItem = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item> & SelectItemExtraProps
>(({ className, children, badge, badgeTone = "muted", ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      "relative flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-md py-1.5 pl-2.5 pr-7 text-xs outline-none transition-colors",
      "text-zinc-700 focus:bg-zinc-100 focus:text-zinc-950 data-[state=checked]:bg-zinc-100 data-[state=checked]:text-zinc-950 data-[state=checked]:font-medium",
      "dark:text-zinc-300 dark:focus:bg-zinc-800/90 dark:focus:text-zinc-50 dark:data-[state=checked]:bg-zinc-800/75 dark:data-[state=checked]:text-zinc-50",
      "data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
      className
    )}
    {...props}
  >
    <span className="absolute right-2 flex h-3.5 w-3.5 items-center justify-center">
      <SelectPrimitive.ItemIndicator>
        <Check className="h-3.5 w-3.5 text-zinc-900 dark:text-zinc-100" />
      </SelectPrimitive.ItemIndicator>
    </span>
    <span className="truncate">
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </span>
    {badge && (
      <span
        className={cn(
          "shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none tracking-tight",
          badgeTone === "default"
            ? "border-zinc-800 bg-zinc-900 text-zinc-50 dark:border-zinc-300 dark:bg-zinc-100 dark:text-zinc-950"
            : badgeTone === "warn"
              ? "border-zinc-400/90 bg-zinc-200/80 text-zinc-900 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200"
              : "border-zinc-200/90 bg-zinc-100/90 text-zinc-600 dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-400"
        )}
      >
        {badge}
      </span>
    )}
  </SelectPrimitive.Item>
));
SelectItem.displayName = SelectPrimitive.Item.displayName;

const SelectSeparator = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Separator
    ref={ref}
    className={cn("-mx-1 my-1 h-px bg-zinc-200 dark:bg-zinc-800/90", className)}
    {...props}
  />
));
SelectSeparator.displayName = SelectPrimitive.Separator.displayName;

function encodeOptionValue(raw: string): string {
  return raw === "" ? EMPTY_VALUE_SENTINEL : raw;
}

function decodeOptionValue(encoded: string): string {
  return encoded === EMPTY_VALUE_SENTINEL ? "" : encoded;
}

export interface StudioSelectOption<T extends string | number> {
  value: T;
  label: string;
  disabled?: boolean;
  badge?: string;
  badgeTone?: "default" | "muted" | "warn";
  title?: string;
}

export interface StudioSelectProps<T extends string | number> {
  label?: string;
  value: T;
  options: Array<StudioSelectOption<T>>;
  onChange: (val: T) => void;
  onOpenChange?: (open: boolean) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
  "data-testid"?: string;
}

/**
 * 基于 Radix UI Select 的统一导播台下拉选择器（兼容深浅色主题）：
 * - 完全替代原生 HTML <select>，支持键盘导航、Portal 防裁剪与毛玻璃弹层；
 * - 内置空字符串安全编码（避免 Radix SelectItem 空值报错）及泛型 string/number 映射。
 */
export function StudioSelect<T extends string | number>({
  label,
  value,
  options,
  onChange,
  onOpenChange,
  placeholder,
  disabled,
  className,
  triggerClassName,
  contentClassName,
  "data-testid": dataTestId,
}: StudioSelectProps<T>) {
  const stringVal = String(value);
  const hasMatchingOption = options.some((opt) => String(opt.value) === stringVal);
  const encodedValue = hasMatchingOption ? encodeOptionValue(stringVal) : undefined;
  const fallbackPlaceholder =
    placeholder ?? (!hasMatchingOption && stringVal ? stringVal : "请选择...");

  return (
    <div className={cn("block space-y-1", className)}>
      {label && (
        <span className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">{label}</span>
      )}
      <Select
        value={encodedValue}
        disabled={disabled}
        onOpenChange={onOpenChange}
        onValueChange={(nextEncoded) => {
          const decoded = decodeOptionValue(nextEncoded);
          const match = options.find((opt) => String(opt.value) === decoded);
          if (match) onChange(match.value);
        }}
      >
        <SelectTrigger data-testid={dataTestId} className={triggerClassName}>
          <SelectValue placeholder={fallbackPlaceholder} />
        </SelectTrigger>
        <SelectContent className={contentClassName}>
          {options.map((opt) => {
            const encoded = encodeOptionValue(String(opt.value));
            return (
              <SelectItem
                key={encoded}
                value={encoded}
                disabled={opt.disabled}
                badge={opt.badge}
                badgeTone={opt.badgeTone}
                title={opt.title}
              >
                {opt.label}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </div>
  );
}

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
};
