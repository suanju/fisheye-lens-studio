import { useState } from "react";
import { Check, Copy, Download } from "lucide-react";
import { ActionButton, ModalDialog, Textarea } from "@/components/ui/studio-primitives";
import { useStudioStore } from "@/store/useStudioStore";

export function ShaderExportDialog() {
  const open = useStudioStore((s) => s.shaderModalOpen);
  const setOpen = useStudioStore((s) => s.setShaderModalOpen);
  const shaderText = useStudioStore((s) => s.shaderPreviewText);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(shaderText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    const blob = new Blob([shaderText], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "fisheye-circle.shader";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={setOpen}
      title="导出 OBS 着色器滤镜 (.shader)"
      subtitle="与 Exeldro obs-shaderfilter 插件 100% 兼容，也可直接通过本软件虚拟摄像头免插件推流"
    >
      <Textarea
        mono
        readOnly
        value={shaderText}
        spellCheck={false}
        className="h-72 p-3 text-xs"
      />
      <div className="flex items-center justify-between mt-4">
        <span className="text-xs text-zinc-500">
          OBS 路径：来源 → 滤镜 → ＋「用户自定义着色器」→ 加载着色器文件
        </span>
        <div className="flex items-center gap-2">
          <ActionButton tone="neutral" onClick={() => void handleCopy()}>
            {copied ? (
              <Check className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? "已复制" : "复制代码"}</span>
          </ActionButton>
          <ActionButton tone="primary" onClick={handleDownload}>
            <Download className="w-3.5 h-3.5" />
            <span>下载 fisheye-circle.shader</span>
          </ActionButton>
        </div>
      </div>
    </ModalDialog>
  );
}
