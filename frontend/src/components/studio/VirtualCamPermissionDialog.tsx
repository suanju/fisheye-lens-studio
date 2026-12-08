import {
  AlertTriangle,
  Cast,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { ActionButton, ModalDialog, StatusPill } from "@/components/ui/studio-primitives";
import { useStudioStore } from "@/store/useStudioStore";

/**
 * 虚拟摄像头推流前权限申请与首选通道校验弹窗：
 * 1. 当「Fisheye Lens Camera」尚未获得 Windows HKLM 系统级管理员注册权限时，引导用户一键发起 UAC 提权授权并自动接续推流；
 * 2. 当当前选中的是 OBS / Unity 兼容备用驱动时，优先引导切换回应用专属「Fisheye Lens Camera」以保障零冲突与横竖屏热切换。
 */
export function VirtualCamPermissionDialog() {
  const open = useStudioStore((s) => s.vcamPreflightOpen);
  const preflight = useStudioStore((s) => s.vcamPreflight);
  const authorizing = useStudioStore((s) => s.vcamAuthorizing);
  const authError = useStudioStore((s) => s.vcamAuthError);
  const videoConfig = useStudioStore((s) => s.videoConfig);
  const params = useStudioStore((s) => s.params);

  const closeVcamPreflight = useStudioStore((s) => s.closeVcamPreflight);
  const authorizeAndStartVirtualCam = useStudioStore((s) => s.authorizeAndStartVirtualCam);
  const startVirtualCamDirect = useStudioStore((s) => s.startVirtualCamDirect);

  if (!preflight) {
    return null;
  }

  const needsPermission = preflight.needsPermission;
  const shouldSwitchPrimary = preflight.shouldSwitchPrimary;
  const requestedDriver = preflight.drivers.find((d) => d.backend === preflight.requestedBackend);
  const requestedDisplayName =
    requestedDriver?.displayName ||
    (preflight.requestedBackend === "obs-sharedmem"
      ? "OBS Virtual Camera"
      : preflight.requestedBackend === "unity-capture"
        ? "Unity Video Capture"
        : "Fisheye Lens Camera");

  const effectivePixelFmt = params.transparent ? "RGBA" : "NV12";

  const title = needsPermission
    ? "申请虚拟摄像头系统级推送权限"
    : "确认首要虚拟摄像头推送通道";
  const subtitle = needsPermission
    ? "首次系统级推送需申请 Windows 管理员授权，确保优先向「Fisheye Lens Camera」稳定出画"
    : "检测到当前指向兼容备用后端，建议优先切换至应用专属「Fisheye Lens Camera」";

  const scopeBadge =
    preflight.registrationScope === "system" ? (
      <StatusPill tone="live" className="shrink-0 whitespace-nowrap">
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        <span>HKLM 系统级已授权</span>
      </StatusPill>
    ) : preflight.registrationScope === "user" ? (
      <StatusPill tone="warn" className="shrink-0 whitespace-nowrap">
        <ShieldAlert className="w-3 h-3 shrink-0" />
        <span>仅 HKCU 用户级 · 需提权</span>
      </StatusPill>
    ) : (
      <StatusPill tone="warn" className="shrink-0 whitespace-nowrap">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span>尚未注册 · 需管理员授权</span>
      </StatusPill>
    );

  return (
    <ModalDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !authorizing) {
          closeVcamPreflight();
        }
      }}
      title={title}
      subtitle={subtitle}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-3.5" data-testid="vcam-permission-dialog">
        {/* 首要虚拟摄像头目标卡片 */}
        <div className="rounded-lg border border-zinc-300/90 bg-zinc-50/90 dark:border-zinc-700/90 dark:bg-zinc-900/80 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="h-7 w-7 rounded-md border border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-950 inline-flex items-center justify-center shrink-0">
                <Cast className="w-3.5 h-3.5 text-zinc-900 dark:text-zinc-100" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-zinc-950 dark:text-zinc-50 truncate">
                    {preflight.targetDisplayName}
                  </span>
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-zinc-900 text-zinc-50 dark:bg-zinc-100 dark:text-zinc-950 shrink-0 whitespace-nowrap">
                    首要专属
                  </span>
                </div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums font-mono mt-0.5">
                  {videoConfig.canvasWidth}×{videoConfig.canvasHeight} · {videoConfig.fps} FPS ·{" "}
                  {effectivePixelFmt}
                </div>
              </div>
            </div>
            {scopeBadge}
          </div>

          <p className="text-[11px] text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {preflight.reason}
          </p>
        </div>

        {/* 权限与通道诊断清单 */}
        <div className="rounded-lg border border-zinc-200/90 bg-white dark:border-zinc-800 dark:bg-zinc-950/70 divide-y divide-zinc-200/80 dark:divide-zinc-800/80">
          <div className="px-3.5 py-2.5 flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                1. 首要推送目标保障
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {shouldSwitchPrimary
                  ? `将自动由「${requestedDisplayName}」切换至「Fisheye Lens Camera」，独立共享内存避免与 OBS 冲突。`
                  : "已锁定应用专属「Fisheye Lens Camera」，支持横竖屏零黑屏热切换与原生 NV12/RGBA 直传。"}
              </p>
            </div>
            <StatusPill tone={shouldSwitchPrimary ? "info" : "live"} className="shrink-0 whitespace-nowrap">
              {shouldSwitchPrimary ? "建议切回首选" : "已锁定首选"}
            </StatusPill>
          </div>

          <div className="px-3.5 py-2.5 flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                2. Windows 系统级驱动权限 (UAC / HKLM)
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                {needsPermission
                  ? "写入系统 HKLM DirectShow 注册表后，以管理员身份运行的抖音直播伴侣、OBS、腾讯会议均可直接识别。"
                  : "已完成 HKLM 系统级驱动注册，所有普通与管理员权限直播软件均可稳定识别。"}
              </p>
            </div>
            <StatusPill tone={needsPermission ? "warn" : "live"} className="shrink-0 whitespace-nowrap">
              {needsPermission ? "待 UAC 授权" : "权限已就绪"}
            </StatusPill>
          </div>
        </div>

        {/* 驱动 DLL 路径只读展示 */}
        {preflight.dllPath && (
          <div
            title={preflight.dllPath}
            className="rounded-md border border-zinc-200/80 bg-zinc-50 dark:border-zinc-800/90 dark:bg-zinc-900/60 px-2.5 py-1.5 text-[10.5px] font-mono text-zinc-500 dark:text-zinc-400 truncate"
          >
            驱动路径：{preflight.dllPath}
          </div>
        )}

        {/* 授权取消或失败时的内联提示 */}
        {authError && (
          <div className="rounded-lg border border-red-200/90 bg-red-50/90 dark:border-red-900/70 dark:bg-red-950/50 px-3 py-2 text-[11px] text-red-700 dark:text-red-200 leading-relaxed flex items-start gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{authError}</span>
          </div>
        )}

        {/* 底部操作栏：按钮严格单行不折行 */}
        <div className="flex items-center justify-between gap-2 pt-3 border-t border-zinc-200/90 dark:border-zinc-800/80">
          <div className="flex items-center gap-1.5 min-w-0">
            {needsPermission && preflight.canFallbackUserMode && (
              <ActionButton
                data-testid="btn-vcam-fallback-user-mode"
                size="xs"
                tone="ghost"
                disabled={authorizing}
                onClick={() =>
                  void startVirtualCamDirect("fisheye-vcam", { userModeFallback: true })
                }
                title="跳过管理员提权，暂以当前用户级 (HKCU) 权限开启 Fisheye Lens Camera 推流"
              >
                <span>仅当前用户权限推流</span>
              </ActionButton>
            )}
            {!needsPermission && shouldSwitchPrimary && !preflight.fallbackUnavailable && (
              <ActionButton
                data-testid="btn-vcam-keep-fallback-backend"
                size="xs"
                tone="ghost"
                disabled={authorizing}
                onClick={() => void startVirtualCamDirect(preflight.requestedBackend)}
              >
                <span>仍用 {requestedDisplayName}</span>
              </ActionButton>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ActionButton
              size="sm"
              tone="neutral"
              disabled={authorizing}
              onClick={closeVcamPreflight}
            >
              <span>取消</span>
            </ActionButton>

            {needsPermission ? (
              <ActionButton
                data-testid="btn-vcam-authorize-and-start"
                size="sm"
                tone="primary"
                disabled={authorizing}
                onClick={() => void authorizeAndStartVirtualCam("fisheye-vcam")}
              >
                {authorizing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                    <span>等待 UAC 授权...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>申请管理员权限并推流</span>
                  </>
                )}
              </ActionButton>
            ) : (
              <ActionButton
                data-testid="btn-vcam-confirm-primary-start"
                size="sm"
                tone="primary"
                disabled={authorizing}
                onClick={() =>
                  void startVirtualCamDirect("fisheye-vcam", {
                    statusPrefix: "已切换至首要虚拟摄像头并启动推流",
                  })
                }
              >
                <Cast className="w-3.5 h-3.5 shrink-0" />
                <span>优先推送 Fisheye Lens Camera</span>
              </ActionButton>
            )}
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
