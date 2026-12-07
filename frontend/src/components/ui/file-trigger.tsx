import * as React from "react";
import { ActionButton, type ActionButtonProps } from "@/components/ui/studio-primitives";

export interface FileTriggerButtonProps extends Omit<ActionButtonProps, "onClick"> {
  accept?: string;
  onFileSelect: (file: File | undefined) => void;
}

/**
 * 封装系统文件选择器触发逻辑，避免业务面板散落原生 <input type="file"> 标签。
 */
export function FileTriggerButton({
  accept,
  onFileSelect,
  children,
  ...buttonProps
}: FileTriggerButtonProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(e) => {
          onFileSelect(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <ActionButton
        {...buttonProps}
        onClick={() => inputRef.current?.click()}
      >
        {children}
      </ActionButton>
    </>
  );
}
