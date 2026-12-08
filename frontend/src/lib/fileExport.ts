/**
 * 通用文本剪贴板复制助手：
 * 优先调用 Clipboard API，若在受限 WebView2 焦点状态或非安全上下文失败，
 * 自动降级为离屏只读 textarea + execCommand("copy")，确保桌面与浏览器预览均稳定可用。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 降级至 execCommand 兜底
    }
  }

  if (typeof document === "undefined") return false;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.cssText =
    "position:fixed;left:-9999px;top:-9999px;opacity:0;pointer-events:none;";
  document.body.appendChild(textarea);

  let ok = false;
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

/**
 * 触发纯文本/代码文件下载，并在触发后延迟释放 Blob URL，避免对象 URL 内存泄漏。
 */
export function downloadTextFile(
  content: string,
  filename: string,
  mimeType = "text/plain;charset=utf-8"
): boolean {
  if (!content || typeof document === "undefined") return false;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  try {
    a.click();
    return true;
  } finally {
    document.body.removeChild(a);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // 忽略释放异常
      }
    }, 1000);
  }
}

/**
 * 格式化 UTF-8 字节体积为人类可读文本（B / KB）。
 */
export function formatUtf8ByteSize(text: string): string {
  if (!text) return "0 B";
  const bytes =
    typeof TextEncoder !== "undefined"
      ? new TextEncoder().encode(text).byteLength
      : text.length;
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}
