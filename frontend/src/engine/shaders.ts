export const FULLSCREEN_VERT_GLSL300 = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

/**
 * 阶段 1：可分离 9 抽头高斯模糊着色器（1/4 分辨率先水平后垂直两趟执行）
 * 以极低 GPU/CPU 开销生成平滑的两侧模糊留白背景（支持最高 60px 半径）。
 */
export const SEPARABLE_BLUR_FRAG_GLSL300 = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uTexelStep; // 采样步进：(半径/宽, 0) 或 (0, 半径/高)
uniform vec2 uCropScale;
uniform vec2 uCropOffset;
uniform vec2 uFlip;
uniform int uRotateMode; // 顺时针旋转象限：0 = 0°, 1 = 90°, 2 = 180°, 3 = 270°
uniform int uApplySourceTransform;

vec2 rotateCentered(vec2 c, int mode) {
  if (mode == 1) return vec2(-c.y, c.x);
  if (mode == 2) return vec2(-c.x, -c.y);
  if (mode == 3) return vec2(c.y, -c.x);
  return c;
}

vec2 transformUv(vec2 uv) {
  if (uApplySourceTransform == 0) return uv;
  vec2 centered = uv - 0.5;
  centered *= uFlip;
  vec2 upright = centered * uCropScale + uCropOffset;
  vec2 mapped = 0.5 + rotateCentered(upright, uRotateMode);
  return clamp(mapped, vec2(0.001), vec2(0.999));
}

void main() {
  vec2 baseUv = vUv;
  vec4 sum = texture(uTex, transformUv(baseUv)) * 0.2270270270;
  vec2 off1 = uTexelStep * 1.3846153846;
  vec2 off2 = uTexelStep * 3.2307692308;

  sum += texture(uTex, transformUv(baseUv + off1)) * 0.3162162162;
  sum += texture(uTex, transformUv(baseUv - off1)) * 0.3162162162;
  sum += texture(uTex, transformUv(baseUv + off2)) * 0.0702702703;
  sum += texture(uTex, transformUv(baseUv - off2)) * 0.0702702703;

  fragColor = vec4(sum.rgb, 1.0);
}
`;

/**
 * 阶段 2：一体化圆形鱼眼与两侧留白合成着色器。
 * 与 obs-fisheye/fisheye-circle.shader 保持 100% 数学公式一致，
 * 并同步完成两侧模糊/流光/暗格/纯色背景、源画面旋转/裁剪/镜像、色温调色与镜圈光环。
 */
export const FISHEYE_COMPOSITE_FRAG_GLSL300 = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSrcTex;
uniform sampler2D uBlurTex;

uniform float uCanvasAspect; // 输出画布宽高比（如 1920/1080 = 1.7778 或 1080/1920 = 0.5625）
uniform float uSrcAspect;    // 裁剪后的有效源画面宽高比（如 9:16 = 0.5625）
uniform float uRawSrcAspect; // 旋转校正后的原始摄像头/素材有效宽高比

uniform float uCircleR;
uniform float uCircleScale;
uniform float uFisheye;
uniform float uZoom;
uniform float uFeather;
uniform float uVignette;
uniform float uRimDark;
uniform float uRimGlow;
uniform int uRimStyle;       // 镜圈特效：0=经典黑边, 1=棱镜彩虹, 2=铸铁井盖, 3=金属镜筒, 4=赛博流光, 5=胶片漏光, 6=冰晶霜华, 7=战术目镜, 8=实体猫眼
uniform float uRimIntensity; // 镜圈特效强度 0.0..1.5
uniform float uRimWidth;     // 镜圈特效宽度倍率 0.35..1.85
uniform float uRimHue;       // 镜圈色调/相位偏移 -180..180°
uniform float uRimSpeed;     // 镜圈动态流速 0.0..2.0
uniform float uTime;         // 连续运行时间（秒）
uniform float uEdgeBlur;
uniform float uChroma;
uniform int uTransparent;

uniform int uSidesMode;      // 两侧填充模式：0=模糊, 1=纯黑, 2=纯白, 3=自定义色, 4=流光晕染, 5=赛博暗格
uniform vec3 uCustomBgColor;
uniform float uBgDark;

uniform vec2 uCropScale;
uniform vec2 uCropOffset;
uniform vec2 uFlip;
uniform int uRotateMode;     // 顺时针旋转象限：0 = 0°, 1 = 90°, 2 = 180°, 3 = 270°

uniform float uBrightness;
uniform float uContrast;
uniform float uSaturation;
uniform float uTemperature;
uniform float uCompareSplit;

vec2 rotateCentered(vec2 c, int mode) {
  if (mode == 1) return vec2(-c.y, c.x);
  if (mode == 2) return vec2(-c.x, -c.y);
  if (mode == 3) return vec2(c.y, -c.x);
  return c;
}

vec3 applyColorGrade(vec3 c) {
  c = (c - 0.5) * uContrast + 0.5 + uBrightness;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, uSaturation);
  c.r += uTemperature * 0.14;
  c.g += uTemperature * 0.02;
  c.b -= uTemperature * 0.16;
  return clamp(c, 0.0, 1.0);
}

vec2 sampleCroppedUv(vec2 localUv) {
  vec2 centered = localUv - 0.5;
  centered *= uFlip;
  vec2 upright = centered * uCropScale + uCropOffset;
  return clamp(0.5 + rotateCentered(upright, uRotateMode), vec2(0.0005), vec2(0.9995));
}

// 从 1/4 分辨率模糊纹理采样经过与前景一致裁剪/平移的柔焦边缘色彩（供实体猫眼玻璃斜边内反光使用）
vec3 sampleCroppedBlurredEdge(vec2 localUv) {
  vec2 bUv = 0.5 + (localUv - 0.5) * uCropScale + uCropOffset * uFlip;
  vec2 clamped = clamp(bUv, vec2(0.002), vec2(0.998));
  return applyColorGrade(texture(uBlurTex, clamped).rgb);
}

vec3 sampleCoverBlurred(vec2 canvasUv) {
  vec2 covScale = vec2(1.0);
  if (uCanvasAspect > uRawSrcAspect) {
    covScale.y = uRawSrcAspect / uCanvasAspect;
  } else {
    covScale.x = uCanvasAspect / uRawSrcAspect;
  }
  vec2 bgUv = 0.5 + (canvasUv - 0.5) * covScale;
  return texture(uBlurTex, clamp(bgUv, vec2(0.002), vec2(0.998))).rgb;
}

vec3 resolveAccentColor() {
  float peak = max(uCustomBgColor.r, max(uCustomBgColor.g, uCustomBgColor.b));
  if (peak < 0.10) {
    return vec3(0.18, 0.58, 0.92);
  }
  return uCustomBgColor;
}

vec3 computeAmbientBackground(vec2 canvasUv) {
  vec3 blurred = sampleCoverBlurred(canvasUv);
  float luma = dot(blurred, vec3(0.2126, 0.7152, 0.0722));
  vec3 vividBlur = clamp(mix(vec3(luma), blurred, 1.22), 0.0, 1.0);

  vec2 metricP = (canvasUv - 0.5) * vec2(max(1.0, uCanvasAspect), max(1.0, 1.0 / uCanvasAspect));
  float centerDist = length(metricP);

  vec3 primaryAura = resolveAccentColor();
  vec3 secondaryAura = clamp(mix(primaryAura.gbr, primaryAura + vec3(0.10, 0.16, 0.24), 0.55), 0.0, 1.0);

  float coreGlow = exp(-centerDist * centerDist * 2.35);
  float lobeGlow = smoothstep(1.25, 0.05, length(metricP - vec2(-0.26, 0.18)));

  vec3 auraField = mix(secondaryAura * 0.42, primaryAura, clamp(coreGlow * 0.85 + lobeGlow * 0.35, 0.0, 1.0));
  vec3 blended = mix(vividBlur * (1.0 - uBgDark * 0.65), auraField, 0.46);
  blended += primaryAura * coreGlow * 0.32;

  float edgeVignette = 1.0 - 0.38 * smoothstep(0.32, 1.18, centerDist);
  blended *= edgeVignette * (1.0 - uBgDark * 0.45);
  return clamp(blended, 0.0, 1.0);
}

vec3 computeCyberGridBackground(vec2 canvasUv) {
  // 深邃 zinc-950 暗室基底叠加 25% 柔和模糊画面反光
  vec3 baseStudio = vec3(0.035, 0.035, 0.043);
  vec3 camBlur = sampleCoverBlurred(canvasUv);
  float camLuma = dot(camBlur, vec3(0.2126, 0.7152, 0.0722));
  vec3 reflection = mix(vec3(camLuma), camBlur, 0.85) * 0.25 * (1.0 - uBgDark * 0.65);

  // 按画布宽高比归一化坐标，保证建筑网格单元严格为正方形
  vec2 metricP = (canvasUv - 0.5) * vec2(uCanvasAspect, 1.0);
  float radialDist = length(metricP);
  vec3 accent = resolveAccentColor();

  float cellDensity = 12.0;
  vec2 g = metricP * cellDensity;
  vec2 fw = max(fwidth(g), vec2(0.0001));

  // 抗锯齿主/次坐标网格线
  vec2 minorDist = abs(fract(g - 0.5) - 0.5) / fw;
  float minorLine = 1.0 - clamp(min(minorDist.x, minorDist.y), 0.0, 1.0);

  vec2 majorG = g * 0.25;
  vec2 majorFw = max(fwidth(majorG), vec2(0.0001));
  vec2 majorDist = abs(fract(majorG - 0.5) - 0.5) / majorFw;
  float majorLine = 1.0 - clamp(min(majorDist.x, majorDist.y), 0.0, 1.0);

  // 网格交点处十字微亮点
  vec2 vertexDist = abs(fract(g + 0.5) - 0.5) / fw;
  float crossDot = 1.0 - smoothstep(1.0, 2.15, length(vertexDist));

  float radialFade = 1.0 - 0.55 * smoothstep(0.28, 1.15, radialDist);
  float spotlight = exp(-radialDist * radialDist * 2.4);

  vec3 col = baseStudio + reflection;
  col += accent * spotlight * 0.22 * (1.0 - uBgDark * 0.45);
  col += mix(vec3(0.18, 0.20, 0.24), accent, 0.65) * minorLine * 0.16 * radialFade;
  col += mix(vec3(0.32, 0.36, 0.44), accent, 0.82) * majorLine * 0.26 * radialFade;
  col += clamp(accent + vec3(0.22), 0.0, 1.0) * crossDot * 0.38 * radialFade;

  return clamp(col, 0.0, 1.0);
}

vec3 computeBackground(vec2 canvasUv) {
  if (uSidesMode == 1) return vec3(0.0);
  if (uSidesMode == 2) return vec3(1.0);
  if (uSidesMode == 3) return uCustomBgColor;
  if (uSidesMode == 4) return computeAmbientBackground(canvasUv);
  if (uSidesMode == 5) return computeCyberGridBackground(canvasUv);

  // uSidesMode == 0：经典 obs-fisheye 两侧模糊压暗留白（100% 保持原版效果）
  vec3 blurred = sampleCoverBlurred(canvasUv);
  float luma = dot(blurred, vec3(0.2126, 0.7152, 0.0722));
  blurred = mix(vec3(luma), blurred, 0.90);
  blurred *= (1.0 - uBgDark);
  float overlayAlpha = min(0.6, uBgDark * 0.7);
  blurred *= (1.0 - overlayAlpha);
  return clamp(blurred, 0.0, 1.0);
}

vec3 computeUnblurredSideBackground(vec2 canvasUv) {
  if (uSidesMode == 1) return vec3(0.0);
  if (uSidesMode == 2) return vec3(1.0);
  if (uSidesMode == 3) return uCustomBgColor;

  vec2 covScale = vec2(1.0);
  if (uCanvasAspect > uRawSrcAspect) {
    covScale.y = uRawSrcAspect / uCanvasAspect;
  } else {
    covScale.x = uCanvasAspect / uRawSrcAspect;
  }
  vec2 uprightSide = (canvasUv - 0.5) * covScale * uFlip;
  vec2 bgUv = 0.5 + rotateCentered(uprightSide, uRotateMode);
  vec3 rawSide = texture(uSrcTex, clamp(bgUv, vec2(0.002), vec2(0.998))).rgb;

  float luma = dot(rawSide, vec3(0.2126, 0.7152, 0.0722));
  rawSide = mix(vec3(luma), rawSide, 0.85);
  float dimFactor = max(0.58, uBgDark);
  rawSide *= (1.0 - dimFactor);
  return clamp(rawSide, 0.0, 1.0);
}

// ============================================================================
// 镜圈边缘创意特效程序化着色工具（与 OBS HLSL 导出器保持数学公式一致）
// ============================================================================
const float PI = 3.14159265359;
const float TAU = 6.28318530718;

vec3 hueShift(vec3 col, float angleRad) {
  const vec3 k = vec3(0.577350269, 0.577350269, 0.577350269);
  float c = cos(angleRad);
  float s = sin(angleRad);
  vec3 res = col * c + cross(k, col) * s + k * dot(k, col) * (1.0 - c);
  return clamp(res, 0.0, 1.0);
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    v += amp * noise2(p);
    p = p * 2.03 + vec2(17.13, 31.71);
    amp *= 0.5;
  }
  return v;
}

// 光学色散光谱曲线：u=0（内沿深红/橙金）-> u=0.55（翠绿）-> u=1（外沿青蓝/靛紫）
vec3 spectralColor(float u) {
  vec3 c0 = vec3(0.92, 0.08, 0.04);
  vec3 c1 = vec3(1.00, 0.42, 0.04);
  vec3 c2 = vec3(1.00, 0.86, 0.12);
  vec3 c3 = vec3(0.14, 0.85, 0.36);
  vec3 c4 = vec3(0.05, 0.68, 0.98);
  vec3 c5 = vec3(0.15, 0.30, 0.98);
  vec3 c6 = vec3(0.48, 0.11, 0.84);

  vec3 col = mix(c0, c1, smoothstep(0.00, 0.22, u));
  col = mix(col, c2, smoothstep(0.22, 0.40, u));
  col = mix(col, c3, smoothstep(0.40, 0.56, u));
  col = mix(col, c4, smoothstep(0.56, 0.73, u));
  col = mix(col, c5, smoothstep(0.73, 0.87, u));
  col = mix(col, c6, smoothstep(0.87, 1.00, u));
  return col;
}

// 铸铁井盖高度场：u ∈ [0, 1] 为井盖内沿到外沿归一化位置，a 为极角（弧度）
float manholeHeight(float u, float a, float w, out float slotMask) {
  slotMask = 0.0;
  float h = 0.24;

  // 1. 内沿倒角防滑唇边 (u: 0.00..0.15)
  float innerLip = smoothstep(0.00, 0.045, u) * (1.0 - smoothstep(0.11, 0.16, u));
  h = max(h, 0.24 + 0.62 * innerLip);

  // 2. 中央分隔同心铸铁筋条 (u: 0.46..0.54)
  float midRing = smoothstep(0.455, 0.485, u) * (1.0 - smoothstep(0.515, 0.545, u));
  h = max(h, 0.24 + 0.54 * midRing);

  // 3. 交错双圈 28 齿重工业防滑凸块 (内圈 u: 0.23..0.44，外圈 u: 0.56..0.77)
  float fInner = fract(a * 28.0 / TAU);
  float lugA = smoothstep(0.14, 0.24, fInner) * (1.0 - smoothstep(0.76, 0.86, fInner));
  float bandInner = smoothstep(0.22, 0.255, u) * (1.0 - smoothstep(0.425, 0.455, u));
  h = max(h, 0.24 + 0.56 * lugA * bandInner);

  float fOuter = fract(a * 28.0 / TAU + 0.5);
  float lugB = smoothstep(0.14, 0.24, fOuter) * (1.0 - smoothstep(0.76, 0.86, fOuter));
  float bandOuter = smoothstep(0.545, 0.575, u) * (1.0 - smoothstep(0.745, 0.78, u));
  h = max(h, 0.24 + 0.58 * lugB * bandOuter);

  // 4. 凹槽细密菱形防滑铸粒
  float stud = pow(max(0.0, sin(a * 56.0) * sin(u * 66.0)), 2.0);
  float treadZone = smoothstep(0.20, 0.24, u) * (1.0 - smoothstep(0.76, 0.80, u));
  h += 0.08 * stud * treadZone * (1.0 - max(lugA * bandInner, lugB * bandOuter));

  // 5. 外沿重型承重挡圈 (u: 0.82..1.00)
  float outerLip = smoothstep(0.815, 0.855, u) * (1.0 - smoothstep(0.955, 1.00, u));
  h = max(h, 0.24 + 0.60 * outerLip);

  // 6. 左右 3 点与 9 点钟方向经典井盖撬棍孔（深凹槽 + 周边加厚铁边）
  float aKey = abs(fract(a / PI + 0.5) - 0.5) * PI;
  vec2 keyD = vec2((u - 0.50) / 0.165, aKey / (0.062 * clamp(w, 0.7, 1.4)));
  float keyDist = length(keyD);
  float keyRim = smoothstep(1.38, 1.12, keyDist) * smoothstep(0.86, 1.02, keyDist);
  h = max(h, 0.24 + 0.64 * keyRim);
  float keyHole = 1.0 - smoothstep(0.78, 0.96, keyDist);
  if (keyHole > 0.001) {
    h = mix(h, 0.03, keyHole);
    slotMask = max(slotMask, keyHole);
  }

  // 7. 四角 45° 对角嵌入式工业六角铆钉螺栓
  float aBolt = abs(fract(a / (PI * 0.5)) - 0.5) * (PI * 0.5);
  vec2 boltD = vec2((u - 0.50) / 0.15, aBolt / (0.048 * clamp(w, 0.7, 1.4)));
  float boltDist = length(boltD);
  float boltWell = 1.0 - smoothstep(0.86, 1.05, boltDist);
  float boltCap = 1.0 - smoothstep(0.46, 0.66, boltDist);
  if (boltWell > 0.001) {
    h = mix(h, 0.14, boltWell);
    h = mix(h, 0.92, boltCap);
    slotMask = max(slotMask, boltWell * (1.0 - boltCap) * 0.65);
  }

  return clamp(h, 0.0, 1.0);
}

vec4 applyRimStyle(vec4 baseOut, vec2 p, float t, float ang, vec3 rimEdgeCol) {
  float inten = clamp(uRimIntensity, 0.0, 1.5);
  if (uRimStyle == 0 || inten <= 0.001) {
    return baseOut;
  }

  float w = clamp(uRimWidth, 0.35, 1.85);
  float hueRad = uRimHue * 0.01745329252;
  float phase = uTime * uRimSpeed;
  vec4 outCol = baseOut;

  // ---------------- 1. 棱镜彩虹 (Optical Prism Rainbow) ----------------
  if (uRimStyle == 1) {
    float bandHalf = 0.084 * w;
    float centerT = 0.992;
    float u = clamp((t - (centerT - bandHalf)) / max(2.0 * bandHalf, 0.001), 0.0, 1.0);
    float inBand = step(centerT - bandHalf, t) * step(t, centerT + bandHalf);

    // 真实广角玻璃分光双峰包络：内沿暖橙金 + 中央翠青 + 外沿靛紫柔和衰减
    float env = pow(sin(u * PI), 1.32) * inBand;
    float warmBoost = exp(-pow((u - 0.26) / 0.21, 2.0)) * 0.28 * inBand;
    float coolBoost = exp(-pow((u - 0.76) / 0.22, 2.0)) * 0.26 * inBand;
    float profile = clamp(env * 0.92 + warmBoost + coolBoost, 0.0, 1.25);

    // 柔和光学焦散明暗起伏（速度为 0 时保持完全静态摄影质感）
    float caustic = 0.85
      + 0.15 * cos(ang * 2.0 - phase * 1.15 + 0.55)
      + 0.07 * sin(ang * 3.0 + phase * 0.85);

    float specShift = uRimSpeed > 0.001 ? sin(ang - phase * 0.85) * 0.16 : 0.0;
    vec3 prism = spectralColor(u);
    if (abs(hueRad + specShift) > 0.001) {
      prism = hueShift(prism, hueRad + specShift);
    }

    // 镜片玻璃圆周细微折射亮脊
    float meniscus = exp(-pow((t - 0.986) / (0.012 * w), 2.0)) * 0.24;
    vec3 prismGlow = (prism * profile * caustic * 0.98 + mix(prism, vec3(1.0), 0.38) * meniscus) * inten;

    // 在浅色/亮背景上先压出轻柔暗底，确保彩虹光环始终饱满清晰
    float darkBacking = smoothstep(centerT - bandHalf * 0.85, centerT, t)
      * (1.0 - smoothstep(centerT + bandHalf * 0.35, centerT + bandHalf * 1.15, t));
    outCol.rgb *= 1.0 - 0.44 * darkBacking * clamp(inten, 0.0, 1.0);

    // Screen + 微量叠加混合，暗底色彩浓艳且高光不刺眼死白
    vec3 clampedAdd = clamp(prismGlow, 0.0, 1.0);
    vec3 screenRes = 1.0 - (1.0 - clamp(outCol.rgb, 0.0, 1.0)) * (1.0 - clampedAdd);
    outCol.rgb = clamp(mix(screenRes, outCol.rgb + prismGlow * 0.92, 0.35), 0.0, 1.0);
    if (uTransparent == 1) {
      outCol.a = clamp(max(outCol.a, (profile * 0.92 + meniscus) * clamp(inten, 0.0, 1.0)), 0.0, 1.0);
    }
    return outCol;
  }

  // ---------------- 2. 铸铁井盖 (Cast-Iron Manhole Cover) ----------------
  if (uRimStyle == 2) {
    float innerR = 0.915 - 0.030 * (w - 1.0);
    float bezelThick = 0.195 * w;
    float outerR = innerR + bezelThick;
    float solidOpacity = smoothstep(0.0, 0.25, inten);

    // 内沿深投影落于鱼眼画面边缘，塑造厚重铁盖立体落差
    float innerShadow = smoothstep(innerR - 0.095 * w, innerR + 0.004, t)
      * (1.0 - smoothstep(innerR, innerR + 0.012, t));
    float dirBias = 0.78 + 0.22 * dot(vec2(cos(ang), sin(ang)), normalize(vec2(-0.55, 0.65)));
    outCol.rgb *= 1.0 - 0.72 * innerShadow * dirBias * solidOpacity;

    // 外沿接触阴影落于两侧背景之上
    float outerShadow = smoothstep(outerR - 0.006, outerR + 0.004, t)
      * (1.0 - smoothstep(outerR + 0.004, outerR + 0.068 * w, t));
    outCol.rgb *= 1.0 - 0.62 * outerShadow * solidOpacity;

    float bezelMask = smoothstep(innerR - 0.005, innerR + 0.005, t)
      * (1.0 - smoothstep(outerR - 0.006, outerR + 0.005, t));

    if (bezelMask > 0.001) {
      float u = clamp((t - innerR) / max(bezelThick, 0.001), 0.0, 1.0);
      float aRot = ang + phase * 0.16;

      float slot0 = 0.0;
      float slotTmp = 0.0;
      float h0 = manholeHeight(u, aRot, w, slot0);
      float epsU = 0.008;
      float epsA = 0.007 / max(t, 0.25);
      float hu = manholeHeight(clamp(u + epsU, 0.0, 1.0), aRot, w, slotTmp);
      float ha = manholeHeight(u, aRot + epsA, w, slotTmp);

      // 解析切空间 3D 法线映射（GLSL 画面 Y 朝上，主光来自左上方街灯）
      vec2 rDir = vec2(cos(ang), sin(ang));
      vec2 tDir = vec2(-sin(ang), cos(ang));
      float reliefStrength = 0.24 * (0.72 + 0.40 * inten);
      vec2 gradXY = rDir * ((hu - h0) / epsU) * reliefStrength
                  + tDir * ((ha - h0) / epsA) * (reliefStrength * 0.36);
      vec3 N = normalize(vec3(-gradXY.x, -gradXY.y, 1.0));

      vec3 L1 = normalize(vec3(-0.52, 0.64, 0.56));
      vec3 L2 = normalize(vec3(0.58, -0.46, 0.40));
      vec3 H1 = normalize(L1 + vec3(0.0, 0.0, 1.0));

      float diff1 = max(dot(N, L1), 0.0);
      float diff2 = max(dot(N, L2), 0.0);
      float wearPolished = smoothstep(0.58, 0.90, h0);
      float spec = pow(max(dot(N, H1), 0.0), 22.0) * (0.24 + 0.72 * wearPolished);

      // 铸造砂型微颗粒 + 凹槽氧化锈蚀包浆
      float grain = fbm2(p * 34.0);
      float rustNoise = fbm2(p * 6.8 + vec2(4.2, 1.9));
      float rustMask = smoothstep(0.35, 0.74, rustNoise) * (1.0 - 0.56 * wearPolished);

      vec3 ironBase = mix(vec3(0.13, 0.14, 0.16), vec3(0.30, 0.32, 0.35), grain * 0.65 + wearPolished * 0.52);
      vec3 rustBase = mix(vec3(0.38, 0.18, 0.08), vec3(0.58, 0.30, 0.13), grain);
      if (abs(hueRad) > 0.001) {
        rustBase = hueShift(rustBase, hueRad);
        ironBase = mix(ironBase, hueShift(ironBase + vec3(0.03, 0.015, 0.0), hueRad * 0.65), 0.42);
      }

      vec3 albedo = mix(ironBase, rustBase, rustMask * clamp(0.50 + inten * 0.38, 0.0, 1.0));
      albedo *= 1.0 - 0.88 * slot0;

      float ao = 0.42 + 0.58 * h0;
      vec3 litIron = albedo * (0.24 + 0.92 * diff1 + 0.25 * diff2) * ao
                   + vec3(0.86, 0.90, 0.95) * spec * (0.50 + 0.35 * inten) * (1.0 - slot0);

      outCol.rgb = mix(outCol.rgb, clamp(litIron, 0.0, 1.0), bezelMask * solidOpacity);
      if (uTransparent == 1) {
        outCol.a = clamp(max(outCol.a, bezelMask * solidOpacity), 0.0, 1.0);
      }
    }
    return outCol;
  }

  // ---------------- 3. 金属镜筒 (Precision Optical Lens Barrel) ----------------
  if (uRimStyle == 3) {
    float innerR = 0.924 - 0.024 * (w - 1.0);
    float bezelThick = 0.176 * w;
    float outerR = innerR + bezelThick;
    float solidOpacity = smoothstep(0.0, 0.25, inten);

    // 多层抗反射光学玻璃镀膜内沿弧光（翡翠青 + 紫红镀膜反光）
    float coatArc = smoothstep(0.25, 0.96, dot(vec2(cos(ang), sin(ang)), normalize(vec2(-0.62, 0.78))));
    float coatBand = smoothstep(innerR - 0.085 * w, innerR - 0.015 * w, t)
      * (1.0 - smoothstep(innerR - 0.012 * w, innerR + 0.006, t));
    vec3 coatCol = mix(vec3(0.10, 0.84, 0.62), vec3(0.68, 0.24, 0.88), smoothstep(innerR - 0.08 * w, innerR, t));
    if (abs(hueRad) > 0.001) {
      coatCol = hueShift(coatCol, hueRad);
    }
    outCol.rgb = clamp(outCol.rgb + coatCol * coatArc * coatBand * 0.32 * inten, 0.0, 1.0);

    // 外沿落影
    float outerShadow = smoothstep(outerR - 0.005, outerR + 0.004, t)
      * (1.0 - smoothstep(outerR + 0.004, outerR + 0.055 * w, t));
    outCol.rgb *= 1.0 - 0.55 * outerShadow * solidOpacity;

    float bezelMask = smoothstep(innerR - 0.004, innerR + 0.004, t)
      * (1.0 - smoothstep(outerR - 0.005, outerR + 0.004, t));

    if (bezelMask > 0.001) {
      float u = clamp((t - innerR) / max(bezelThick, 0.001), 0.0, 1.0);
      float aRot = ang + phase * 0.14;

      // 各向异性拉丝阳极氧化黑铝基底 + 细微车床同心纹
      float aniso = 0.5 + 0.5 * cos(2.0 * (ang - 0.68));
      float lathe = 0.5 + 0.5 * sin(u * 140.0);
      vec3 metal = vec3(0.065, 0.068, 0.076)
        + vec3(0.13, 0.135, 0.15) * pow(aniso, 2.2) * (0.72 + 0.28 * lathe);

      // 内沿精铣倒角高光银丝
      float innerChamfer = exp(-pow((u - 0.045) / 0.022, 2.0));
      metal += vec3(0.46, 0.48, 0.52) * innerChamfer * (0.45 + 0.55 * aniso);

      // 标志性徕卡红/香槟金装饰细环 (u: 0.19..0.26)
      float accentRing = smoothstep(0.185, 0.205, u) * (1.0 - smoothstep(0.245, 0.265, u));
      vec3 ringColor = vec3(0.84, 0.18, 0.16);
      if (abs(hueRad) > 0.001) {
        ringColor = hueShift(ringColor, hueRad);
      }
      metal = mix(metal, ringColor * (0.70 + 0.55 * aniso) * clamp(0.75 + inten * 0.35, 0.5, 1.35), accentRing);

      // 精刻光圈/焦距索引刻度线 (u: 0.33..0.49)
      float tickBand = smoothstep(0.32, 0.34, u) * (1.0 - smoothstep(0.47, 0.49, u));
      float majTick = smoothstep(0.955, 0.992, cos(aRot * 12.0));
      float minTick = smoothstep(0.965, 0.995, cos(aRot * 36.0)) * smoothstep(0.38, 0.40, u);
      float engraved = clamp(majTick + minTick * 0.65, 0.0, 1.0) * tickBand;
      metal = mix(metal, vec3(0.76, 0.78, 0.82), engraved * 0.72);

      // 外圈精密滚花对焦环 (u: 0.56..0.90)
      float knurlBand = smoothstep(0.55, 0.58, u) * (1.0 - smoothstep(0.88, 0.91, u));
      float knurl = 0.5 + 0.5 * cos(aRot * 96.0);
      float knurlSpec = pow(knurl, 3.0) * (0.30 + 0.70 * aniso);
      metal = mix(metal, vec3(0.055, 0.058, 0.064) + vec3(0.24, 0.25, 0.28) * knurlSpec, knurlBand * 0.92);

      // 外沿倒角边线
      float outerChamfer = exp(-pow((u - 0.95) / 0.025, 2.0));
      metal += vec3(0.28, 0.30, 0.34) * outerChamfer * (0.35 + 0.65 * aniso);

      outCol.rgb = mix(outCol.rgb, clamp(metal, 0.0, 1.0), bezelMask * solidOpacity);
      if (uTransparent == 1) {
        outCol.a = clamp(max(outCol.a, bezelMask * solidOpacity), 0.0, 1.0);
      }
    }
    return outCol;
  }

  // ---------------- 4. 赛博流光 (Cyber Dual-Tone Plasma Neon) ----------------
  if (uRimStyle == 4) {
    float core = exp(-pow((t - 0.988) / (0.013 * w), 2.0));
    float midGlow = exp(-pow((t - 0.988) / (0.042 * w), 2.0));
    float outerBloom = exp(-pow((t - 0.988) / (0.098 * w), 2.0));

    float flow = 0.5 + 0.5 * sin(ang * 2.0 - phase * 1.85);
    vec3 cA = hueShift(vec3(0.02, 0.88, 1.00), hueRad);
    vec3 cB = hueShift(vec3(1.00, 0.14, 0.60), hueRad);
    vec3 neonCol = mix(cA, cB, flow);

    // 外圈悬浮三段逆向科技光弧
    float arcR = 1.038 + 0.022 * (w - 1.0);
    float arcRing = exp(-pow((t - arcR) / (0.008 * w), 2.0));
    float arcSeg = fract((ang + phase * 0.75) / (TAU / 3.0));
    float arcDash = smoothstep(0.06, 0.12, arcSeg) * (1.0 - smoothstep(0.54, 0.60, arcSeg));
    float techArc = arcRing * arcDash * 0.78;

    float darkBacking = exp(-pow((t - 0.988) / (0.055 * w), 2.0));
    outCol.rgb *= 1.0 - 0.36 * darkBacking * clamp(inten, 0.0, 1.0);

    vec3 glow = (neonCol * (midGlow * 0.82 + outerBloom * 0.36 + techArc)
      + mix(neonCol, vec3(1.0), 0.72) * core * 0.95) * inten;
    outCol.rgb = clamp(outCol.rgb + glow, 0.0, 1.0);
    if (uTransparent == 1) {
      outCol.a = clamp(max(outCol.a, (core + midGlow * 0.72 + techArc) * clamp(inten, 0.0, 1.0)), 0.0, 1.0);
    }
    return outCol;
  }

  // ---------------- 5. 胶片漏光 (Analog 16mm / Lomo Light-Leak) ----------------
  if (uRimStyle == 5) {
    vec2 angVec = vec2(cos(ang), sin(ang));
    float cloud = fbm2(angVec * 2.4 + vec2(phase * 0.16, 1.35));

    // 两处非对称自然漏光热区（模拟复古塑料鱼眼镜筒缝隙漏光）
    float lobe1 = pow(0.5 + 0.5 * cos(ang - 0.62 - phase * 0.32), 2.2);
    float lobe2 = pow(0.5 + 0.5 * cos(ang + 2.38 + phase * 0.21), 2.8) * 0.78;
    float leakAng = clamp(0.18 + lobe1 * 0.85 + lobe2 * 0.72, 0.0, 1.35) * (0.68 + 0.55 * cloud);

    float innerReach = 0.76 - 0.07 * (w - 1.0) + (1.0 - clamp(leakAng, 0.0, 1.0)) * 0.14;
    float bleed = smoothstep(innerReach, 0.975, t) * (1.0 - smoothstep(0.995, 1.085 + 0.05 * w, t));
    float hotCore = smoothstep(0.90, 0.985, t) * (1.0 - smoothstep(0.995, 1.045 + 0.03 * w, t)) * leakAng;

    vec3 crimson = vec3(0.76, 0.08, 0.07);
    vec3 tangerine = vec3(1.00, 0.38, 0.06);
    vec3 sunlit = vec3(1.00, 0.85, 0.38);
    vec3 leakCol = mix(crimson, tangerine, smoothstep(0.18, 0.75, bleed * leakAng));
    leakCol = mix(leakCol, sunlit, clamp(hotCore * 0.72, 0.0, 1.0));
    if (abs(hueRad) > 0.001) {
      leakCol = hueShift(leakCol, hueRad);
    }

    // 胶片颗粒质感叠加于漏光区域
    float grain = (hash21(p * 190.0 + vec2(fract(phase * 0.37) * 13.0, 2.7)) - 0.5) * 0.09;
    vec3 addLeak = max(vec3(0.0), (leakCol * (bleed * leakAng * 0.78 + hotCore * 0.36) + grain * bleed) * inten);

    // Screen 光学滤色混合，还原真实胶片二次曝光红晕
    vec3 screenLeak = 1.0 - (1.0 - clamp(outCol.rgb, 0.0, 1.0)) * (1.0 - clamp(addLeak, 0.0, 1.0));
    outCol.rgb = clamp(mix(screenLeak, outCol.rgb + addLeak * 0.85, 0.28), 0.0, 1.0);
    if (uTransparent == 1) {
      outCol.a = clamp(max(outCol.a, bleed * leakAng * clamp(inten, 0.0, 1.0)), 0.0, 1.0);
    }
    return outCol;
  }

  // ---------------- 6. 冰晶霜华 (Frosted Crystal & Ice Rim) ----------------
  if (uRimStyle == 6) {
    float n1 = fbm2(p * 8.5 + vec2(0.0, phase * 0.05));
    float n2 = fbm2(p * 21.0 - vec2(phase * 0.04, 1.7));
    float ridgeVein = pow(1.0 - abs(n2 * 2.0 - 1.0), 3.0);

    float frostStart = 0.88 - 0.075 * w + (n1 - 0.5) * 0.135 * w;
    float outerFade = 1.0 - smoothstep(0.995 + 0.035 * w, 1.065 + 0.075 * w, t);
    float frostMask = smoothstep(frostStart, frostStart + 0.125 * w, t) * outerFade;

    // 细微冰晶折射闪烁
    vec2 cell = floor(p * 92.0);
    float rnd = hash21(cell);
    float sparkle = pow(rnd, 15.0) * (0.55 + 0.45 * sin(phase * 3.4 + rnd * 25.0)) * frostMask;

    vec3 iceBase = vec3(0.68, 0.88, 1.00);
    vec3 iceHighlight = vec3(0.94, 0.98, 1.00);
    if (abs(hueRad) > 0.001) {
      iceBase = hueShift(iceBase, hueRad);
      iceHighlight = mix(vec3(0.95), hueShift(iceHighlight, hueRad), 0.45);
    }

    vec3 frosted = mix(outCol.rgb * 0.58 + iceBase * 0.48, iceHighlight, clamp(ridgeVein * 0.62, 0.0, 1.0));
    float mixFactor = clamp(frostMask * inten * 0.62, 0.0, 0.84);
    outCol.rgb = mix(outCol.rgb, frosted, mixFactor);
    outCol.rgb = clamp(outCol.rgb + iceHighlight * (sparkle * 1.35 + ridgeVein * frostMask * 0.22) * inten, 0.0, 1.0);
    if (uTransparent == 1) {
      outCol.a = clamp(max(outCol.a, frostMask * clamp(inten * 0.9, 0.0, 1.0)), 0.0, 1.0);
    }
    return outCol;
  }

  // ---------------- 7. 战术目镜 (Tactical Optical Scope & Reticle Rim) ----------------
  if (uRimStyle == 7) {
    float housingInner = 0.962;
    float housingOuter = 1.068 + 0.062 * (w - 1.0);
    float solidOpacity = smoothstep(0.0, 0.25, inten);

    // 深灰哑光光学目镜外框
    float housingMask = smoothstep(housingInner - 0.004, housingInner + 0.004, t)
      * (1.0 - smoothstep(housingOuter - 0.005, housingOuter + 0.004, t));
    if (housingMask > 0.001) {
      float u = clamp((t - housingInner) / max(housingOuter - housingInner, 0.001), 0.0, 1.0);
      float sheen = 0.5 + 0.5 * cos(2.0 * (ang - 0.6));
      vec3 bodyCol = vec3(0.055, 0.065, 0.072) + vec3(0.07, 0.08, 0.09) * sheen * (0.4 + 0.6 * sin(u * PI));
      outCol.rgb = mix(outCol.rgb, bodyCol, housingMask * solidOpacity * 0.94);
    }

    // 72 格精密方位刻度盘（内嵌于圆镜边缘，直接随虚拟摄像头输出）
    float aDial = ang + phase * 0.16;
    float tMajor = smoothstep(0.980, 0.996, cos(aDial * 12.0));
    float tMed = smoothstep(0.985, 0.997, cos(aDial * 24.0));
    float tFine = smoothstep(0.986, 0.998, cos(aDial * 72.0));

    float bandMajor = smoothstep(0.892, 0.898, t) * (1.0 - smoothstep(0.958, 0.964, t));
    float bandMed = smoothstep(0.916, 0.922, t) * (1.0 - smoothstep(0.958, 0.964, t));
    float bandFine = smoothstep(0.935, 0.941, t) * (1.0 - smoothstep(0.958, 0.964, t));
    float ticks = max(tMajor * bandMajor, max(tMed * bandMed * 0.78, tFine * bandFine * 0.48));

    // 四向东南西北战术测距括号 (0° / 90° / 180° / 270°)
    float aCard = abs(fract(ang / (PI * 0.5) + 0.5) - 0.5) * (PI * 0.5);
    float cardArc = (1.0 - smoothstep(0.09, 0.115, aCard))
      * exp(-pow((t - 0.872) / 0.0045, 2.0));
    float cardNotch = (1.0 - smoothstep(0.008, 0.015, aCard))
      * smoothstep(0.855, 0.862, t) * (1.0 - smoothstep(0.895, 0.902, t));

    // 内外细瞄准轨道环
    float innerRail = exp(-pow((t - 0.962) / 0.0038, 2.0)) * 0.65;
    float outerRail = exp(-pow((t - (housingOuter - 0.018)) / 0.0042, 2.0)) * 0.50;

    // 雷达扫频微光（uRimSpeed > 0 时扫过刻度并点亮）
    float sweepBoost = 1.0;
    float sweepGlow = 0.0;
    if (uRimSpeed > 0.001) {
      float delta = fract((ang + phase * 1.15) / TAU);
      float wedge = pow(1.0 - delta, 5.0);
      sweepBoost = 0.72 + 0.78 * wedge;
      sweepGlow = wedge * smoothstep(0.87, 0.96, t) * (1.0 - smoothstep(0.96, 1.02, t)) * 0.24;
    }

    vec3 hudTint = vec3(0.24, 0.94, 0.76);
    if (abs(hueRad) > 0.001) {
      hudTint = hueShift(hudTint, hueRad);
    }

    float hudAlpha = clamp((ticks * 0.95 + cardArc * 0.90 + cardNotch * 0.95 + innerRail + outerRail) * sweepBoost + sweepGlow, 0.0, 1.35);
    outCol.rgb = clamp(outCol.rgb + hudTint * hudAlpha * 0.85 * inten, 0.0, 1.0);
    if (uTransparent == 1) {
      outCol.a = clamp(max(outCol.a, max(housingMask * solidOpacity, hudAlpha * clamp(inten, 0.0, 1.0))), 0.0, 1.0);
    }
    return outCol;
  }

  // ---------------- 8. 实体猫眼 (Physical Clip-On Fisheye Optical Barrel) ----------------
  if (uRimStyle == 8) {
    float d = (t - 1.0) / w;
    float edgeLuma = dot(rimEdgeCol, vec3(0.2126, 0.7152, 0.0722));
    float solidOpacity = clamp(inten, 0.0, 1.0);
    float shimmer = uRimSpeed > 0.001
      ? (0.94 + 0.06 * cos(ang * 2.0 - phase * 1.05))
      : 1.0;

    // 1. 光圈内沿柔和场曲虚化过渡 (d: -0.065 .. 0.0)
    float edgeDefocus = smoothstep(-0.065, -0.005, d)
      * (1.0 - smoothstep(0.0, 0.015, d)) * 0.42 * solidOpacity;
    outCol.rgb = mix(outCol.rgb, rimEdgeCol, edgeDefocus);

    // 2. 内沿暖琥珀横向色散边（蓝通道提前衰减、红金通道保持通透）
    float warmBand = exp(-pow((d + 0.022) / 0.018, 2.0)) * clamp(inten, 0.0, 1.2);
    vec3 warmAtten = vec3(1.0 + 0.06 * warmBand, 1.0 - 0.035 * warmBand, 1.0 - 0.22 * warmBand);
    if (abs(hueRad) > 0.001) {
      vec3 warmShifted = hueShift(clamp(outCol.rgb * warmAtten, 0.0, 1.0), hueRad * 0.35 * warmBand);
      outCol.rgb = mix(outCol.rgb, warmShifted, clamp(warmBand, 0.0, 1.0));
    } else {
      outCol.rgb = clamp(outCol.rgb * warmAtten, 0.0, 1.0);
    }

    // 3. 光学光圈止口与冰蓝/青灰折射色散细环 (d ≈ -0.001)
    float gapFill = smoothstep(-0.026, -0.006, d)
      * (1.0 - smoothstep(0.004, 0.022, d)) * solidOpacity;
    outCol.rgb = max(outCol.rgb, rimEdgeCol * 0.56 * gapFill);

    float stopZone = exp(-pow((d + 0.001) / 0.015, 2.0)) * clamp(inten, 0.0, 1.25);
    vec3 coolGlass = vec3(
      rimEdgeCol.r * 0.60 + 0.032,
      rimEdgeCol.g * 0.65 + 0.038,
      rimEdgeCol.b * 0.78 + 0.058
    );
    if (abs(hueRad) > 0.001) {
      coolGlass = hueShift(clamp(coolGlass, 0.0, 1.0), hueRad);
    }
    outCol.rgb = mix(outCol.rgb, clamp(coolGlass, 0.0, 1.0), clamp(stopZone * 0.80, 0.0, 0.86));

    // 4. 弯曲玻璃斜边内反光环（随周边真实画面明暗自适应：亮墙呈暖光玻璃唇边，暗前景呈哑光黑棕镜筒倒角）
    float bevelEnv = smoothstep(-0.004, 0.013, d) * (1.0 - smoothstep(0.020, 0.056, d));
    vec3 bevelScene = rimEdgeCol * vec3(0.80, 0.71, 0.62) * shimmer;
    float satinPeak = exp(-pow((d - 0.019) / 0.017, 2.0));
    vec3 satinSpec = vec3(0.185, 0.132, 0.150) * (0.55 + 0.50 * satinPeak);
    if (abs(hueRad) > 0.001) {
      satinSpec = hueShift(satinSpec, hueRad * 0.4);
    }
    vec3 bevelCol = bevelScene * 0.82 + satinSpec * (1.0 - 0.55 * edgeLuma);
    float bevelMix = clamp(bevelEnv * clamp(inten, 0.0, 1.2), 0.0, 0.96);
    outCol.rgb = mix(outCol.rgb, clamp(bevelCol, 0.0, 1.0), bevelMix);

    // 5. 柔焦暗调哑光物理镜筒外框（d > +0.024 渐进过渡至深暗炭棕黑）
    float housingMask = smoothstep(0.024, 0.064, d) * solidOpacity;
    if (uTransparent == 1) {
      float outerAlpha = 1.0 - smoothstep(0.020, 0.056, d);
      outCol.a = clamp(max(outCol.a, max(stopZone * 0.85, bevelMix) * outerAlpha), 0.0, 1.0);
      outCol.rgb *= outerAlpha;
    } else {
      float cornerFalloff = 1.0 - 0.44 * smoothstep(0.06, 0.44, d);
      vec3 barrelTint = vec3(0.112, 0.076, 0.092);
      if (abs(hueRad) > 0.001) {
        barrelTint = hueShift(barrelTint, hueRad * 0.35);
      }
      vec3 barrelCol = (barrelTint + rimEdgeCol * 0.038) * cornerFalloff;
      barrelCol += vec3(0.045, 0.030, 0.034) * exp(-pow((d - 0.044) / 0.020, 2.0));
      outCol.rgb = mix(outCol.rgb, clamp(barrelCol, 0.0, 1.0), housingMask);
    }
    return outCol;
  }

  return outCol;
}

void main() {
  // 1. 计算前景条带在输出画布中的居中区域（匹配 obs-fisheye 布局并叠加 CircleScale 倍率）
  float stripW = 1.0;
  float stripH = 1.0;
  if (uSrcAspect < uCanvasAspect) {
    stripH = 1.0;
    stripW = uSrcAspect / uCanvasAspect;
  } else {
    stripW = 1.0;
    stripH = uCanvasAspect / uSrcAspect;
  }
  stripW *= uCircleScale;
  stripH *= uCircleScale;

  vec2 rel = (vUv - 0.5) / vec2(stripW, stripH) + 0.5;
  bool inStrip = (rel.x >= 0.0 && rel.x <= 1.0 && rel.y >= 0.0 && rel.y <= 1.0);

  vec2 p = (rel - 0.5) * vec2(2.0, 2.0 / uSrcAspect);
  float r = length(p);
  float R = min(1.0, 1.0 / uSrcAspect) * uCircleR;
  float t = r / R;

  bool compareActive = (uCompareSplit >= 0.005 && uCompareSplit <= 0.995);
  bool isCompareOriginalSide = (compareActive && vUv.x < uCompareSplit);
  vec4 outColor;

  if (isCompareOriginalSide) {
    if (!inStrip) {
      if (uTransparent == 1) {
        outColor = vec4(0.0, 0.0, 0.0, 0.0);
      } else {
        outColor = vec4(computeUnblurredSideBackground(vUv), 1.0);
      }
    } else {
      vec3 undistorted = texture(uSrcTex, sampleCroppedUv(rel)).rgb;
      undistorted = applyColorGrade(undistorted);
      outColor = vec4(undistorted, 1.0);
    }
  } else if (!inStrip) {
    vec3 bgCol = computeBackground(vUv);
    if (uTransparent == 1) {
      outColor = vec4(0.0, 0.0, 0.0, 0.0);
    } else {
      outColor = vec4(bgCol, 1.0);
    }
  } else {
    // 2. 在前景区域内执行与 obs-fisheye/fisheye-circle.shader 完全一致的指数径向鱼眼映射
    float tt = clamp(t, 0.0, 1.0);
    float S = tt;
    if (uFisheye > 0.001) {
      S = (exp(uFisheye * tt) - 1.0) / (exp(uFisheye) - 1.0);
    }
    S = S / max(uZoom, 0.05);

    vec2 dir = p / max(r, 0.00001);
    vec2 suv = 0.5 + dir * S * 0.5;

    vec4 col = texture(uSrcTex, sampleCroppedUv(suv));

    if (uEdgeBlur > 0.001) {
      float ba = uEdgeBlur * smoothstep(0.50, 1.0, tt) * 0.02;
      col += texture(uSrcTex, sampleCroppedUv(suv + dir * ba));
      col += texture(uSrcTex, sampleCroppedUv(suv - dir * ba));
      col *= 0.3333333;
    }

    float effChroma = uChroma;
    if (uRimStyle == 1 && uRimIntensity > 0.001) {
      effChroma += 0.24 * clamp(uRimIntensity, 0.0, 1.2) * smoothstep(0.76, 1.0, tt);
    } else if (uRimStyle == 8 && uRimIntensity > 0.001) {
      effChroma += 0.18 * clamp(uRimIntensity, 0.0, 1.2) * smoothstep(0.84, 1.0, tt);
    }
    if (effChroma > 0.001) {
      vec2 off = dir * tt * tt * 0.012 * effChroma;
      col.r = texture(uSrcTex, sampleCroppedUv(suv + off)).r;
      col.b = texture(uSrcTex, sampleCroppedUv(suv - off)).b;
    }

    col.rgb = applyColorGrade(col.rgb);

    // 中心暗角与镜筒黑边压暗
    col.rgb *= 1.0 - uVignette * pow(tt, 4.0);
    col.rgb *= 1.0 - uRimDark * smoothstep(0.90, 1.0, tt);

    // 圆周抗锯齿羽化与圆外合成：
    // 经典模糊模式 (uSidesMode == 0) 下 9:16 条带内圆外区域保持纯黑以确保原版一致；
    // 纯白画廊 / 自定义色 / 流光晕染 / 赛博暗格模式下则无缝叠加至背景之上，无黑框边界。
    float mask = 1.0 - smoothstep(1.0 - max(uFeather, 0.0005), 1.0, t);

    if (uTransparent == 1) {
      outColor = vec4(col.rgb * mask, mask);
    } else if (uSidesMode >= 2) {
      vec3 bgCol = computeBackground(vUv);
      outColor = vec4(mix(bgCol, col.rgb, mask), 1.0);
    } else {
      outColor = vec4(col.rgb * mask, 1.0);
    }
  }

  // 镜圈边缘创意特效（彩虹棱镜 / 铸铁井盖 / 金属镜筒 / 赛博流光 / 胶片漏光 / 冰晶霜华 / 战术目镜 / 实体猫眼）
  if (!isCompareOriginalSide && uRimStyle > 0 && (uRimStyle != 8 || inStrip)) {
    float ang = atan(p.y, p.x);
    vec3 rimEdgeCol = vec3(0.0);
    if (uRimStyle == 8) {
      vec2 dirEdge = p / max(r, 0.00001);
      float sEdge = 0.90;
      if (uFisheye > 0.001) {
        sEdge = (exp(uFisheye * 0.90) - 1.0) / (exp(uFisheye) - 1.0);
      }
      sEdge = sEdge / max(uZoom, 0.05);
      vec2 tanDir = vec2(-dirEdge.y, dirEdge.x);
      vec2 eUv = 0.5 + dirEdge * sEdge * 0.5;
      // 结合 1/4 分辨率模糊纹理与切向 3 抽头柔化，确保玻璃斜边内反光丝滑无重影
      rimEdgeCol = sampleCroppedBlurredEdge(eUv) * 0.46
        + sampleCroppedBlurredEdge(eUv + tanDir * 0.022) * 0.27
        + sampleCroppedBlurredEdge(eUv - tanDir * 0.022) * 0.27;
      rimEdgeCol *= 1.0 - uVignette * 0.55;
    }
    outColor = applyRimStyle(outColor, p, t, ang, rimEdgeCol);
  }

  // 圆镜边缘光学玻璃/流光光环（仅作用于鱼眼渲染一侧）
  if (!isCompareOriginalSide && uRimGlow > 0.001) {
    float rimCore = smoothstep(0.945, 0.985, t) * (1.0 - smoothstep(0.985, 1.012, t));
    float rimAura = smoothstep(0.915, 0.982, t) * (1.0 - smoothstep(0.985, 1.036, t));
    float rimProfile = rimCore * 0.72 + rimAura * 0.38;
    vec3 rimTint = clamp(mix(vec3(0.75, 0.88, 1.0), resolveAccentColor() + vec3(0.25), 0.55), 0.0, 1.0);
    vec3 rimAdd = rimTint * rimProfile * uRimGlow * 0.65;
    outColor.rgb = clamp(outColor.rgb + rimAdd, 0.0, 1.0);
    if (uTransparent == 1) {
      outColor.a = clamp(max(outColor.a, rimProfile * uRimGlow * 0.78), 0.0, 1.0);
    }
  }

  if (compareActive) {
    float splitDist = abs(vUv.x - uCompareSplit);
    float glow = smoothstep(0.005, 0.0, splitDist) * 0.22;
    outColor.rgb = clamp(outColor.rgb + vec3(0.92, 0.92, 0.94) * glow, 0.0, 1.0);
    if (splitDist < 0.0014) {
      float coreWeight = 1.0 - (splitDist / 0.0014) * 0.2;
      outColor.rgb = mix(outColor.rgb, vec3(0.96, 0.96, 0.97), 0.88 * coreWeight);
      outColor.a = 1.0;
    }
  }

  fragColor = outColor;
}
`;

/**
 * 阶段 3：GPU 侧 RGBA -> NV12 双平面高精度打包着色器（支持 Rec.709 / Rec.601 与 Limited / Full 动态范围）。
 * 目标 FBO 尺寸：宽 = CanvasWidth / 4，高 = CanvasHeight * 1.5（RGBA8）。
 * - 使用整数 texelFetch 零子像素插值模糊地按 DirectShow 自上而下行序读取合成帧；
 * - 行 [0 .. H-1]：每个 RGBA8 像素打包 4 个水平 Y 亮度字节 (Y0, Y1, Y2, Y3)；
 * - 行 [H .. H*1.5-1]：每个 RGBA8 像素打包 2 组 2×2 均值下采样交错 UV 色度对 (U0, V0, U1, V1)。
 */
export const RGBA_TO_NV12_PACK_FRAG_GLSL300 = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform sampler2D uCompositeTex;
uniform vec2 uCanvasSize; // 输出画布尺寸 (W, H)，要求 W 为 4 的倍数、H 为 2 的倍数
uniform int uColorSpace;  // 0 = Rec.709 (高清直播标准), 1 = Rec.601
uniform int uColorRange;  // 0 = Partial Limited (16-235), 1 = Full (0-255)

float rgbToY(vec3 rgb) {
  if (uColorSpace == 1) {
    if (uColorRange == 1) {
      return clamp(0.299000 * rgb.r + 0.587000 * rgb.g + 0.114000 * rgb.b, 0.0, 1.0);
    }
    return clamp((0.256788 * rgb.r + 0.504129 * rgb.g + 0.097906 * rgb.b) + (16.0 / 255.0), 16.0 / 255.0, 235.0 / 255.0);
  }
  if (uColorRange == 1) {
    return clamp(0.212600 * rgb.r + 0.715200 * rgb.g + 0.072200 * rgb.b, 0.0, 1.0);
  }
  return clamp((0.182586 * rgb.r + 0.614231 * rgb.g + 0.062007 * rgb.b) + (16.0 / 255.0), 16.0 / 255.0, 235.0 / 255.0);
}

vec2 rgbToUV(vec3 rgb) {
  if (uColorSpace == 1) {
    if (uColorRange == 1) {
      float u = (-0.168736 * rgb.r - 0.331264 * rgb.g + 0.500000 * rgb.b) + (128.0 / 255.0);
      float v = ( 0.500000 * rgb.r - 0.418688 * rgb.g - 0.081312 * rgb.b) + (128.0 / 255.0);
      return clamp(vec2(u, v), vec2(0.0), vec2(1.0));
    }
    float u = (-0.148223 * rgb.r - 0.290993 * rgb.g + 0.439216 * rgb.b) + (128.0 / 255.0);
    float v = ( 0.439216 * rgb.r - 0.367788 * rgb.g - 0.071427 * rgb.b) + (128.0 / 255.0);
    return clamp(vec2(u, v), vec2(16.0 / 255.0), vec2(240.0 / 255.0));
  }
  if (uColorRange == 1) {
    float u = (-0.114572 * rgb.r - 0.385428 * rgb.g + 0.500000 * rgb.b) + (128.0 / 255.0);
    float v = ( 0.500000 * rgb.r - 0.454153 * rgb.g - 0.045847 * rgb.b) + (128.0 / 255.0);
    return clamp(vec2(u, v), vec2(0.0), vec2(1.0));
  }
  float u = (-0.100644 * rgb.r - 0.338572 * rgb.g + 0.439216 * rgb.b) + (128.0 / 255.0);
  float v = ( 0.439216 * rgb.r - 0.398942 * rgb.g - 0.040274 * rgb.b) + (128.0 / 255.0);
  return clamp(vec2(u, v), vec2(16.0 / 255.0), vec2(240.0 / 255.0));
}

// 整数像素精确自上而下采样（第 0 行对应视觉顶部），完全消除浮点 UV 采样误差与二次柔化
vec3 fetchTopDown(int x, int topDownRow, int maxX, int maxY) {
  int cx = clamp(x, 0, maxX);
  int cy = clamp(maxY - topDownRow, 0, maxY);
  return texelFetch(uCompositeTex, ivec2(cx, cy), 0).rgb;
}

void main() {
  int outX = int(gl_FragCoord.x);
  int outY = int(gl_FragCoord.y);
  int baseX = outX * 4;
  int W = int(uCanvasSize.x + 0.5);
  int H = int(uCanvasSize.y + 0.5);
  int maxX = W - 1;
  int maxY = H - 1;

  if (outY < H) {
    // Y 亮度平面行
    float y0 = rgbToY(fetchTopDown(baseX + 0, outY, maxX, maxY));
    float y1 = rgbToY(fetchTopDown(baseX + 1, outY, maxX, maxY));
    float y2 = rgbToY(fetchTopDown(baseX + 2, outY, maxX, maxY));
    float y3 = rgbToY(fetchTopDown(baseX + 3, outY, maxX, maxY));
    fragColor = vec4(y0, y1, y2, y3);
  } else {
    // UV 交错色度平面行（2×2 色度均值下采样）
    int uvRow = (outY - H) * 2;
    vec3 c0 = 0.25 * (
      fetchTopDown(baseX + 0, uvRow, maxX, maxY) +
      fetchTopDown(baseX + 1, uvRow, maxX, maxY) +
      fetchTopDown(baseX + 0, uvRow + 1, maxX, maxY) +
      fetchTopDown(baseX + 1, uvRow + 1, maxX, maxY)
    );
    vec3 c1 = 0.25 * (
      fetchTopDown(baseX + 2, uvRow, maxX, maxY) +
      fetchTopDown(baseX + 3, uvRow, maxX, maxY) +
      fetchTopDown(baseX + 2, uvRow + 1, maxX, maxY) +
      fetchTopDown(baseX + 3, uvRow + 1, maxX, maxY)
    );
    vec2 uv0 = rgbToUV(c0);
    vec2 uv1 = rgbToUV(c1);
    fragColor = vec4(uv0.x, uv0.y, uv1.x, uv1.y);
  }
}
`;

/**
 * 阶段 2.5：AMD FidelityFX CAS（Contrast Adaptive Sharpening）GPU 对比度自适应清晰度增强着色器。
 * 专门弥补鱼眼中心光学放大（~2.4x）与 OBS Virtual Camera NV12 4:2:0 色度下采样导致的细节柔化：
 * - 在低中对比度纹理区（睫毛、发丝、肤质、文字）精准提锐；
 * - 在高对比度硬边处自动收敛权重，彻底避免传统锐化的白边光晕与暗部噪点放大；
 * - 严格位于鱼眼合成阶段之后，零改动任何鱼眼畸变/暗角/羽化数学公式。
 */
export const CAS_SHARPEN_FRAG_GLSL300 = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uTexSize;
uniform float uSharpness;    // 0.0 (关闭) .. 1.0 (高清晰度)
uniform float uCompareSplit; // > 0 时仅对右侧鱼眼画面施加清晰度增强，保持左侧原画基准

vec3 fetchClamp(ivec2 p, ivec2 maxCoord) {
  return texelFetch(uTex, clamp(p, ivec2(0), maxCoord), 0).rgb;
}

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  ivec2 maxCoord = ivec2(uTexSize + 0.5) - ivec2(1);
  vec4 centerSample = texelFetch(uTex, clamp(coord, ivec2(0), maxCoord), 0);

  float s = clamp(uSharpness, 0.0, 1.0);
  if (s <= 0.001) {
    fragColor = centerSample;
    return;
  }
  if (uCompareSplit >= 0.005 && uCompareSplit <= 0.995) {
    float normX = (float(coord.x) + 0.5) / max(uTexSize.x, 1.0);
    if (normX < uCompareSplit) {
      fragColor = centerSample;
      return;
    }
  }

  vec3 e = centerSample.rgb;
  vec3 b = fetchClamp(coord + ivec2( 0, -1), maxCoord);
  vec3 d = fetchClamp(coord + ivec2(-1,  0), maxCoord);
  vec3 f = fetchClamp(coord + ivec2( 1,  0), maxCoord);
  vec3 h = fetchClamp(coord + ivec2( 0,  1), maxCoord);

  vec3 mnRGB = min(min(min(d, e), min(f, b)), h);
  vec3 mxRGB = max(max(max(d, e), max(f, b)), h);

  vec3 rcpMx = 1.0 / max(mxRGB, vec3(1e-4));
  vec3 amp = clamp(min(mnRGB, 1.0 - mxRGB) * rcpMx, 0.0, 1.0);
  amp = sqrt(amp);

  float peak = -1.0 / mix(8.0, 5.0, s);
  vec3 w = amp * peak * s;
  vec3 rcpW = 1.0 / (1.0 + 4.0 * w);
  vec3 outRgb = clamp(((b + d + f + h) * w + e) * rcpW, 0.0, 1.0);

  fragColor = vec4(outRgb, centerSample.a);
}
`;
