import {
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
  private nv12Prog: WebGLProgram;

  private srcTex: WebGLTexture;
  private srcDirty = true;
  private sourceEl: MediaSourceElement | null = null;
  private isVideoSource = false;

  private blurFboA: FboTarget | null = null;
  private blurFboB: FboTarget | null = null;
  private compositeFbo: FboTarget | null = null;
  private nv12Fbo: FboTarget | null = null;

  private pboRing: [PendingPboRead, PendingPboRead];
  private pendingPboQueue: number[] = [];
  private nv12Staging: Uint8Array | null = null;
  private rgbaStaging: Uint8Array | null = null;
  private rgbaTopDown: Uint8Array | null = null;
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
    this.nv12Prog = this.createProgram(FULLSCREEN_VERT_GLSL300, RGBA_TO_NV12_PACK_FRAG_GLSL300);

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

    this.pboRing = [this.createPboSlot(), this.createPboSlot()];
  }

  setSource(el: MediaSourceElement, isVideo: boolean) {
    this.sourceEl = el;
    this.isVideoSource = isVideo;
    this.srcDirty = true;
  }

  private getSourceDimensions(): [number, number] {
    if (!this.sourceEl) return [1080, 1920];
    if (this.sourceEl instanceof HTMLVideoElement) {
      return [this.sourceEl.videoWidth || 1280, this.sourceEl.videoHeight || 720];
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
    if (!this.sourceEl) return;

    // 确保 NV12 输出宽度为 4 的倍数、高度为 2 的倍数
    const outW = Math.max(320, videoCfg.canvasWidth & ~3);
    const outH = Math.max(240, videoCfg.canvasHeight & ~1);

    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
    }

    const [rawW, rawH] = this.getSourceDimensions();
    if (rawW === 0 || rawH === 0) return;

    // 上传当前源帧到 GPU 纹理
    if (this.srcDirty || this.isVideoSource) {
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.sourceEl);
        this.srcDirty = false;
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
    const rimStyleStr: string = extParams.rimStyle ?? "classic";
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
      // 例如将 16:9 物理摄像头画面居中裁成 9:16 竖屏条带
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
    if (sidesCode === 0 || sidesCode === 4 || sidesCode === 5) {
      const radiusFactor = Math.max(0.5, params.bgBlur / 10.0);
      gl.useProgram(this.blurProg);
      gl.uniform2f(gl.getUniformLocation(this.blurProg, "uCropScale"), 1.0, 1.0);
      gl.uniform2f(gl.getUniformLocation(this.blurProg, "uCropOffset"), 0.0, 0.0);
      gl.uniform2f(gl.getUniformLocation(this.blurProg, "uFlip"), flipX, flipY);
      gl.uniform1i(gl.getUniformLocation(this.blurProg, "uRotateMode"), rotateMode);

      // 水平模糊：srcTex -> blurFboA
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboA.fbo);
      gl.viewport(0, 0, blurW, blurH);
      gl.uniform1i(gl.getUniformLocation(this.blurProg, "uApplySourceTransform"), 1);
      gl.uniform2f(gl.getUniformLocation(this.blurProg, "uTexelStep"), radiusFactor / blurW, 0.0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.uniform1i(gl.getUniformLocation(this.blurProg, "uTex"), 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // 垂直模糊：blurFboA -> blurFboB（当半径 > 28px 时追加一轮以增强柔和度）
      const passes = params.bgBlur > 28 ? 2 : 1;
      for (let i = 0; i < passes; i++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboB.fbo);
        gl.uniform1i(gl.getUniformLocation(this.blurProg, "uApplySourceTransform"), 0);
        gl.uniform2f(gl.getUniformLocation(this.blurProg, "uTexelStep"), 0.0, radiusFactor / blurH);
        gl.bindTexture(gl.TEXTURE_2D, this.blurFboA.tex);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        if (i + 1 < passes) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFboA.fbo);
          gl.uniform2f(gl.getUniformLocation(this.blurProg, "uTexelStep"), radiusFactor / blurW, 0.0);
          gl.bindTexture(gl.TEXTURE_2D, this.blurFboB.tex);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
    }

    // ---------------- 阶段 2：圆形鱼眼与两侧留白合成 ----------------
    // 先渲染至离屏 compositeFbo（供阶段 3 NV12 打包采样），再零着色器开销 blit 到预览画布
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.compositeFbo.fbo);
    gl.viewport(0, 0, outW, outH);
    gl.clearColor(0, 0, 0, params.transparent ? 0 : 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.compProg);
    const set1f = (n: string, v: number) => gl.uniform1f(gl.getUniformLocation(this.compProg, n), v);
    const set1i = (n: string, v: number) => gl.uniform1i(gl.getUniformLocation(this.compProg, n), v);

    set1f("uCanvasAspect", outW / outH);
    set1f("uSrcAspect", targetAspect);
    set1f("uRawSrcAspect", effectiveRawAspect);
    set1f("uCircleR", params.circleR);
    set1f("uCircleScale", params.circleScale);
    set1f("uFisheye", params.fisheye);
    set1f("uZoom", params.zoom);
    set1f("uFeather", params.feather);
    set1f("uVignette", params.vignette);
    set1f("uRimDark", params.rimDark);
    set1f("uRimGlow", Math.max(0, Math.min(1, rimGlow)));
    set1i("uRimStyle", rimStyleCode);
    set1f("uRimIntensity", rimIntensity);
    set1f("uRimWidth", rimWidth);
    set1f("uRimHue", rimHue);
    set1f("uRimSpeed", rimSpeed);
    set1f("uTime", elapsedSec);
    set1f("uEdgeBlur", params.edgeBlur);
    set1f("uChroma", params.chroma);
    set1i("uTransparent", params.transparent ? 1 : 0);

    set1i("uSidesMode", sidesCode);
    const [cr, cg, cb] = hexToRgbNormalized(params.customBgColor);
    gl.uniform3f(gl.getUniformLocation(this.compProg, "uCustomBgColor"), cr, cg, cb);
    set1f("uBgDark", params.bgDark);

    gl.uniform2f(gl.getUniformLocation(this.compProg, "uCropScale"), cropScaleX, cropScaleY);
    gl.uniform2f(gl.getUniformLocation(this.compProg, "uCropOffset"), params.panX, params.panY);
    gl.uniform2f(gl.getUniformLocation(this.compProg, "uFlip"), flipX, flipY);
    set1i("uRotateMode", rotateMode);

    set1f("uBrightness", params.brightness);
    set1f("uContrast", params.contrast);
    set1f("uSaturation", params.saturation);
    set1f("uTemperature", Math.max(-0.5, Math.min(0.5, temperature)));

    const activeCompareSplit =
      Number.isFinite(compareSplit) && compareSplit > 0.001
        ? Math.min(0.99, Math.max(0.01, compareSplit))
        : 0.0;
    set1f("uCompareSplit", activeCompareSplit);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    set1i("uSrcTex", 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.blurFboB.tex);
    set1i("uBlurTex", 1);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 零着色器开销将合成帧拷贝至可见预览画布
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.compositeFbo.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, outW, outH, 0, 0, outW, outH, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // ---------------- 阶段 3：虚拟摄像头 / 本地录制异步 PBO 读回推流 ----------------
    if (shouldStreamToBackend) {
      if (videoCfg.pixelFormat === "rgba") {
        this.captureAndStreamAsyncRGBA(outW, outH);
      } else {
        this.captureAndStreamAsyncNV12(outW, outH);
      }
    }

    gl.bindVertexArray(null);
  }

  captureSnapshotDataUrl(): string {
    const gl = this.gl;
    if (!this.compositeFbo) {
      if (this.canvas.width === 0 || this.canvas.height === 0) return "";
      return this.canvas.toDataURL("image/png");
    }

    const { fbo, width: outW, height: outH } = this.compositeFbo;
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

  private captureAndStreamAsyncNV12(outW: number, outH: number) {
    const gl = this.gl;
    const packW = outW / 4;
    const packH = (outH * 3) / 2;
    const byteLen = outW * outH * 1.5;

    this.nv12Fbo = this.ensureFbo(this.nv12Fbo, packW, packH);

    // 优先非阻塞回收上一帧已就绪的 PBO 传输槽
    this.drainReadyPboSlot();

    // 在 GPU 内将 RGBA 合成帧打包为 BT.709 NV12 并写入 nv12Fbo
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.nv12Fbo.fbo);
    gl.viewport(0, 0, packW, packH);
    gl.useProgram(this.nv12Prog);
    gl.uniform2f(gl.getUniformLocation(this.nv12Prog, "uCanvasSize"), outW, outH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.compositeFbo!.tex);
    gl.uniform1i(gl.getUniformLocation(this.nv12Prog, "uCompositeTex"), 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    this.enqueueAsyncPboRead(this.nv12Fbo.fbo, packW, packH, byteLen, outW, outH, FRAME_FORMAT_NV12);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private captureAndStreamAsyncRGBA(outW: number, outH: number) {
    this.drainReadyPboSlot();
    const byteLen = outW * outH * 4;
    this.enqueueAsyncPboRead(
      this.compositeFbo!.fbo,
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
    const freeIdx = !this.pboRing[0].inUse ? 0 : !this.pboRing[1].inUse ? 1 : -1;
    if (freeIdx === -1) {
      // 双缓冲 PBO 均处于 GPU 传输中，直接跳过本帧避免阻塞主线程
      return;
    }
    const slot = this.pboRing[freeIdx];

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.pbo);
    if (slot.byteLength !== byteLength) {
      gl.bufferData(gl.PIXEL_PACK_BUFFER, byteLength, gl.STREAM_READ);
      slot.byteLength = byteLength;
    }
    gl.readPixels(0, 0, readW, readH, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

    slot.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    slot.width = logicalW;
    slot.height = logicalH;
    slot.format = format;
    slot.inUse = true;
    this.pendingPboQueue.push(freeIdx);
    gl.flush();
  }

  private drainReadyPboSlot() {
    const gl = this.gl;
    while (this.pendingPboQueue.length > 0) {
      const oldestIdx = this.pendingPboQueue[0];
      const slot = this.pboRing[oldestIdx];
      if (!slot.inUse || !slot.sync) {
        this.pendingPboQueue.shift();
        slot.inUse = false;
        continue;
      }

      const timeoutNs = this.pendingPboQueue.length >= 2 ? 4_000_000 : 0;
      const status = gl.clientWaitSync(slot.sync, gl.SYNC_FLUSH_COMMANDS_BIT, timeoutNs);
      if (status === gl.WAIT_FAILED) {
        this.pendingPboQueue.shift();
        gl.deleteSync(slot.sync);
        slot.sync = null;
        slot.inUse = false;
        continue;
      }
      if (status !== gl.ALREADY_SIGNALED && status !== gl.CONDITION_SATISFIED) {
        break;
      }

      this.pendingPboQueue.shift();
      gl.deleteSync(slot.sync);
      slot.sync = null;
      slot.inUse = false;

      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.pbo);
      if (slot.format === FRAME_FORMAT_NV12) {
        if (!this.nv12Staging || this.nv12Staging.byteLength !== slot.byteLength) {
          this.nv12Staging = new Uint8Array(slot.byteLength);
        }
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.nv12Staging);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        globalFrameStreamer.sendFrame(slot.width, slot.height, FRAME_FORMAT_NV12, this.nv12Staging);
      } else {
        if (!this.rgbaStaging || this.rgbaStaging.byteLength !== slot.byteLength) {
          this.rgbaStaging = new Uint8Array(slot.byteLength);
          this.rgbaTopDown = new Uint8Array(slot.byteLength);
        }
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.rgbaStaging);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

        // 将 WebGL 自下而上的 RGBA 像素行翻转为 DirectShow 所需的自上而下行序
        const rowBytes = slot.width * 4;
        for (let y = 0; y < slot.height; y++) {
          const srcOff = (slot.height - 1 - y) * rowBytes;
          this.rgbaTopDown!.set(this.rgbaStaging.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
        }
        globalFrameStreamer.sendFrame(slot.width, slot.height, FRAME_FORMAT_RGBA, this.rgbaTopDown!);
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
    const gl = this.gl;
    for (const fbo of [this.blurFboA, this.blurFboB, this.compositeFbo, this.nv12Fbo]) {
      if (fbo) {
        gl.deleteFramebuffer(fbo.fbo);
        gl.deleteTexture(fbo.tex);
      }
    }
    for (const slot of this.pboRing) {
      if (slot.sync) gl.deleteSync(slot.sync);
      gl.deleteBuffer(slot.pbo);
    }
    gl.deleteTexture(this.srcTex);
    gl.deleteVertexArray(this.quadVao);
    gl.deleteProgram(this.blurProg);
    gl.deleteProgram(this.compProg);
    gl.deleteProgram(this.nv12Prog);
    this.snapshotCanvas = null;
  }
}
