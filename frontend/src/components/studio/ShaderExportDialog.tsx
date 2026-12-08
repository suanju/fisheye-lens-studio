import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Download, FileCode2, WrapText } from "lucide-react";
import { ActionButton, ModalDialog } from "@/components/ui/studio-primitives";
import { copyTextToClipboard, downloadTextFile, formatUtf8ByteSize } from "@/lib/fileExport";
import { cn } from "@/lib/utils";
import { useStudioStore } from "@/store/useStudioStore";
import { RIM_STYLE_META_MAP } from "@/types/studio";

const SHADER_FILENAME = "fisheye-circle.shader";

/**
 * 克制单色调 HLSL 行级排版高亮：
 * 保留原始字符逐字一致（零增删空格与换行），仅以灰阶明暗与字重区分注释、宏定义与函数签名。
 */
function renderShaderLine(line: string) {
  if (!line) return null;

  const trimmed = line.trimStart();
  if (trimmed.startsWith("//")) {
    return <span className="text-zinc-400 dark:text-zinc-500">{line}</span>;
  }

  const commentIdx = line.indexOf("//");
  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : "";

  if (trimmed.startsWith("#define")) {
    const match = codePart.match(/^(\s*#define\s+[A-Z0-9_]+)(.*)$/);
    if (match) {
      return (
        <>
          <span className="font-medium text-zinc-950 dark:text-zinc-100">{match[1]}</span>
          <span className="text-zinc-700 dark:text-zinc-300">{match[2]}</span>
          {commentPart && (
            <span className="text-zinc-400 dark:text-zinc-500">{commentPart}</span>
          )}
        </>
      );
    }
  }

  const isSignature =
    trimmed.startsWith("uniform ") ||
    trimmed.startsWith("technique ") ||
    trimmed.startsWith("float4 mainImage") ||
    trimmed.startsWith("float4 applyRimStyle");

  return (
    <>
      <span
        className={
          isSignature
            ? "font-medium text-zinc-950 dark:text-zinc-100"
            : "text-zinc-800 dark:text-zinc-300"
        }
      >
        {codePart}
      </span>
      {commentPart && <span className="text-zinc-400 dark:text-zinc-500">{commentPart}</span>}
    </>
  );
}

export function ShaderExportDialog() {
  const open = useStudioStore((s) => s.shaderModalOpen);
  const setOpen = useStudioStore((s) => s.setShaderModalOpen);
  const shaderText = useStudioStore((s) => s.shaderPreviewText);
  const params = useStudioStore((s) => s.params);
  const presets = useStudioStore((s) => s.presets);
  const activePresetId = useStudioStore((s) => s.activePresetId);
  const setStatusBanner = useStudioStore((s) => s.setStatusBanner);

  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [wrapLines, setWrapLines] = useState(false);
  const [feedback, setFeedback] = useState<string>("");

  const copyTimerRef = useRef<number | null>(null);
  const downloadTimerRef = useRef<number | null>(null);

  const clearTimers = () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    if (downloadTimerRef.current !== null) {
      window.clearTimeout(downloadTimerRef.current);
      downloadTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      clearTimers();
      setCopied(false);
      setDownloaded(false);
      setFeedback("");
    }
    return () => clearTimers();
  }, [open]);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === activePresetId),
    [presets, activePresetId]
  );

  const rimMeta = RIM_STYLE_META_MAP[params.rimStyle || "classic"] || RIM_STYLE_META_MAP.classic;

  const lines = useMemo(() => {
    if (!shaderText) return [];
    const normalized = shaderText.replace(/\r\n/g, "\n");
    const split = normalized.split("\n");
    if (split.length > 1 && split[split.length - 1] === "") {
      split.pop();
    }
    return split;
  }, [shaderText]);

  const byteSizeLabel = useMemo(() => formatUtf8ByteSize(shaderText), [shaderText]);

  const handleCopy = async () => {
    if (!shaderText) return;
    const ok = await copyTextToClipboard(shaderText);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    if (ok) {
      setCopied(true);
      const msg = `已复制全部 ${lines.length} 行 HLSL 代码到剪贴板`;
      setFeedback(msg);
      setStatusBanner(msg);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } else {
      setFeedback("剪贴板写入受限，请直接选中代码区按 Ctrl+C 复制");
    }
  };

  const handleDownload = () => {
    if (!shaderText) return;
    const ok = downloadTextFile(shaderText, SHADER_FILENAME, "text/plain;charset=utf-8");
    if (!ok) return;
    if (downloadTimerRef.current !== null) {
      window.clearTimeout(downloadTimerRef.current);
    }
    setDownloaded(true);
    const msg = `已导出着色器文件 ${SHADER_FILENAME}（${byteSizeLabel}）`;
    setFeedback(msg);
    setStatusBanner(msg);
    downloadTimerRef.current = window.setTimeout(() => {
      setDownloaded(false);
      downloadTimerRef.current = null;
    }, 1800);
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={setOpen}
      title="导出 OBS 着色器滤镜 (.shader)"
      subtitle="与 Exeldro obs-shaderfilter 插件 100% 兼容，也可直接通过本软件虚拟摄像头免插件推流"
      maxWidthClass="max-w-3xl"
    >
      <div className="space-y-3.5">
        {/* 代码预览主容器：顶部元信息工具条 + 等宽代码视口 */}
        <div className="overflow-hidden rounded-xl border border-zinc-200/90 bg-zinc-50/75 dark:border-zinc-800 dark:bg-zinc-950">
          {/* 顶部元信息与代码统计条 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-100/80 px-3 py-2 dark:border-zinc-800/80 dark:bg-zinc-900/75">
            <div className="flex items-center gap-2 min-w-0">
              <FileCode2 className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
              <span className="font-mono text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                {SHADER_FILENAME}
              </span>
              <span className="hidden sm:inline-flex shrink-0 items-center rounded border border-zinc-200/90 bg-white px-1.5 py-0.5 text-[10px] font-medium leading-none text-zinc-700 dark:border-zinc-700/80 dark:bg-zinc-800/90 dark:text-zinc-300">
                {rimMeta.label}
              </span>
              {params.transparent && (
                <span className="hidden sm:inline-flex shrink-0 items-center rounded border border-zinc-300/90 bg-zinc-200/70 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-zinc-800 dark:border-zinc-600/80 dark:bg-zinc-800 dark:text-zinc-200">
                  ALPHA
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="hidden md:inline font-mono text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
                K={params.fisheye.toFixed(2)} · R={params.circleR.toFixed(2)} ·{" "}
                {params.zoom.toFixed(2)}×
              </span>
              <span className="hidden md:block h-3 w-px bg-zinc-300 dark:bg-zinc-700" />
              <span className="font-mono text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
                {lines.length} 行 · {byteSizeLabel}
              </span>
              <button
                type="button"
                onClick={() => setWrapLines((prev) => !prev)}
                title={wrapLines ? "切换为单行横向滚动（保留代码对齐）" : "开启长行自动折行"}
                aria-pressed={wrapLines}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10.5px] font-medium transition-colors select-none whitespace-nowrap",
                  wrapLines
                    ? "border-zinc-400 bg-white text-zinc-900 shadow-sm dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-100"
                    : "border-zinc-200/90 bg-white/80 text-zinc-600 hover:border-zinc-300 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
                )}
              >
                <WrapText className="h-3 w-3 shrink-0" />
                <span>{wrapLines ? "已换行" : "自动换行"}</span>
              </button>
            </div>
          </div>

          {/* 带独立行号栏的只读 HLSL 源码视口 */}
          <div
            data-testid="shader-export-code"
            className="h-[320px] max-h-[46vh] overflow-auto bg-white/90 dark:bg-zinc-950"
          >
            {lines.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                正在生成当前光学参数的 HLSL 着色器代码...
              </div>
            ) : (
              <div className={cn("flex min-h-full", !wrapLines && "min-w-max")}>
                {!wrapLines && (
                  <div
                    aria-hidden="true"
                    className="sticky left-0 z-10 shrink-0 select-none border-r border-zinc-200/80 bg-zinc-50/95 px-3 py-3 text-right font-mono text-[11.5px] leading-5 text-zinc-400 tabular-nums dark:border-zinc-800/80 dark:bg-zinc-900/95 dark:text-zinc-600"
                  >
                    {lines.map((_, idx) => (
                      <div key={idx} className="h-5">
                        {idx + 1}
                      </div>
                    ))}
                  </div>
                )}
                <pre
                  className={cn(
                    "m-0 flex-1 px-3.5 py-3 font-mono text-[11.5px] leading-5 select-text",
                    wrapLines ? "whitespace-pre-wrap break-words" : "whitespace-pre"
                  )}
                >
                  <code>
                    {lines.map((line, idx) => (
                      <Fragment key={idx}>
                        {renderShaderLine(line)}
                        {idx < lines.length - 1 ? "\n" : ""}
                      </Fragment>
                    ))}
                  </code>
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* OBS 滤镜加载步骤提示条（与底部操作按钮完全分离，彻底消除挤压折行） */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200/85 bg-zinc-50/90 px-3 py-2 text-[11px] text-zinc-600 dark:border-zinc-800/85 dark:bg-zinc-900/55 dark:text-zinc-400">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 leading-relaxed">
            <span className="shrink-0 font-semibold text-zinc-800 dark:text-zinc-200">
              OBS 加载路径
            </span>
            <span className="text-zinc-300 dark:text-zinc-700">|</span>
            <span>来源</span>
            <span className="text-zinc-400 dark:text-zinc-600">→</span>
            <span>滤镜</span>
            <span className="text-zinc-400 dark:text-zinc-600">→</span>
            <span>＋「用户自定义着色器」</span>
            <span className="text-zinc-400 dark:text-zinc-600">→</span>
            <span className="font-medium text-zinc-800 dark:text-zinc-200">
              加载导出的 .shader 文件
            </span>
          </div>
          {activePreset && (
            <span
              title={`当前导出基于预设：${activePreset.name}`}
              className="shrink-0 max-w-[190px] truncate rounded border border-zinc-200/90 bg-white px-2 py-0.5 text-[10.5px] text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-400"
            >
              预设：{activePreset.name}
            </span>
          )}
        </div>

        {/* 底部独立操作栏：左侧状态反馈 + 右侧单行不折行动作按钮 */}
        <div className="flex items-center justify-between gap-4 border-t border-zinc-200/90 pt-3.5 dark:border-zinc-800/80">
          <span
            title={feedback || "代码按当前舞台实时光学参数动态生成，可直接导入 OBS 滤镜使用"}
            className="min-w-0 truncate text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums"
          >
            {feedback || "代码已同步当前舞台实时光学参数，支持直接复制或下载文件"}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <ActionButton
              data-testid="btn-copy-shader"
              size="sm"
              tone="neutral"
              disabled={!shaderText}
              onClick={() => void handleCopy()}
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? "已复制代码" : "复制代码"}</span>
            </ActionButton>
            <ActionButton
              data-testid="btn-download-shader"
              size="sm"
              tone="primary"
              disabled={!shaderText}
              onClick={handleDownload}
            >
              {downloaded ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{downloaded ? "已导出文件" : `下载 ${SHADER_FILENAME}`}</span>
            </ActionButton>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
