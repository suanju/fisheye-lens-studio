import {
  CAS_SHARPEN_FRAG_GLSL300,
  FISHEYE_COMPOSITE_FRAG_GLSL300,
  FULLSCREEN_VERT_GLSL300,
  RGBA_TO_NV12_PACK_FRAG_GLSL300,
  SEPARABLE_BLUR_FRAG_GLSL300,
} from "@/engine/shaders";
import {
  FRAME_FORMAT_NV12,
  FRAME_FORMAT_RGBA,
  globalFrameStreamer,
} from "@/lib/wailsBridge";
import type { FisheyeParams, VideoOutputConfig } from "@/types/studio";

type MediaSourceElement = HTMLCanvasElement | HTMLImageElement | HTMLVideoElement;

const PBO_RING_SIZE = 4;

interface FboTarget {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
}

interface PendingPboRead {
  pbo: WebGLBuffer;
  sync: WebGLSync | null;
  byteLength: number;
  width: number;
  height: number;
  format: number;
  inUse: boolean;
  enqueuedAtMs: number;
}

interface BlurUniforms {
  uCropScale: WebGLUniformLocation | null;
  uCropOffset: WebGLUniformLocation | null;
  uFlip: WebGLUniformLocation | null;
  uRotateMode: WebGLUniformLocation | null;
  uApplySourceTransform: WebGLUniformLocation | null;
  uTexelStep: WebGLUniformLocation | null;
  uTex: WebGLUniformLocation | null;
}

interface CompositeUniforms {
  uCanvasAspect: WebGLUniformLocation | null;
  uSrcAspect: WebGLUniformLocation | null;
  uRawSrcAspect: WebGLUniformLocation | null;
  uCircleR: WebGLUniformLocation | null;
  uCircleScale: WebGLUniformLocation | null;
  uFisheye: WebGLUniformLocation | null;
  uZoom: WebGLUniformLocation | null;
  uFeather: WebGLUniformLocation | null;
  uVignette: WebGLUniformLocation | null;
  uRimDark: WebGLUniformLocation | null;
  uRimGlow: WebGLUniformLocation | null;
  uRimStyle: WebGLUniformLocation | null;
  uRimIntensity: WebGLUniformLocation | null;
  uRimWidth: WebGLUniformLocation | null;
  uRimHue: WebGLUniformLocation | null;
  uRimSpeed: WebGLUniformLocation | null;
  uTime: WebGLUniformLocation | null;
  uEdgeBlur: WebGLUniformLocation | null;
  uChroma: WebGLUniformLocation | null;
  uTransparent: WebGLUniformLocation | null;
  uSidesMode: WebGLUniformLocation | null;
  uCustomBgColor: WebGLUniformLocation | null;
  uBgDark: WebGLUniformLocation | null;
  uCropScale: WebGLUniformLocation | null;
  uCropOffset: WebGLUniformLocation | null;
  uFlip: WebGLUniformLocation | null;
  uRotateMode: WebGLUniformLocation | null;
  uBrightness: WebGLUniformLocation | null;
  uContrast: WebGLUniformLocation | null;
  uSaturation: WebGLUniformLocation | null;
  uTemperature: WebGLUniformLocation | null;
  uCompareSplit: WebGLUniformLocation | null;
  uSrcTex: WebGLUniformLocation | null;
  uBlurTex: WebGLUniformLocation | null;
}

interface CasUniforms {
  uTex: WebGLUniformLocation | null;
  uTexSize: WebGLUniformLocation | null;
  uSharpness: WebGLUniformLocation | null;
  uCompareSplit: WebGLUniformLocation | null;
}

interface Nv12Uniforms {
  uCanvasSize: WebGLUniformLocation | null;
  uCompositeTex: WebGLUniformLocation | null;
  uColorSpace: WebGLUniformLocation | null;
  uColorRange: WebGLUniformLocation | null;
}

function hexToRgbNormalized(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [0.04, 0.04, 0.05];
  const num = Number.parseInt(clean, 16);
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

export class FisheyeStudioRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;

  private quadVao: WebGLVertexArrayObject;
  private blurProg: WebGLProgram;
  private compProg: WebGLProgram;
  private casProg: WebGLProgram;
  private nv12Prog: WebGLProgram;
  private blurLocs: BlurUniforms;
  private compLocs: CompositeUniforms;
  private casLocs: CasUniforms;
  private nv12Locs: Nv12Uniforms;

  private srcTex: WebGLTexture;
  private srcTexW = 0;
  private srcTexH = 0;
  private srcTexMipmapped = false;
  private srcDirty = true;
  private hasUploadedSource = false;
  private sourceEl: MediaSourceElement | null = null;
  private isVideoSource = false;
  private lastLocalVideoTime = -1;
  private videoFrameVersion = 0;
  private uploadedVideoFrameVersion = -1;
  private lastRvfcMs = 0;
  private rvfcHandle: number | null = null;
  private rvfcVideoEl: HTMLVideoElement | null = null;

  private blurFboA: FboTarget | null = null;
  private blurFboB: FboTarget | null = null;
  private compositeFbo: FboTarget | null = null;
  private sharpenFbo: FboTarget | null = null;
  private lastOutputFbo: FboTarget | null = null;
  private nv12Fbo: FboTarget | null = null;

  private pboRing: PendingPboRead[];
  private pendingPboQueue: number[] = [];
  private rgbaStaging: Uint8Array | null = null;
  private snapshotCanvas: HTMLCanvasElement | null = null;
  private startTimeMs = typeof performance !== "undefined" ? performance.now() : Date.now();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    if (!gl) {
      throw new Error("当前运行环境不支持 WebGL2 硬件加速渲染");
    }
    this.gl = gl;

    this.blurProg = this.createProgram(FULLSCREEN_VERT_GLSL300, SEPARABLE_BLUR_FRAG_GLSL300);
    this.compProg = this.createProgram(FULLSCREEN_VERT_GLSL300, FISHEYE_COMPOSITE_FRAG_GLSL300);
    this.casProg = this.createProgram(FULLSCREEN_VERT_GLSL300, CAS_SHARPEN_FRAG_GLSL300);
    this.nv12Prog = this.createProgram(FULLSCREEN_VERT_GLSL300, RGBA_TO_NV12_PACK_FRAG_GLSL300);

    this.blurLocs = {
      uCropScale: gl.getUniformLocation(this.blurProg, "uCropScale"),
      uCropOffset: gl.getUniformLocation(this.blurProg, "uCropOffset"),
      uFlip: gl.getUniformLocation(this.blurProg, "uFlip"),
      uRotateMode: gl.getUniformLocation(this.blurProg, "uRotateMode"),
      uApplySourceTransform: gl.getUniformLocation(this.blurProg, "uApplySourceTransform"),
      uTexelStep: gl.getUniformLocation(this.blurProg, "uTexelStep"),
      uTex: gl.getUniformLocation(this.blurProg, "uTex"),
    };

    this.compLocs = {
      uCanvasAspect: gl.getUniformLocation(this.compProg, "uCanvasAspect"),
      uSrcAspect: gl.getUniformLocation(this.compProg, "uSrcAspect"),
      uRawSrcAspect: gl.getUniformLocation(this.compProg, "uRawSrcAspect"),
      uCircleR: gl.getUniformLocation(this.compProg, "uCircleR"),
      uCircleScale: gl.getUniformLocation(this.compProg, "uCircleScale"),
      uFisheye: gl.getUniformLocation(this.compProg, "uFisheye"),
      uZoom: gl.getUniformLocation(this.compProg, "uZoom"),
      uFeather: gl.getUniformLocation(this.compProg, "uFeather"),
      uVignette: gl.getUniformLocation(this.compProg, "uVignette"),
      uRimDark: gl.getUniformLocation(this.compProg, "uRimDark"),
      uRimGlow: gl.getUniformLocation(this.compProg, "uRimGlow"),
      uRimStyle: gl.getUniformLocation(this.compProg, "uRimStyle"),
      uRimIntensity: gl.getUniformLocation(this.compProg, "uRimIntensity"),
      uRimWidth: gl.getUniformLocation(this.compProg, "uRimWidth"),
      uRimHue: gl.getUniformLocation(this.compProg, "uRimHue"),
      uRimSpeed: gl.getUniformLocation(this.compProg, "uRimSpeed"),
      uTime: gl.getUniformLocation(this.compProg, "uTime"),
      uEdgeBlur: gl.getUniformLocation(this.compProg, "uEdgeBlur"),
      uChroma: gl.getUniformLocation(this.compProg, "uChroma"),
      uTransparent: gl.getUniformLocation(this.compProg, "uTransparent"),
      uSidesMode: gl.getUniformLocation(this.compProg, "uSidesMode"),
      uCustomBgColor: gl.getUniformLocation(this.compProg, "uCustomBgColor"),
      uBgDark: gl.getUniformLocation(this.compProg, "uBgDark"),
      uCropScale: gl.getUniformLocation(this.compProg, "uCropScale"),
      uCropOffset: gl.getUniformLocation(this.compProg, "uCropOffset"),
      uFlip: gl.getUniformLocation(this.compProg, "uFlip"),
      uRotateMode: gl.getUniformLocation(this.compProg, "uRotateMode"),
      uBrightness: gl.getUniformLocation(this.compProg, "uBrightness"),
      uContrast: gl.getUniformLocation(this.compProg, "uContrast"),
      uSaturation: gl.getUniformLocation(this.compProg, "uSaturation"),
      uTemperature: gl.getUniformLocation(this.compProg, "uTemperature"),
      uCompareSplit: gl.getUniformLocation(this.compProg, "uCompareSplit"),
      uSrcTex: gl.getUniformLocation(this.compProg, "uSrcTex"),
      uBlurTex: gl.getUniformLocation(this.compProg, "uBlurTex"),
    };

    this.casLocs = {
      uTex: gl.getUniformLocation(this.casProg, "uTex"),
      uTexSize: gl.getUniformLocation(this.casProg, "uTexSize"),
      uSharpness: gl.getUniformLocation(this.casProg, "uSharpness"),
      uCompareSplit: gl.getUniformLocation(this.casProg, "uCompareSplit"),
    };

    this.nv12Locs = {
      uCanvasSize: gl.getUniformLocation(this.nv12Prog, "uCanvasSize"),
      uCompositeTex: gl.getUniformLocation(this.nv12Prog, "uCompositeTex"),
      uColorSpace: gl.getUniformLocation(this.nv12Prog, "uColorSpace"),
      uColorRange: gl.getUniformLocation(this.nv12Prog, "uColorRange"),
    };

    // 静态纹理单元绑定只需执行一次
    gl.useProgram(this.blurProg);
    gl.uniform1i(this.blurLocs.uTex, 0);
    gl.useProgram(this.compProg);
    gl.uniform1i(this.compLocs.uSrcTex, 0);
    gl.uniform1i(this.compLocs.uBlurTex, 1);
    gl.useProgram(this.casProg);
    gl.uniform1i(this.casLocs.uTex, 0);
    gl.useProgram(this.nv12Prog);
    gl.uniform1i(this.nv12Locs.uCompositeTex, 0);

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.quadVao = vao;

    this.srcTex = this.createLinearTexture();

    // 4 槽异步 PBO 环形队列：充分吸收 Chromium ANGLE D3D11 多进程 GPU 管线延迟，满帧 60FPS 零丢帧
    this.pboRing = Array.from({ length: PBO_RING_SIZE }, () => this.createPboSlot());
  }

  private stopVideoFrameTracker() {
    if (this.rvfcHandle !== null && this.rvfcVideoEl) {
      const cancelFn = (
        this.rvfcVideoEl as HTMLVideoElement & {
          cancelVideoFrameCallback?: (id: number) => void;
        }
      ).cancelVideoFrameCallback;
      if (typeof cancelFn === "function") {
        try {
          cancelFn.call(this.rvfcVideoEl, this.rvfcHandle);
        } catch {
          // 忽略已销毁视频元素回调取消异常
        }
      }
    }
    this.rvfcHandle = null;
    this.rvfcVideoEl = null;
    this.lastRvfcMs = 0;
  }

  private startVideoFrameTracker(vid: HTMLVideoElement) {
    this.stopVideoFrameTracker();
    const requestFn = (
      vid as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: (now: number) => void) => number;
      }
    ).requestVideoFrameCallback;
    if (typeof requestFn !== "function") return;
    this.rvfcVideoEl = vid;
    const onFrame = (now: number) => {
      if (this.rvfcVideoEl !== vid) return;
      this.videoFrameVersion += 1;
      this.lastRvfcMs = now || performance.now();
      this.rvfcHandle = requestFn.call(vid, onFrame);
    };
    this.rvfcHandle = requestFn.call(vid, onFrame);
  }

  setSource(el: MediaSourceElement, isVideo: boolean) {
    this.stopVideoFrameTracker();
    this.sourceEl = el;
    this.isVideoSource = isVideo;
    this.srcDirty = true;
    this.hasUploadedSource = false;
    this.srcTexW = 0;
    this.srcTexH = 0;
    this.srcTexMipmapped = false;
    this.lastLocalVideoTime = -1;
    this.videoFrameVersion = 0;
    this.uploadedVideoFrameVersion = -1;
    if (isVideo && el instanceof HTMLVideoElement) {
      this.startVideoFrameTracker(el);
    }
  }

  /**
   * 在渲染帧间隔内非阻塞回收已完成的 GPU PBO 异步读回槽，压低端到端推流延迟。
   */
  pollPendingReadbacks() {
    if (this.pendingPboQueue.length === 0 || this.gl.isContextLost()) return;
    this.drainReadyPboSlots();
  }

  /**
   * 停止推流/录制时清理尚未完成的 PBO 同步对象。
   */
  resetStreamingReadbacks() {
    const gl = this.gl;
    for (const slot of this.pboRing) {
      if (slot.sync) {
        gl.deleteSync(slot.sync);
        slot.sync = null;
      }
      slot.inUse = false;
      slot.enqueuedAtMs = 0;
    }
    this.pendingPboQueue.length = 0;
    this.rgbaStaging = null;
  }

  private getSourceDimensions(): [number, number] {
    if (!this.sourceEl) return [1080, 1920];
    if (this.sourceEl instanceof HTMLVideoElement) {
      return [this.sourceEl.videoWidth || 0, this.sourceEl.videoHeight || 0];
    }
    return [this.sourceEl.width || 1080, this.sourceEl.height || 1920];
  }

  renderFrame(
    params: FisheyeParams,
    videoCfg: VideoOutputConfig,
    shouldStreamToBackend: boolean,
    compareSplit = 0
  ) {
    const gl = this.gl;
    if (!this.sourceEl || gl.isContextLost()) return;

    // 确保 NV12 输出宽度为 4 的倍数、高度为 2 的倍数
    const outW = Math.max(320, videoCfg.canvasWidth & ~3);
    const outH = Math.max(240, videoCfg.canvasHeight & ~1);

    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
    }

    const [srcRawW, srcRawH] = this.getSourceDimensions();
    // 摄像头热切横竖屏重协商期间 videoWidth 会短暂归 0：复用已上传的 GPU 实时纹理继续渲染新画布尺寸，实现零卡顿热切换
    let rawW = srcRawW;
    let rawH = srcRawH;
    let sourceDimValid = rawW > 0 && rawH > 0;
    if (!sourceDimValid) {
      if (this.hasUploadedSource && this.srcTexW > 0 && this.srcTexH > 0) {
        rawW = this.srcTexW;
        rawH = this.srcTexH;
      } else {
        return;
      }
    }

    // 上传当前源帧到 GPU 纹理（对视频源校验 readyState >= HAVE_CURRENT_DATA，防止首帧黑闪或异常告警）
    const videoEl = this.sourceEl instanceof HTMLVideoElement ? this.sourceEl : null;
    const isVideoReady =
      sourceDimValid && (!videoEl || videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
    if (!isVideoReady && !this.hasUploadedSource) {
      return;
    }

    // 视频帧去重上传：
    // - 本地视频文件检测 currentTime；
    // - 前台可见的实时摄像头（例如 4K@30fps 超采样输入推 60fps 虚拟摄像头）通过 requestVideoFrameCallback
    //   仅在真实硬件新帧到达时执行 texSubImage2D，省去 50% 4K 纹理带宽；后台不可见时自动无条件上传防卡帧。
    const pageVisible = typeof document === "undefined" || document.visibilityState === "visible";
    let shouldUpload = this.srcDirty || this.isVideoSource;
    if (shouldUpload && videoEl && !this.srcDirty && this.hasUploadedSource && this.srcTexW === rawW && this.srcTexH === rawH) {
      if (!videoEl.srcObject) {
        const curTime = videoEl.currentTime;
        if (curTime === this.lastLocalVideoTime) {
          shouldUpload = false;
        } else {
          this.lastLocalVideoTime = curTime;
        }
      } else if (
        pageVisible &&
        this.rvfcVideoEl === videoEl &&
        this.lastRvfcMs > 0 &&
        performance.now() - this.lastRvfcMs < 140
      ) {
        if (this.videoFrameVersion === this.uploadedVideoFrameVersion) {
          shouldUpload = false;
        }
      }
    } else if (videoEl && !videoEl.srcObject) {
      this.lastLocalVideoTime = videoEl.currentTime;
    }

    // 当输入分辨率明显高于输出画布（例如 4K 源下采样至 1080p）时启用三线性 Mipmap 消除锯齿摩尔纹
    const wantMipmap = rawW > outW * 1.45 || rawH > outH * 1.45;

    if (shouldUpload && isVideoReady) {
      // 关键修复：上传源纹理前强制切回 TEXTURE0（避免上一帧留在 TEXTURE1 触发
      // Chromium/ANGLE CopyVideoFrameToGLTexture 的纹理尺寸错乱），并在源切换或分辨率变更时
      // 重建 WebGLTexture，彻底杜绝旧校准网格残留或导入视频仅写入局部子区域的异常。
      gl.activeTexture(gl.TEXTURE0);
      const needRealloc = !this.hasUploadedSource || this.srcTexW !== rawW || this.srcTexH !== rawH;
      if (needRealloc) {
        gl.deleteTexture(this.srcTex);
        this.srcTex = this.createLinearTexture();
        this.srcTexMipmapped = false;
      }
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      try {
        if (!needRealloc) {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.sourceEl);
        } else {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.sourceEl);
          this.srcTexW = rawW;
          this.srcTexH = rawH;
        }
        if (wantMipmap) {
          if (!this.srcTexMipmapped) {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
            this.srcTexMipmapped = true;
          }
          gl.generateMipmap(gl.TEXTURE_2D);
        } else if (this.srcTexMipmapped) {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          this.srcTexMipmapped = false;
        }
        this.srcDirty = false;
        this.hasUploadedSource = true;
        this.uploadedVideoFrameVersion = this.videoFrameVersion;
      } catch {
        return;
      }
    }

    const extParams = params as FisheyeParams & {
      rotateDeg?: number;
      temperature?: number;
      rimGlow?: number;
      rimStyle?: string;
      rimIntensity?: number;
      rimWidth?: number;
      rimHue?: number;
      rimSpeed?: number;
      sidesMode?: string;
    };
    const rotateDeg = Number.isFinite(extParams.rotateDeg) ? Number(extParams.rotateDeg) : 0;
    const rotateMode = ((Math.round(rotateDeg / 90) % 4) + 4) % 4;
    const temperature = Number.isFinite(extParams.temperature) ? Number(extParams.temperature) : 0;
    const rimGlow = Number.isFinite(extParams.rimGlow) ? Number(extParams.rimGlow) : 0;
    const rimStyleStr: string = extParams.rimStyle ?? "cateye";
    const rimStyleCode =
      rimStyleStr === "rainbow"
        ? 1
        : rimStyleStr === "manhole"
          ? 2
          : rimStyleStr === "lensbarrel"
            ? 3
            : rimStyleStr === "neon"
              ? 4
              : rimStyleStr === "filmburn"
                ? 5
                : rimStyleStr === "frost"
                  ? 6
                  : rimStyleStr === "radar"
                    ? 7
                    : rimStyleStr === "cateye"
                      ? 8
                      : 0;
    const rimIntensity = Number.isFinite(extParams.rimIntensity)
      ? Math.max(0, Math.min(1.5, Number(extParams.rimIntensity)))
      : 0.85;
    const rimWidth = Number.isFinite(extParams.rimWidth)
      ? Math.max(0.35, Math.min(1.85, Number(extParams.rimWidth)))
      : 1.0;
    const rimHue = Number.isFinite(extParams.rimHue)
      ? Math.max(-180, Math.min(180, Number(extParams.rimHue)))
      : 0.0;
    const rimSpeed = Number.isFinite(extParams.rimSpeed)
      ? Math.max(0, Math.min(2.0, Number(extParams.rimSpeed)))
      : 0.0;
    const elapsedSec =
      ((typeof performance !== "undefined" ? performance.now() : Date.now()) - this.startTimeMs) *
      0.001;
    const sidesModeStr: string = extParams.sidesMode ?? "blur";

    const isQuarterTurn = rotateMode === 1 || rotateMode === 3;
    const effectiveRawAspect = isQuarterTurn ? rawH / rawW : rawW / rawH;
    const targetAspect = params.srcAspect > 0.05 ? params.srcAspect : 0.5625;

    // 计算与 OBS 等效的中心裁剪比例（从旋转校正后的 effectiveRawAspect 裁至 targetAspect）
    let cropScaleX = 1.0;
    let cropScaleY = 1.0;
    if (effectiveRawAspect > targetAspect) {
      cropScaleX = targetAspect / effectiveRawAspect;
    } else if (effectiveRawAspect < targetAspect) {
      cropScaleY = effectiveRawAspect / targetAspect;
    }

    const flipX = params.mirrorX ? -1.0 : 1.0;
    const flipY = params.flipY ? -1.0 : 1.0;

    const sidesCode =
      sidesModeStr === "black"
        ? 1
        : sidesModeStr === "white"
          ? 2
          : sidesModeStr === "custom"
            ? 3
            : sidesModeStr === "ambient"
              ? 4
              : sidesModeStr === "grid"
                ? 5
                : 0;

    // 按当前分辨率确保离屏 FBO 缓冲已就绪
    const blurW = Math.max(128, Math.round(outW / 4));
    const blurH = Math.max(128, Math.round(outH / 4));
    this.blurFboA = this.ensureFbo(this.blurFboA, blurW, blurH);
    this.blurFboB = this.ensureFbo(this.blurFboB, blurW, blurH);
    this.compositeFbo = this.ensureFbo(this.compositeFbo, outW, outH);

    gl.bindVertexArray(this.quadVao);

    // ---------------- 阶段 1：1/4 分辨率两趟可分离高斯模糊 ----------------
    const canvasAspect = outW / outH;
    const stripW = (targetAspect < canvasAspect ? targetAspect / canvasAspect : 1.0) * params.circleScale;
    const stripH = (targetAspect < canvasAspect ? 1.0 : canvasAspect / targetAspect) * params.circleScale;
    const hasVisibleSides = stripW < 0.999 || stripH < 0.999 || sidesCode >= 4;
    const needsBlurPass =
      rimStyleCode === 8 || ((sidesCode === 0 || sidesCode === 4 || sidesCode === 5) && hasVisibleSides);

    if (needsBlurPass) {
      const effectiveBgBlur = rimStyleCode === 8 ? Math.max(params.bgBlur, 22) : params.bgBlur;
      const radiusFactor = Math.max(0.5, effectiveBgBlur / 10.0);
      const bLoc = this.blurLocs;
      gl.useProgram(this.blurProg);
      gl.uniform2f(bLoc.uCropScale, 1.0, 1.0);
      gl.uniform2f(bLoc.uCropOffset, 0.0, 0.0);
      gl.uniform2f(bLoc.uFlip, flipX, flipY);
      gl.uniform1i(bLoc.uRotateMode, rotateMode);

      // 水平模糊：srcTex -> blurFboA
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboA.fbo);
      gl.viewport(0, 0, blurW, blurH);
      gl.uniform1i(bLoc.uApplySourceTransform, 1);
      gl.uniform2f(bLoc.uTexelStep, radiusFactor / blurW, 0.0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 垂直模糊：blurFboA -> blurFboB（当半径 > 28px 时追加一轮以增强柔和度）
      const passes = effectiveBgBlur > 28 ? 2 : 1;
      for (let i = 0; i < passes; i++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboB.fbo);
        gl.uniform1i(bLoc.uApplySourceTransform, 0);
        gl.uniform2f(bLoc.uTexelStep, 0.0, radiusFactor / blurH);
        gl.bindTexture(gl.TEXTURE_2D, this.blurFboA.tex);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        if (i + 1 < passes) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboA.fbo);
          gl.uniform2f(bLoc.uTexelStep, radiusFactor / blurW, 0.0);
          gl.bindTexture(gl.TEXTURE_2D, this.blurFboB.tex);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
    }

    // ---------------- 阶段 2：圆形鱼眼与两侧留白合成 ----------------
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.compositeFbo.fbo);
    gl.viewport(0, 0, outW, outH);
    if (params.transparent) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    const cLoc = this.compLocs;
    gl.useProgram(this.compProg);

    gl.uniform1f(cLoc.uCanvasAspect, canvasAspect);
    gl.uniform1f(cLoc.uSrcAspect, targetAspect);
    gl.uniform1f(cLoc.uRawSrcAspect, effectiveRawAspect);
    gl.uniform1f(cLoc.uCircleR, params.circleR);
    gl.uniform1f(cLoc.uCircleScale, params.circleScale);
    gl.uniform1f(cLoc.uFisheye, params.fisheye);
    gl.uniform1f(cLoc.uZoom, params.zoom);
    gl.uniform1f(cLoc.uFeather, params.feather);
    gl.uniform1f(cLoc.uVignette, params.vignette);
    gl.uniform1f(cLoc.uRimDark, params.rimDark);
    gl.uniform1f(cLoc.uRimGlow, Math.max(0, Math.min(1, rimGlow)));
    gl.uniform1i(cLoc.uRimStyle, rimStyleCode);
    gl.uniform1f(cLoc.uRimIntensity, rimIntensity);
    gl.uniform1f(cLoc.uRimWidth, rimWidth);
    gl.uniform1f(cLoc.uRimHue, rimHue);
    gl.uniform1f(cLoc.uRimSpeed, rimSpeed);
    gl.uniform1f(cLoc.uTime, elapsedSec);
    gl.uniform1f(cLoc.uEdgeBlur, params.edgeBlur);
    gl.uniform1f(cLoc.uChroma, params.chroma);
    gl.uniform1i(cLoc.uTransparent, params.transparent ? 1 : 0);

    gl.uniform1i(cLoc.uSidesMode, sidesCode);
    const [cr, cg, cb] = hexToRgbNormalized(params.customBgColor);
    gl.uniform3f(cLoc.uCustomBgColor, cr, cg, cb);
    gl.uniform1f(cLoc.uBgDark, params.bgDark);

    gl.uniform2f(cLoc.uCropScale, cropScaleX, cropScaleY);
    gl.uniform2f(cLoc.uCropOffset, params.panX, params.panY);
    gl.uniform2f(cLoc.uFlip, flipX, flipY);
    gl.uniform1i(cLoc.uRotateMode, rotateMode);

    gl.uniform1f(cLoc.uBrightness, params.brightness);
    gl.uniform1f(cLoc.uContrast, params.contrast);
    gl.uniform1f(cLoc.uSaturation, params.saturation);
    gl.uniform1f(cLoc.uTemperature, Math.max(-0.5, Math.min(0.5, temperature)));

    const activeCompareSplit =
      Number.isFinite(compareSplit) && compareSplit > 0.001
        ? Math.min(0.99, Math.max(0.01, compareSplit))
        : 0.0;
    gl.uniform1f(cLoc.uCompareSplit, activeCompareSplit);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.blurFboB.tex);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // ---------------- 阶段 2.5：GPU AMD FidelityFX CAS 对比度自适应清晰度增强 ----------------
    const sharpness =
      typeof videoCfg.sharpness === "number" && Number.isFinite(videoCfg.sharpness)
        ? Math.max(0, Math.min(1, videoCfg.sharpness))
        : 0.45;
    let outputFbo = this.compositeFbo;
    if (sharpness > 0.001) {
      this.sharpenFbo = this.ensureFbo(this.sharpenFbo, outW, outH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sharpenFbo.fbo);
      gl.viewport(0, 0, outW, outH);
      gl.useProgram(this.casProg);
      gl.uniform2f(this.casLocs.uTexSize, outW, outH);
      gl.uniform1f(this.casLocs.uSharpness, sharpness);
      gl.uniform1f(this.casLocs.uCompareSplit, activeCompareSplit);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.compositeFbo.tex);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      outputFbo = this.sharpenFbo;
    }
    this.lastOutputFbo = outputFbo;

    // 零着色器开销将最终成品帧拷贝至可见预览画布（后台不可见时省去多余 blit）
    const isVisible = typeof document === "undefined" || document.visibilityState === "visible";
    if (isVisible || !shouldStreamToBackend) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, outputFbo.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, 0, outW, outH, 0, 0, outW, outH, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // ---------------- 阶段 3：虚拟摄像头 / 本地录制异步 PBO 读回推流 ----------------
    if (shouldStreamToBackend) {
      if (videoCfg.pixelFormat === "rgba") {
        this.captureAndStreamAsyncRGBA(outputFbo, outW, outH);
      } else {
        this.captureAndStreamAsyncNV12(outputFbo, outW, outH, videoCfg);
      }
    }

    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }

  captureSnapshotDataUrl(): string {
    const gl = this.gl;
    const snapFbo = this.lastOutputFbo || this.compositeFbo;
    if (!snapFbo) {
      if (this.canvas.width === 0 || this.canvas.height === 0) return "";
      return this.canvas.toDataURL("image/png");
    }

    const { fbo, width: outW, height: outH } = snapFbo;
    if (outW <= 0 || outH <= 0) return "";

    const totalBytes = outW * outH * 4;
    const rawBottomUp = new Uint8Array(totalBytes);

    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    gl.readPixels(0, 0, outW, outH, gl.RGBA, gl.UNSIGNED_BYTE, rawBottomUp);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);

    const topDownClamped = new Uint8ClampedArray(totalBytes);
    const rowBytes = outW * 4;
    for (let y = 0; y < outH; y++) {
      const srcOffset = (outH - 1 - y) * rowBytes;
      const dstOffset = y * rowBytes;
      topDownClamped.set(rawBottomUp.subarray(srcOffset, srcOffset + rowBytes), dstOffset);
    }

    if (!this.snapshotCanvas) {
      this.snapshotCanvas = document.createElement("canvas");
    }
    if (this.snapshotCanvas.width !== outW || this.snapshotCanvas.height !== outH) {
      this.snapshotCanvas.width = outW;
      this.snapshotCanvas.height = outH;
    }

    const ctx2d = this.snapshotCanvas.getContext("2d");
    if (!ctx2d) return "";

    const imgData = new ImageData(topDownClamped, outW, outH);
    ctx2d.putImageData(imgData, 0, 0);
    return this.snapshotCanvas.toDataURL("image/png");
  }

  private captureAndStreamAsyncNV12(sourceFbo: FboTarget, outW: number, outH: number, videoCfg: VideoOutputConfig) {
    const gl = this.gl;
    const packW = outW / 4;
    const packH = (outH * 3) / 2;
    const byteLen = outW * outH * 1.5;

    this.nv12Fbo = this.ensureFbo(this.nv12Fbo, packW, packH);

    // 优先非阻塞回收已完成的 PBO 传输槽
    this.drainReadyPboSlots();

    // 在 GPU 内按选定色彩矩阵与动态范围打包高精度 NV12
    const nLoc = this.nv12Locs;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.nv12Fbo.fbo);
    gl.viewport(0, 0, packW, packH);
    gl.useProgram(this.nv12Prog);
    gl.uniform2f(nLoc.uCanvasSize, outW, outH);
    gl.uniform1i(nLoc.uColorSpace, videoCfg.colorSpace === "rec601" ? 1 : 0);
    gl.uniform1i(nLoc.uColorRange, videoCfg.colorRange === "full" ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sourceFbo.tex);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    this.enqueueAsyncPboRead(this.nv12Fbo.fbo, packW, packH, byteLen, outW, outH, FRAME_FORMAT_NV12);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private captureAndStreamAsyncRGBA(sourceFbo: FboTarget, outW: number, outH: number) {
    this.drainReadyPboSlots();
    const byteLen = outW * outH * 4;
    this.enqueueAsyncPboRead(
      sourceFbo.fbo,
      outW,
      outH,
      byteLen,
      outW,
      outH,
      FRAME_FORMAT_RGBA
    );
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
  }

  private enqueueAsyncPboRead(
    fbo: WebGLFramebuffer,
    readW: number,
    readH: number,
    byteLength: number,
    logicalW: number,
    logicalH: number,
    format: number
  ) {
    const gl = this.gl;
    let freeIdx = -1;
    for (let i = 0; i < this.pboRing.length; i++) {
      if (!this.pboRing[i].inUse) {
        freeIdx = i;
        break;
      }
    }
    if (freeIdx === -1) {
      // 所有 4 个 PBO 槽均在 GPU 传输中时，保留在途槽位避免破坏管线，仅跳过本帧入队
      return;
    }
    const slot = this.pboRing[freeIdx];

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.pbo);
    if (slot.byteLength !== byteLength) {
      gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLength, gl.STREAM_READ);
      slot.byteLength = byteLength;
    }
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    gl.readPixels(0, 0, readW, readH, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

    slot.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    slot.width = logicalW;
    slot.height = logicalH;
    slot.format = format;
    slot.inUse = true;
    slot.enqueuedAtMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.pendingPboQueue.push(freeIdx);
    gl.flush();
  }

  private drainReadyPboSlots() {
    const gl = this.gl;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const streamerActive = globalFrameStreamer.isActive();

    while (this.pendingPboQueue.length > 0) {
      const oldestIdx = this.pendingPboQueue[0];
      const slot = this.pboRing[oldestIdx];
      if (!slot.inUse || !slot.sync) {
        this.pendingPboQueue.shift();
        slot.inUse = false;
        slot.enqueuedAtMs = 0;
        continue;
      }

      // 若推流已在外部停止，直接释放同步对象并归还 PBO 槽，不触发无意义 GPU 读回
      if (!streamerActive) {
        this.pendingPboQueue.shift();
        gl.deleteSync(slot.sync);
        slot.sync = null;
        slot.inUse = false;
        slot.enqueuedAtMs = 0;
        continue;
      }

      // 关键修复：Chromium / WebView2 强制 MAX_CLIENT_WAIT_TIMEOUT_WEBGL == 0，
      // 传入任何 > 0 的 timeout 都会立即触发 INVALID_OPERATION 并返回 WAIT_FAILED，
      // 导致 60FPS 推流丢弃 2/3 帧跌至 ~19.8FPS。此处严格使用 0 超时非阻塞轮询。
      const status = gl.clientWaitSync(slot.sync, 0, 0);
      if (status === gl.WAIT_FAILED) {
        this.pendingPboQueue.shift();
        gl.deleteSync(slot.sync);
        slot.sync = null;
        slot.inUse = false;
        slot.enqueuedAtMs = 0;
        continue;
      }
      if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED) {
        // 防死锁看门狗：若单个 GPU Fence 滞留超过 500ms（例如驱动重置/休眠唤醒），强制回收槽位
        if (slot.enqueuedAtMs > 0 && now - slot.enqueuedAtMs > 500) {
          this.pendingPboQueue.shift();
          gl.deleteSync(slot.sync);
          slot.sync = null;
          slot.inUse = false;
          slot.enqueuedAtMs = 0;
          continue;
        }
        break;
      }

      this.pendingPboQueue.shift();
      gl.deleteSync(slot.sync);
      slot.sync = null;
      slot.inUse = false;
      slot.enqueuedAtMs = 0;

      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.pbo);
      if (slot.format === FRAME_FORMAT_NV12) {
        // 零二次拷贝：直接将 GPU NV12 PBO 读回至二进制帧包的 payload 视图中并立即推流
        const payloadDst = globalFrameStreamer.acquirePayloadBuffer(slot.byteLength);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, payloadDst);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        globalFrameStreamer.commitFrame(slot.width, slot.height, FRAME_FORMAT_NV12, slot.byteLength);
      } else {
        if (!this.rgbaStaging || this.rgbaStaging.byteLength !== slot.byteLength) {
          this.rgbaStaging = new Uint8Array(slot.byteLength);
        }
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.rgbaStaging);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

        // 将 WebGL 自下而上的 RGBA 像素行直接翻转写入帧包 payload，省去额外整帧拷贝
        const payloadDst = globalFrameStreamer.acquirePayloadBuffer(slot.byteLength);
        const rowBytes = slot.width * 4;
        for (let y = 0; y < slot.height; y++) {
          const srcOff = (slot.height - 1 - y) * rowBytes;
          payloadDst.set(this.rgbaStaging.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
        }
        globalFrameStreamer.commitFrame(slot.width, slot.height, FRAME_FORMAT_RGBA, slot.byteLength);
      }
    }
  }

  private createPboSlot(): PendingPboRead {
    return {
      pbo: this.gl.createBuffer()!,
      sync: null,
      byteLength: 0,
      width: 0,
      height: 0,
      format: FRAME_FORMAT_NV12,
      inUse: false,
      enqueuedAtMs: 0,
    };
  }

  private createLinearTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  private ensureFbo(existing: FboTarget | null, width: number, height: number): FboTarget {
    const gl = this.gl;
    if (existing && existing.width === width && existing.height === height) {
      return existing;
    }
    if (existing) {
      gl.deleteFramebuffer(existing.fbo);
      gl.deleteTexture(existing.tex);
    }

    const tex = this.createLinearTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, width, height };
  }

  private createProgram(vertSrc: string, fragSrc: string): WebGLProgram {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, vertSrc);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      throw new Error(`WebGL2 着色器程序链接失败: ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
  }

  private compileShader(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      throw new Error(`WebGL2 着色器编译失败: ${log}`);
    }
    return s;
  }

  dispose() {
    this.stopVideoFrameTracker();
    const gl = this.gl;
    for (const fbo of [this.blurFboA, this.blurFboB, this.compositeFbo, this.sharpenFbo, this.nv12Fbo]) {
      if (fbo) {
        gl.deleteFramebuffer(fbo.fbo);
        gl.deleteTexture(fbo.tex);
      }
    }
    this.lastOutputFbo = null;
    for (const slot of this.pboRing) {
      if (slot.sync) gl.deleteSync(slot.sync);
      gl.deleteBuffer(slot.pbo);
    }
    this.pendingPboQueue.length = 0;
    gl.deleteTexture(this.srcTex);
    gl.deleteVertexArray(this.quadVao);
    gl.deleteProgram(this.blurProg);
    gl.deleteProgram(this.compProg);
    gl.deleteProgram(this.casProg);
    gl.deleteProgram(this.nv12Prog);
    this.snapshotCanvas = null;
  }
}
