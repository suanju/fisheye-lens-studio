package shader

import (
	"fmt"
	"math"
	"strings"

	"fisheye_lens/internal/model"
)

func fmt4(v float64) string {
	rounded := math.Round(v*10000) / 10000
	s := fmt.Sprintf("%.4f", rounded)
	s = strings.TrimRight(s, "0")
	if strings.HasSuffix(s, ".") {
		s += "0"
	}
	return s
}

func normalizeRotateDeg(deg int) int {
	norm := ((deg % 360) + 360) % 360
	switch norm {
	case 90, 180, 270:
		return norm
	default:
		return 0
	}
}

func rimStyleToCode(style string) (int, string) {
	switch strings.ToLower(strings.TrimSpace(style)) {
	case "rainbow":
		return 1, "棱镜彩虹 (Optical Prism Rainbow)"
	case "manhole":
		return 2, "铸铁井盖 (Cast-Iron Manhole Cover)"
	case "lensbarrel":
		return 3, "金属镜筒 (Precision Lens Barrel)"
	case "neon":
		return 4, "赛博流光 (Cyber Dual-Tone Neon)"
	case "filmburn":
		return 5, "胶片漏光 (Analog Film Light-Leak)"
	case "frost":
		return 6, "冰晶霜华 (Frosted Crystal Ice)"
	case "radar":
		return 7, "战术目镜 (Tactical Scope Reticle)"
	case "cateye":
		return 8, "实体猫眼 (Physical Clip-On Fisheye)"
	default:
		return 0, "经典黑边 (Classic)"
	}
}

func appendHLSLCommonHelpers(lines []string, needNoise bool) []string {
	lines = append(lines,
		"",
		"#define PI  3.14159265359",
		"#define TAU 6.28318530718",
		"",
		"float3 hueShift(float3 col, float angleRad)",
		"{",
		"    float3 k = float3(0.577350269, 0.577350269, 0.577350269);",
		"    float c = cos(angleRad);",
		"    float s = sin(angleRad);",
		"    return saturate(col * c + cross(k, col) * s + k * dot(k, col) * (1.0 - c));",
		"}",
	)
	if needNoise {
		lines = append(lines,
			"",
			"float hash21(float2 p)",
			"{",
			"    p = frac(p * float2(123.34, 456.21));",
			"    p += dot(p, p + 45.32);",
			"    return frac(p.x * p.y);",
			"}",
			"",
			"float noise2(float2 p)",
			"{",
			"    float2 i = floor(p);",
			"    float2 f = frac(p);",
			"    float2 u = f * f * (3.0 - 2.0 * f);",
			"    float a = hash21(i);",
			"    float b = hash21(i + float2(1.0, 0.0));",
			"    float c = hash21(i + float2(0.0, 1.0));",
			"    float d = hash21(i + float2(1.0, 1.0));",
			"    return lerp(lerp(a, b, u.x), lerp(c, d, u.x), u.y);",
			"}",
			"",
			"float fbm2(float2 p)",
			"{",
			"    float v = 0.0;",
			"    float amp = 0.5;",
			"    for (int i = 0; i < 3; i++) {",
			"        v += amp * noise2(p);",
			"        p = p * 2.03 + float2(17.13, 31.71);",
			"        amp *= 0.5;",
			"    }",
			"    return v;",
			"}",
		)
	}
	return lines
}

func appendHLSLRimStyleHelper(lines []string, styleCode int) []string {
	switch styleCode {
	case 1:
		lines = appendHLSLCommonHelpers(lines, false)
		lines = append(lines,
			"",
			"float3 spectralColor(float u)",
			"{",
			"    float3 c0 = float3(0.92, 0.08, 0.04);",
			"    float3 c1 = float3(1.00, 0.42, 0.04);",
			"    float3 c2 = float3(1.00, 0.86, 0.12);",
			"    float3 c3 = float3(0.14, 0.85, 0.36);",
			"    float3 c4 = float3(0.05, 0.68, 0.98);",
			"    float3 c5 = float3(0.15, 0.30, 0.98);",
			"    float3 c6 = float3(0.48, 0.11, 0.84);",
			"    float3 col = lerp(c0, c1, smoothstep(0.00, 0.22, u));",
			"    col = lerp(col, c2, smoothstep(0.22, 0.40, u));",
			"    col = lerp(col, c3, smoothstep(0.40, 0.56, u));",
			"    col = lerp(col, c4, smoothstep(0.56, 0.73, u));",
			"    col = lerp(col, c5, smoothstep(0.73, 0.87, u));",
			"    col = lerp(col, c6, smoothstep(0.87, 1.00, u));",
			"    return col;",
			"}",
			"",
			"float4 applyRimStyle(float4 baseOut, float2 pm, float t, float ang)",
			"{",
			"    float inten = clamp(RIM_INTENSITY, 0.0, 1.5);",
			"    float w = clamp(RIM_WIDTH, 0.35, 1.85);",
			"    float hueRad = RIM_HUE * 0.01745329252;",
			"    float phase = elapsed_time * RIM_SPEED;",
			"    float4 outCol = baseOut;",
			"    float bandHalf = 0.084 * w;",
			"    float centerT = 0.992;",
			"    float u = saturate((t - (centerT - bandHalf)) / max(2.0 * bandHalf, 0.001));",
			"    float inBand = step(centerT - bandHalf, t) * step(t, centerT + bandHalf);",
			"    float env = pow(sin(u * PI), 1.32) * inBand;",
			"    float warmBoost = exp(-pow((u - 0.26) / 0.21, 2.0)) * 0.28 * inBand;",
			"    float coolBoost = exp(-pow((u - 0.76) / 0.22, 2.0)) * 0.26 * inBand;",
			"    float profile = clamp(env * 0.92 + warmBoost + coolBoost, 0.0, 1.25);",
			"    float caustic = 0.85 + 0.15 * cos(ang * 2.0 - phase * 1.15 + 0.55) + 0.07 * sin(ang * 3.0 + phase * 0.85);",
			"    float specShift = (RIM_SPEED > 0.001) ? sin(ang - phase * 0.85) * 0.16 : 0.0;",
			"    float3 prism = spectralColor(u);",
			"    if (abs(hueRad + specShift) > 0.001) { prism = hueShift(prism, hueRad + specShift); }",
			"    float meniscus = exp(-pow((t - 0.986) / (0.012 * w), 2.0)) * 0.24;",
			"    float3 prismGlow = (prism * profile * caustic * 0.98 + lerp(prism, float3(1.0, 1.0, 1.0), 0.38) * meniscus) * inten;",
			"    float darkBacking = smoothstep(centerT - bandHalf * 0.85, centerT, t) * (1.0 - smoothstep(centerT + bandHalf * 0.35, centerT + bandHalf * 1.15, t));",
			"    outCol.rgb *= 1.0 - 0.44 * darkBacking * saturate(inten);",
			"    float3 screenRes = 1.0 - (1.0 - saturate(outCol.rgb)) * (1.0 - saturate(prismGlow));",
			"    outCol.rgb = saturate(lerp(screenRes, outCol.rgb + prismGlow * 0.92, 0.35));",
			"    if (TRANSPARENT == 1) { outCol.a = saturate(max(outCol.a, (profile * 0.92 + meniscus) * saturate(inten))); }",
			"    return outCol;",
			"}",
		)
	case 2:
		lines = appendHLSLCommonHelpers(lines, true)
		lines = append(lines,
			"",
			"float manholeHeight(float u, float a, float w, out float slotMask)",
			"{",
			"    slotMask = 0.0;",
			"    float h = 0.24;",
			"    float innerLip = smoothstep(0.00, 0.045, u) * (1.0 - smoothstep(0.11, 0.16, u));",
			"    h = max(h, 0.24 + 0.62 * innerLip);",
			"    float midRing = smoothstep(0.455, 0.485, u) * (1.0 - smoothstep(0.515, 0.545, u));",
			"    h = max(h, 0.24 + 0.54 * midRing);",
			"    float fInner = frac(a * 28.0 / TAU);",
			"    float lugA = smoothstep(0.14, 0.24, fInner) * (1.0 - smoothstep(0.76, 0.86, fInner));",
			"    float bandInner = smoothstep(0.22, 0.255, u) * (1.0 - smoothstep(0.425, 0.455, u));",
			"    h = max(h, 0.24 + 0.56 * lugA * bandInner);",
			"    float fOuter = frac(a * 28.0 / TAU + 0.5);",
			"    float lugB = smoothstep(0.14, 0.24, fOuter) * (1.0 - smoothstep(0.76, 0.86, fOuter));",
			"    float bandOuter = smoothstep(0.545, 0.575, u) * (1.0 - smoothstep(0.745, 0.78, u));",
			"    h = max(h, 0.24 + 0.58 * lugB * bandOuter);",
			"    float stud = pow(max(0.0, sin(a * 56.0) * sin(u * 66.0)), 2.0);",
			"    float treadZone = smoothstep(0.20, 0.24, u) * (1.0 - smoothstep(0.76, 0.80, u));",
			"    h += 0.08 * stud * treadZone * (1.0 - max(lugA * bandInner, lugB * bandOuter));",
			"    float outerLip = smoothstep(0.815, 0.855, u) * (1.0 - smoothstep(0.955, 1.00, u));",
			"    h = max(h, 0.24 + 0.60 * outerLip);",
			"    float aKey = abs(frac(a / PI + 0.5) - 0.5) * PI;",
			"    float2 keyD = float2((u - 0.50) / 0.165, aKey / (0.062 * clamp(w, 0.7, 1.4)));",
			"    float keyDist = length(keyD);",
			"    float keyRim = smoothstep(1.38, 1.12, keyDist) * smoothstep(0.86, 1.02, keyDist);",
			"    h = max(h, 0.24 + 0.64 * keyRim);",
			"    float keyHole = 1.0 - smoothstep(0.78, 0.96, keyDist);",
			"    if (keyHole > 0.001) { h = lerp(h, 0.03, keyHole); slotMask = max(slotMask, keyHole); }",
			"    float aBolt = abs(frac(a / (PI * 0.5)) - 0.5) * (PI * 0.5);",
			"    float2 boltD = float2((u - 0.50) / 0.15, aBolt / (0.048 * clamp(w, 0.7, 1.4)));",
			"    float boltDist = length(boltD);",
			"    float boltWell = 1.0 - smoothstep(0.86, 1.05, boltDist);",
			"    float boltCap = 1.0 - smoothstep(0.46, 0.66, boltDist);",
			"    if (boltWell > 0.001) {",
			"        h = lerp(h, 0.14, boltWell);",
			"        h = lerp(h, 0.92, boltCap);",
			"        slotMask = max(slotMask, boltWell * (1.0 - boltCap) * 0.65);",
			"    }",
			"    return saturate(h);",
			"}",
			"",
			"float4 applyRimStyle(float4 baseOut, float2 pm, float t, float ang)",
			"{",
			"    float inten = clamp(RIM_INTENSITY, 0.0, 1.5);",
			"    float w = clamp(RIM_WIDTH, 0.35, 1.85);",
			"    float hueRad = RIM_HUE * 0.01745329252;",
			"    float phase = elapsed_time * RIM_SPEED;",
			"    float4 outCol = baseOut;",
			"    float innerR = 0.915 - 0.030 * (w - 1.0);",
			"    float bezelThick = 0.195 * w;",
			"    float outerR = innerR + bezelThick;",
			"    float solidOpacity = smoothstep(0.0, 0.25, inten);",
			"    float innerShadow = smoothstep(innerR - 0.095 * w, innerR + 0.004, t) * (1.0 - smoothstep(innerR, innerR + 0.012, t));",
			"    float dirBias = 0.78 + 0.22 * dot(float2(cos(ang), sin(ang)), normalize(float2(-0.55, 0.65)));",
			"    outCol.rgb *= 1.0 - 0.72 * innerShadow * dirBias * solidOpacity;",
			"    float outerShadow = smoothstep(outerR - 0.006, outerR + 0.004, t) * (1.0 - smoothstep(outerR + 0.004, outerR + 0.068 * w, t));",
			"    outCol.rgb *= 1.0 - 0.62 * outerShadow * solidOpacity;",
			"    float bezelMask = smoothstep(innerR - 0.005, innerR + 0.005, t) * (1.0 - smoothstep(outerR - 0.006, outerR + 0.005, t));",
			"    if (bezelMask > 0.001) {",
			"        float u = saturate((t - innerR) / max(bezelThick, 0.001));",
			"        float aRot = ang + phase * 0.16;",
			"        float slot0 = 0.0; float slotTmp = 0.0;",
			"        float h0 = manholeHeight(u, aRot, w, slot0);",
			"        float epsU = 0.008; float epsA = 0.007 / max(t, 0.25);",
			"        float hu = manholeHeight(saturate(u + epsU), aRot, w, slotTmp);",
			"        float ha = manholeHeight(u, aRot + epsA, w, slotTmp);",
			"        float2 rDir = float2(cos(ang), sin(ang));",
			"        float2 tDir = float2(-sin(ang), cos(ang));",
			"        float reliefStrength = 0.24 * (0.72 + 0.40 * inten);",
			"        float2 gradXY = rDir * ((hu - h0) / epsU) * reliefStrength + tDir * ((ha - h0) / epsA) * (reliefStrength * 0.36);",
			"        float3 N = normalize(float3(-gradXY.x, -gradXY.y, 1.0));",
			"        float3 L1 = normalize(float3(-0.52, 0.64, 0.56));",
			"        float3 L2 = normalize(float3(0.58, -0.46, 0.40));",
			"        float3 H1 = normalize(L1 + float3(0.0, 0.0, 1.0));",
			"        float diff1 = max(dot(N, L1), 0.0);",
			"        float diff2 = max(dot(N, L2), 0.0);",
			"        float wearPolished = smoothstep(0.58, 0.90, h0);",
			"        float spec = pow(max(dot(N, H1), 0.0), 22.0) * (0.24 + 0.72 * wearPolished);",
			"        float grain = fbm2(pm * 34.0);",
			"        float rustNoise = fbm2(pm * 6.8 + float2(4.2, 1.9));",
			"        float rustMask = smoothstep(0.35, 0.74, rustNoise) * (1.0 - 0.56 * wearPolished);",
			"        float3 ironBase = lerp(float3(0.13, 0.14, 0.16), float3(0.30, 0.32, 0.35), grain * 0.65 + wearPolished * 0.52);",
			"        float3 rustBase = lerp(float3(0.38, 0.18, 0.08), float3(0.58, 0.30, 0.13), grain);",
			"        if (abs(hueRad) > 0.001) {",
			"            rustBase = hueShift(rustBase, hueRad);",
			"            ironBase = lerp(ironBase, hueShift(ironBase + float3(0.03, 0.015, 0.0), hueRad * 0.65), 0.42);",
			"        }",
			"        float3 albedo = lerp(ironBase, rustBase, rustMask * saturate(0.50 + inten * 0.38));",
			"        albedo *= 1.0 - 0.88 * slot0;",
			"        float ao = 0.42 + 0.58 * h0;",
			"        float3 litIron = albedo * (0.24 + 0.92 * diff1 + 0.25 * diff2) * ao + float3(0.86, 0.90, 0.95) * spec * (0.50 + 0.35 * inten) * (1.0 - slot0);",
			"        outCol.rgb = lerp(outCol.rgb, saturate(litIron), bezelMask * solidOpacity);",
			"        if (TRANSPARENT == 1) { outCol.a = saturate(max(outCol.a, bezelMask * solidOpacity)); }",
			"    }",
			"    return outCol;",
			"}",
		)
	case 3:
		lines = appendHLSLCommonHelpers(lines, false)
		lines = append(lines,
			"",
			"float4 applyRimStyle(float4 baseOut, float2 pm, float t, float ang)",
			"{",
			"    float inten = clamp(RIM_INTENSITY, 0.0, 1.5);",
			"    float w = clamp(RIM_WIDTH, 0.35, 1.85);",
			"    float hueRad = RIM_HUE * 0.01745329252;",
			"    float phase = elapsed_time * RIM_SPEED;",
			"    float4 outCol = baseOut;",
			"    float innerR = 0.924 - 0.024 * (w - 1.0);",
			"    float bezelThick = 0.176 * w;",
			"    float outerR = innerR + bezelThick;",
			"    float solidOpacity = smoothstep(0.0, 0.25, inten);",
			"    float coatArc = smoothstep(0.25, 0.96, dot(float2(cos(ang), sin(ang)), normalize(float2(-0.62, 0.78))));",
			"    float coatBand = smoothstep(innerR - 0.085 * w, innerR - 0.015 * w, t) * (1.0 - smoothstep(innerR - 0.012 * w, innerR + 0.006, t));",
			"    float3 coatCol = lerp(float3(0.10, 0.84, 0.62), float3(0.68, 0.24, 0.88), smoothstep(innerR - 0.08 * w, innerR, t));",
			"    if (abs(hueRad) > 0.001) { coatCol = hueShift(coatCol, hueRad); }",
			"    outCol.rgb = saturate(outCol.rgb + coatCol * coatArc * coatBand * 0.32 * inten);",
			"    float outerShadow = smoothstep(outerR - 0.005, outerR + 0.004, t) * (1.0 - smoothstep(outerR + 0.004, outerR + 0.055 * w, t));",
			"    outCol.rgb *= 1.0 - 0.55 * outerShadow * solidOpacity;",
			"    float bezelMask = smoothstep(innerR - 0.004, innerR + 0.004, t) * (1.0 - smoothstep(outerR - 0.005, outerR + 0.004, t));",
			"    if (bezelMask > 0.001) {",
			"        float u = saturate((t - innerR) / max(bezelThick, 0.001));",
			"        float aRot = ang + phase * 0.14;",
			"        float aniso = 0.5 + 0.5 * cos(2.0 * (ang - 0.68));",
			"        float lathe = 0.5 + 0.5 * sin(u * 140.0);",
			"        float3 metal = float3(0.065, 0.068, 0.076) + float3(0.13, 0.135, 0.15) * pow(aniso, 2.2) * (0.72 + 0.28 * lathe);",
			"        float innerChamfer = exp(-pow((u - 0.045) / 0.022, 2.0));",
			"        metal += float3(0.46, 0.48, 0.52) * innerChamfer * (0.45 + 0.55 * aniso);",
			"        float accentRing = smoothstep(0.185, 0.205, u) * (1.0 - smoothstep(0.245, 0.265, u));",
			"        float3 ringColor = float3(0.84, 0.18, 0.16);",
			"        if (abs(hueRad) > 0.001) { ringColor = hueShift(ringColor, hueRad); }",
			"        metal = lerp(metal, ringColor * (0.70 + 0.55 * aniso) * clamp(0.75 + inten * 0.35, 0.5, 1.35), accentRing);",
			"        float tickBand = smoothstep(0.32, 0.34, u) * (1.0 - smoothstep(0.47, 0.49, u));",
			"        float majTick = smoothstep(0.955, 0.992, cos(aRot * 12.0));",
			"        float minTick = smoothstep(0.965, 0.995, cos(aRot * 36.0)) * smoothstep(0.38, 0.40, u);",
			"        metal = lerp(metal, float3(0.76, 0.78, 0.82), saturate(majTick + minTick * 0.65) * tickBand * 0.72);",
			"        float knurlBand = smoothstep(0.55, 0.58, u) * (1.0 - smoothstep(0.88, 0.91, u));",
			"        float knurlSpec = pow(0.5 + 0.5 * cos(aRot * 96.0), 3.0) * (0.30 + 0.70 * aniso);",
			"        metal = lerp(metal, float3(0.055, 0.058, 0.064) + float3(0.24, 0.25, 0.28) * knurlSpec, knurlBand * 0.92);",
			"        float outerChamfer = exp(-pow((u - 0.95) / 0.025, 2.0));",
			"        metal += float3(0.28, 0.30, 0.34) * outerChamfer * (0.35 + 0.65 * aniso);",
			"        outCol.rgb = lerp(outCol.rgb, saturate(metal), bezelMask * solidOpacity);",
			"        if (TRANSPARENT == 1) { outCol.a = saturate(max(outCol.a, bezelMask * solidOpacity)); }",
			"    }",
			"    return outCol;",
			"}",
		)
	case 4:
		lines = appendHLSLCommonHelpers(lines, false)
		lines = append(lines,
			"",
			"float4 applyRimStyle(float4 baseOut, float2 pm, float t, float ang)",
			"{",
			"    float inten = clamp(RIM_INTENSITY, 0.0, 1.5);",
			"    float w = clamp(RIM_WIDTH, 0.35, 1.85);",
			"    float hueRad = RIM_HUE * 0.01745329252;",
			"    float phase = elapsed_time * RIM_SPEED;",
			"    float4 outCol = baseOut;",
			"    float core = exp(-pow((t - 0.988) / (0.013 * w), 2.0));",
			"    float midGlow = exp(-pow((t - 0.988) / (0.042 * w), 2.0));",
			"    float outerBloom = exp(-pow((t - 0.988) / (0.098 * w), 2.0));",
			"    float flow = 0.5 + 0.5 * sin(ang * 2.0 - phase * 1.85);",
			"    float3 cA = hueShift(float3(0.02, 0.88, 1.00), hueRad);",
			"    float3 cB = hueShift(float3(1.00, 0.14, 0.60), hueRad);",
			"    float3 neonCol = lerp(cA, cB, flow);",
			"    float arcR = 1.038 + 0.022 * (w - 1.0);",
			"    float arcRing = exp(-pow((t - arcR) / (0.008 * w), 2.0));",
			"    float arcSeg = frac((ang + phase * 0.75) / (TAU / 3.0));",
			"    float techArc = arcRing * smoothstep(0.06, 0.12, arcSeg) * (1.0 - smoothstep(0.54, 0.60, arcSeg)) * 0.78;",
			"    float darkBacking = exp(-pow((t - 0.988) / (0.055 * w), 2.0));",
			"    outCol.rgb *= 1.0 - 0.36 * darkBacking * saturate(inten);",
			"    float3 glow = (neonCol * (midGlow * 0.82 + outerBloom * 0.36 + techArc) + lerp(neonCol, float3(1.0, 1.0, 1.0), 0.72) * core * 0.95) * inten;",
			"    outCol.rgb = saturate(outCol.rgb + glow);",
			"    if (TRANSPARENT == 1) { outCol.a = saturate(max(outCol.a, (core + midGlow * 0.72 + techArc) * saturate(inten))); }",
			"    return outCol;",
			"}",
		)
	case 5:
		lines = appendHLSLCommonHelpers(lines, true)
		lines = append(lines,
			"",
			"float4 applyRimStyle(float4 baseOut, float2 pm, float t, float ang)",
			"{",
			"    float inten = clamp(RIM_INTENSITY, 0.0, 1.5);",
			"    float w = clamp(RIM_WIDTH, 0.35, 1.85);",
			"    float hueRad = RIM_HUE * 0.01745329252;",
			"    float phase = elapsed_time * RIM_SPEED;",
			"    float4 outCol = baseOut;",
			"    float2 angVec = float2(cos(ang), sin(ang));",
			"    float cloud = fbm2(angVec * 2.4 + float2(phase * 0.16, 1.35));",
			"    float lobe1 = pow(0.5 + 0.5 * cos(ang - 0.62 - phase * 0.32), 2.2);",
			"    float lobe2 = pow(0.5 + 0.5 * cos(ang + 2.38 + phase * 0.21), 2.8) * 0.78;",
			"    float leakAng = clamp(0.18 + lobe1 * 0.85 + lobe2 * 0.72, 0.0, 1.35) * (0.68 + 0.55 * cloud);",
			"    float innerReach = 0.76 - 0.07 * (w - 1.0) + (1.0 - saturate(leakAng)) * 0.14;",
			"    float bleed = smoothstep(innerReach, 0.975, t) * (1.0 - smoothstep(0.995, 1.085 + 0.05 * w, t));",
			"    float hotCore = smoothstep(0.90, 0.985, t) * (1.0 - smoothstep(0.995, 1.045 + 0.03 * w, t)) * leakAng;",
			"    float3 leakCol = lerp(float3(0.76, 0.08, 0.07), float3(1.00, 0.38, 0.06), smoothstep(0.18, 0.75, bleed * leakAng));",
			"    leakCol = lerp(leakCol, float3(1.00, 0.85, 0.38), saturate(hotCore * 0.72));",
			"    if (abs(hueRad) > 0.001) { leakCol = hueShift(leakCol, hueRad); }",
			"    float grain = (hash21(pm * 190.0 + float2(frac(phase * 0.37) * 13.0, 2.7)) - 0.5) * 0.09;",
			"    float3 addLeak = max(float3(0.0, 0.0, 0.0), (leakCol * (bleed * leakAng * 0.78 + hotCore * 0.36) + grain * bleed) * inten);",
			"    float3 screenLeak = 1.0 - (1.0 - saturate(outCol.rgb)) * (1.0 - saturate(addLeak));",
			"    outCol.rgb = saturate(lerp(screenLeak, outCol.rgb + addLeak * 0.85, 0.28));",
			"    if (TRANSPARENT == 1) { outCol.a = saturate(max(outCol.a, bleed * leakAng * saturate(inten))); }",
			"    return outCol;",
			"}",
		)
	case 6:
		lines = appendHLSLCommonHelpers(lines, true)
		lines = append(lines,
			"",
			"float4 applyRimStyle(float4 baseOut, float2 pm, float t, float ang)",
			"{",
			"    float inten = clamp(RIM_INTENSITY, 0.0, 1.5);",
			"    float w = clamp(RIM_WIDTH, 0.35, 1.85);",
			"    float hueRad = RIM_HUE * 0.01745329252;",
			"    float phase = elapsed_time * RIM_SPEED;",
			"    float4 outCol = baseOut;",
			"    float n1 = fbm2(pm * 8.5 + float2(0.0, phase * 0.05));",
			"    float n2 = fbm2(pm * 21.0 - float2(phase * 0.04, 1.7));",
			"    float ridgeVein = pow(1.0 - abs(n2 * 2.0 - 1.0), 3.0);",
			"    float frostStart = 0.88 - 0.075 * w + (n1 - 0.5) * 0.135 * w;",
			"    float outerFade = 1.0 - smoothstep(0.995 + 0.035 * w, 1.065 + 0.075 * w, t);",
			"    float frostMask = smoothstep(frostStart, frostStart + 0.125 * w, t) * outerFade;",
			"    float2 cell = floor(pm * 92.0);",
			"    float rnd = hash21(cell);",
			"    float sparkle = pow(rnd, 15.0) * (0.55 + 0.45 * sin(phase * 3.4 + rnd * 25.0)) * frostMask;",
			"    float3 iceBase = float3(0.68, 0.88, 1.00);",
			"    float3 iceHighlight = float3(0.94, 0.98, 1.00);",
			"    if (abs(hueRad) > 0.001) { iceBase = hueShift(iceBase, hueRad); iceHighlight = lerp(float3(0.95, 0.95, 0.95), hueShift(iceHighlight, hueRad), 0.45); }",
			"    float3 frosted = lerp(outCol.rgb * 0.58 + iceBase * 0.48, iceHighlight, saturate(ridgeVein * 0.62));",
			"    outCol.rgb = lerp(outCol.rgb, frosted, clamp(frostMask * inten * 0.62, 0.0, 0.84));",
			"    outCol.rgb = saturate(outCol.rgb + iceHighlight * (sparkle * 1.35 + ridgeVein * frostMask * 0.22) * inten);",
			"    if (TRANSPARENT == 1) { outCol.a = saturate(max(outCol.a, frostMask * saturate(inten * 0.9))); }",
			"    return outCol;",
			"}",
		)
	case 7:
		lines = appendHLSLCommonHelpers(lines, false)
		lines = append(lines,
			"",
			"float4 applyRimStyle(float4 baseOut, float2 pm, float t, float ang)",
			"{",
			"    float inten = clamp(RIM_INTENSITY, 0.0, 1.5);",
			"    float w = clamp(RIM_WIDTH, 0.35, 1.85);",
			"    float hueRad = RIM_HUE * 0.01745329252;",
			"    float phase = elapsed_time * RIM_SPEED;",
			"    float4 outCol = baseOut;",
			"    float housingInner = 0.962;",
			"    float housingOuter = 1.068 + 0.062 * (w - 1.0);",
			"    float solidOpacity = smoothstep(0.0, 0.25, inten);",
			"    float housingMask = smoothstep(housingInner - 0.004, housingInner + 0.004, t) * (1.0 - smoothstep(housingOuter - 0.005, housingOuter + 0.004, t));",
			"    if (housingMask > 0.001) {",
			"        float u = saturate((t - housingInner) / max(housingOuter - housingInner, 0.001));",
			"        float sheen = 0.5 + 0.5 * cos(2.0 * (ang - 0.6));",
			"        float3 bodyCol = float3(0.055, 0.065, 0.072) + float3(0.07, 0.08, 0.09) * sheen * (0.4 + 0.6 * sin(u * PI));",
			"        outCol.rgb = lerp(outCol.rgb, bodyCol, housingMask * solidOpacity * 0.94);",
			"    }",
			"    float aDial = ang + phase * 0.16;",
			"    float tMajor = smoothstep(0.980, 0.996, cos(aDial * 12.0));",
			"    float tMed = smoothstep(0.985, 0.997, cos(aDial * 24.0));",
			"    float tFine = smoothstep(0.986, 0.998, cos(aDial * 72.0));",
			"    float bandMajor = smoothstep(0.892, 0.898, t) * (1.0 - smoothstep(0.958, 0.964, t));",
			"    float bandMed = smoothstep(0.916, 0.922, t) * (1.0 - smoothstep(0.958, 0.964, t));",
			"    float bandFine = smoothstep(0.935, 0.941, t) * (1.0 - smoothstep(0.958, 0.964, t));",
			"    float ticks = max(tMajor * bandMajor, max(tMed * bandMed * 0.78, tFine * bandFine * 0.48));",
			"    float aCard = abs(frac(ang / (PI * 0.5) + 0.5) - 0.5) * (PI * 0.5);",
			"    float cardArc = (1.0 - smoothstep(0.09, 0.115, aCard)) * exp(-pow((t - 0.872) / 0.0045, 2.0));",
			"    float cardNotch = (1.0 - smoothstep(0.008, 0.015, aCard)) * smoothstep(0.855, 0.862, t) * (1.0 - smoothstep(0.895, 0.902, t));",
			"    float innerRail = exp(-pow((t - 0.962) / 0.0038, 2.0)) * 0.65;",
			"    float outerRail = exp(-pow((t - (housingOuter - 0.018)) / 0.0042, 2.0)) * 0.50;",
			"    float sweepBoost = 1.0; float sweepGlow = 0.0;",
			"    if (RIM_SPEED > 0.001) {",
			"        float delta = frac((ang + phase * 1.15) / TAU);",
			"        float wedge = pow(1.0 - delta, 5.0);",
			"        sweepBoost = 0.72 + 0.78 * wedge;",
			"        sweepGlow = wedge * smoothstep(0.87, 0.96, t) * (1.0 - smoothstep(0.96, 1.02, t)) * 0.24;",
			"    }",
			"    float3 hudTint = float3(0.24, 0.94, 0.76);",
			"    if (abs(hueRad) > 0.001) { hudTint = hueShift(hudTint, hueRad); }",
			"    float hudAlpha = clamp((ticks * 0.95 + cardArc * 0.90 + cardNotch * 0.95 + innerRail + outerRail) * sweepBoost + sweepGlow, 0.0, 1.35);",
			"    outCol.rgb = saturate(outCol.rgb + hudTint * hudAlpha * 0.85 * inten);",
			"    if (TRANSPARENT == 1) { outCol.a = saturate(max(outCol.a, max(housingMask * solidOpacity, hudAlpha * saturate(inten)))); }",
			"    return outCol;",
			"}",
		)
	case 8:
		lines = appendHLSLCommonHelpers(lines, false)
		lines = append(lines,
			"",
			"float4 applyRimStyle(float4 baseOut, float2 pm, float t, float ang, float3 rimEdgeCol)",
			"{",
			"    float inten = clamp(RIM_INTENSITY, 0.0, 1.5);",
			"    float w = clamp(RIM_WIDTH, 0.35, 1.85);",
			"    float hueRad = RIM_HUE * 0.01745329252;",
			"    float phase = elapsed_time * RIM_SPEED;",
			"    float4 outCol = baseOut;",
			"    float d = (t - 1.0) / w;",
			"    float edgeLuma = dot(rimEdgeCol, float3(0.2126, 0.7152, 0.0722));",
			"    float solidOpacity = saturate(inten);",
			"    float shimmer = (RIM_SPEED > 0.001) ? (0.94 + 0.06 * cos(ang * 2.0 - phase * 1.05)) : 1.0;",
			"    float edgeDefocus = smoothstep(-0.065, -0.005, d) * (1.0 - smoothstep(0.0, 0.015, d)) * 0.42 * solidOpacity;",
			"    outCol.rgb = lerp(outCol.rgb, rimEdgeCol, edgeDefocus);",
			"    float warmBand = exp(-pow((d + 0.022) / 0.018, 2.0)) * clamp(inten, 0.0, 1.2);",
			"    float3 warmAtten = float3(1.0 + 0.06 * warmBand, 1.0 - 0.035 * warmBand, 1.0 - 0.22 * warmBand);",
			"    if (abs(hueRad) > 0.001) {",
			"        float3 warmShifted = hueShift(saturate(outCol.rgb * warmAtten), hueRad * 0.35 * warmBand);",
			"        outCol.rgb = lerp(outCol.rgb, warmShifted, saturate(warmBand));",
			"    } else {",
			"        outCol.rgb = saturate(outCol.rgb * warmAtten);",
			"    }",
			"    float gapFill = smoothstep(-0.026, -0.006, d) * (1.0 - smoothstep(0.004, 0.022, d)) * solidOpacity;",
			"    outCol.rgb = max(outCol.rgb, rimEdgeCol * 0.56 * gapFill);",
			"    float stopZone = exp(-pow((d + 0.001) / 0.015, 2.0)) * clamp(inten, 0.0, 1.25);",
			"    float3 coolGlass = float3(rimEdgeCol.r * 0.60 + 0.032, rimEdgeCol.g * 0.65 + 0.038, rimEdgeCol.b * 0.78 + 0.058);",
			"    if (abs(hueRad) > 0.001) { coolGlass = hueShift(saturate(coolGlass), hueRad); }",
			"    outCol.rgb = lerp(outCol.rgb, saturate(coolGlass), clamp(stopZone * 0.80, 0.0, 0.86));",
			"    float bevelEnv = smoothstep(-0.004, 0.013, d) * (1.0 - smoothstep(0.020, 0.056, d));",
			"    float3 bevelScene = rimEdgeCol * float3(0.80, 0.71, 0.62) * shimmer;",
			"    float satinPeak = exp(-pow((d - 0.019) / 0.017, 2.0));",
			"    float3 satinSpec = float3(0.185, 0.132, 0.150) * (0.55 + 0.50 * satinPeak);",
			"    if (abs(hueRad) > 0.001) { satinSpec = hueShift(satinSpec, hueRad * 0.4); }",
			"    float3 bevelCol = bevelScene * 0.82 + satinSpec * (1.0 - 0.55 * edgeLuma);",
			"    float bevelMix = clamp(bevelEnv * clamp(inten, 0.0, 1.2), 0.0, 0.96);",
			"    outCol.rgb = lerp(outCol.rgb, saturate(bevelCol), bevelMix);",
			"    float housingMask = smoothstep(0.024, 0.064, d) * solidOpacity;",
			"    if (TRANSPARENT == 1) {",
			"        float outerAlpha = 1.0 - smoothstep(0.020, 0.056, d);",
			"        outCol.a = saturate(max(outCol.a, max(stopZone * 0.85, bevelMix) * outerAlpha));",
			"        outCol.rgb *= outerAlpha;",
			"    } else {",
			"        float cornerFalloff = 1.0 - 0.44 * smoothstep(0.06, 0.44, d);",
			"        float3 barrelTint = float3(0.112, 0.076, 0.092);",
			"        if (abs(hueRad) > 0.001) { barrelTint = hueShift(barrelTint, hueRad * 0.35); }",
			"        float3 barrelCol = (barrelTint + rimEdgeCol * 0.038) * cornerFalloff;",
			"        barrelCol += float3(0.045, 0.030, 0.034) * exp(-pow((d - 0.044) / 0.020, 2.0));",
			"        outCol.rgb = lerp(outCol.rgb, saturate(barrelCol), housingMask);",
			"    }",
			"    return outCol;",
			"}",
		)
	}
	return lines
}

// GenerateOBSShader 生成与 Exeldro obs-shaderfilter 插件 100% 兼容的 HLSL 着色器文件，
// 并与 obs-fisheye/fisheye-circle.shader 保持核心径向数学公式完全一致。
func GenerateOBSShader(p model.FisheyeParams) string {
	transparentFlag := 0
	if p.Transparent {
		transparentFlag = 1
	}
	aspect := p.SrcAspect
	if aspect <= 0.05 {
		aspect = 0.5625
	}

	rotDeg := normalizeRotateDeg(p.RotateDeg)
	hasRotate := rotDeg != 0
	hasTemp := math.Abs(p.Temperature) > 0.0005
	hasRimGlow := p.RimGlow > 0.0005
	rimStyleCode, rimStyleLabel := rimStyleToCode(p.RimStyle)
	rimIntensity := p.RimIntensity
	if rimIntensity <= 0.0005 && rimStyleCode == 0 {
		rimIntensity = 0.85
	}
	rimWidth := p.RimWidth
	if rimWidth <= 0.05 {
		rimWidth = 1.0
	}
	hasRimStyle := rimStyleCode > 0 && rimIntensity > 0.0005

	lines := []string{
		"// ============================================================================",
		"//  圆形鱼眼 / 小圆镜  —  OBS 着色器滤镜 (obs-shaderfilter by Exeldro)",
		"//  由 Fisheye Lens Studio 桌面工作台生成导出",
		"//  用法：来源 → 滤镜 → ＋ → 「用户自定义着色器」→ 加载本文件",
		"// ============================================================================",
		"",
		"uniform float4x4 worldViewProj;",
		"uniform float elapsed_time;",
		"",
		fmt.Sprintf("#define SRC_ASPECT   %-9s // 源画面 宽/高", fmt4(aspect)),
		fmt.Sprintf("#define CIRCLE_R     %-9s // 圆的直径 = 画面短边 × CIRCLE_R", fmt4(p.CircleR)),
		fmt.Sprintf("#define FISHEYE      %-9s // 鱼眼强度，0 = 不变形", fmt4(p.Fisheye)),
		fmt.Sprintf("#define ZOOM         %-9s // 圆内放大", fmt4(p.Zoom)),
		fmt.Sprintf("#define FEATHER      %-9s // 圆边羽化", fmt4(p.Feather)),
		fmt.Sprintf("#define VIGNETTE     %-9s // 暗角", fmt4(p.Vignette)),
		fmt.Sprintf("#define RIM_DARK     %-9s // 镜筒黑边", fmt4(p.RimDark)),
		fmt.Sprintf("#define EDGE_BLUR    %-9s // 边缘模糊", fmt4(p.EdgeBlur)),
		fmt.Sprintf("#define CHROMA       %-9s // 色散", fmt4(p.Chroma)),
		fmt.Sprintf("#define TRANSPARENT  %-9d // 1 = 圆外透明，0 = 圆外纯黑", transparentFlag),
	}

	if hasRotate {
		lines = append(lines, fmt.Sprintf("#define ROTATE_DEG   %-9d // 源画面顺时针旋转 (90 / 180 / 270)", rotDeg))
	}
	if hasTemp {
		lines = append(lines, fmt.Sprintf("#define TEMPERATURE  %-9s // 冷暖色温偏移 (-0.5..0.5)", fmt4(p.Temperature)))
	}
	if hasRimGlow {
		lines = append(lines, fmt.Sprintf("#define RIM_GLOW     %-9s // 光学玻璃/霓虹镜圈光环 (0.0..1.0)", fmt4(p.RimGlow)))
	}
	if hasRimStyle {
		lines = append(lines,
			fmt.Sprintf("#define RIM_STYLE     %-8d // 镜圈特效：%s", rimStyleCode, rimStyleLabel),
			fmt.Sprintf("#define RIM_INTENSITY %-8s // 镜圈特效强度 (0.0..1.5)", fmt4(rimIntensity)),
			fmt.Sprintf("#define RIM_WIDTH     %-8s // 镜圈宽度倍率 (0.35..1.85)", fmt4(rimWidth)),
			fmt.Sprintf("#define RIM_HUE       %-8s // 色调/相位旋转 (-180..180)", fmt4(p.RimHue)),
			fmt.Sprintf("#define RIM_SPEED     %-8s // 动态流速 (0.0..2.0)", fmt4(p.RimSpeed)),
		)
		lines = appendHLSLRimStyleHelper(lines, rimStyleCode)
	}

	lines = append(lines,
		"",
		"float4 mainImage(VertData v_in) : TARGET",
		"{",
		"    float2 uv = v_in.uv;",
		"",
		"    float2 p = (uv - 0.5) * float2(2.0, 2.0 / SRC_ASPECT);",
		"    float  r = length(p);",
		"",
		"    float R = min(1.0, 1.0 / SRC_ASPECT) * CIRCLE_R;",
		"    float t = r / R;",
		"",
		"    float  tt = clamp(t, 0.0, 1.0);",
		"    float  S  = tt;",
		"    if (FISHEYE > 0.001) {",
		"        S = (exp(FISHEYE * tt) - 1.0) / (exp(FISHEYE) - 1.0);",
		"    }",
		"    S = S / ZOOM;",
		"",
		"    float2 dir  = p / max(r, 0.00001);",
	)

	if hasRotate {
		lines = append(lines,
			"    // 源画面顺时针象限旋转采样",
			"    if (ROTATE_DEG == 90) {",
			"        dir = float2(dir.y, -dir.x);",
			"    } else if (ROTATE_DEG == 180) {",
			"        dir = -dir;",
			"    } else if (ROTATE_DEG == 270) {",
			"        dir = float2(-dir.y, dir.x);",
			"    }",
		)
	}

	lines = append(lines,
		"    float2 suv  = 0.5 + dir * S * 0.5;",
		"",
		"    float4 col = image.Sample(textureSampler, suv);",
		"",
		"    if (EDGE_BLUR > 0.001) {",
		"        float ba = EDGE_BLUR * smoothstep(0.50, 1.0, tt) * 0.02;",
		"        col += image.Sample(textureSampler, suv + dir * ba);",
		"        col += image.Sample(textureSampler, suv - dir * ba);",
		"        col *= 0.3333333;",
		"    }",
		"",
	)

	if hasRimStyle && rimStyleCode == 1 {
		lines = append(lines,
			"    float effChroma = CHROMA + 0.24 * clamp(RIM_INTENSITY, 0.0, 1.2) * smoothstep(0.76, 1.0, tt);",
			"    if (effChroma > 0.001) {",
			"        float2 off = dir * tt * tt * 0.012 * effChroma;",
			"        col.r = image.Sample(textureSampler, suv + off).r;",
			"        col.b = image.Sample(textureSampler, suv - off).b;",
			"    }",
		)
	} else if hasRimStyle && rimStyleCode == 8 {
		lines = append(lines,
			"    float effChroma = CHROMA + 0.18 * clamp(RIM_INTENSITY, 0.0, 1.2) * smoothstep(0.84, 1.0, tt);",
			"    if (effChroma > 0.001) {",
			"        float2 off = dir * tt * tt * 0.012 * effChroma;",
			"        col.r = image.Sample(textureSampler, suv + off).r;",
			"        col.b = image.Sample(textureSampler, suv - off).b;",
			"    }",
		)
	} else {
		lines = append(lines,
			"    if (CHROMA > 0.001) {",
			"        float2 off = dir * tt * tt * 0.012 * CHROMA;",
			"        col.r = image.Sample(textureSampler, suv + off).r;",
			"        col.b = image.Sample(textureSampler, suv - off).b;",
			"    }",
		)
	}

	if hasTemp {
		lines = append(lines,
			"",
			"    // 冷暖色温微调",
			"    if (abs(TEMPERATURE) > 0.001) {",
			"        col.r = saturate(col.r + TEMPERATURE * 0.14);",
			"        col.g = saturate(col.g + TEMPERATURE * 0.02);",
			"        col.b = saturate(col.b - TEMPERATURE * 0.16);",
			"    }",
		)
	}

	lines = append(lines,
		"",
		"    col.rgb *= 1.0 - VIGNETTE * pow(tt, 4.0);",
		"    col.rgb *= 1.0 - RIM_DARK * smoothstep(0.90, 1.0, tt);",
	)

	lines = append(lines,
		"",
		"    float mask = 1.0 - smoothstep(1.0 - FEATHER, 1.0, t);",
		"    col.rgb *= mask;",
		"    col.a = (TRANSPARENT == 1) ? mask : 1.0;",
	)

	if hasRimStyle {
		if rimStyleCode == 8 {
			lines = append(lines,
				"",
				"    // 实体猫眼外置鱼眼镜圈（周边 5 抽头柔焦采样供弯曲玻璃斜边内反光使用）",
				"    float2 pm = float2(p.x, -p.y);",
				"    float ang = atan2(pm.y, pm.x);",
				"    float sEdge = 0.90;",
				"    if (FISHEYE > 0.001) {",
				"        sEdge = (exp(FISHEYE * 0.90) - 1.0) / (exp(FISHEYE) - 1.0);",
				"    }",
				"    sEdge = sEdge / ZOOM;",
				"    float2 tanDir = float2(-dir.y, dir.x);",
				"    float2 eUv = 0.5 + dir * sEdge * 0.5;",
				"    float3 rimEdgeCol = image.Sample(textureSampler, clamp(eUv, 0.002, 0.998)).rgb * 0.32",
				"                      + image.Sample(textureSampler, clamp(eUv + tanDir * 0.016, 0.002, 0.998)).rgb * 0.22",
				"                      + image.Sample(textureSampler, clamp(eUv - tanDir * 0.016, 0.002, 0.998)).rgb * 0.22",
				"                      + image.Sample(textureSampler, clamp(eUv + tanDir * 0.036, 0.002, 0.998)).rgb * 0.12",
				"                      + image.Sample(textureSampler, clamp(eUv - tanDir * 0.036, 0.002, 0.998)).rgb * 0.12;",
			)
			if hasTemp {
				lines = append(lines,
					"    rimEdgeCol.r = saturate(rimEdgeCol.r + TEMPERATURE * 0.14);",
					"    rimEdgeCol.g = saturate(rimEdgeCol.g + TEMPERATURE * 0.02);",
					"    rimEdgeCol.b = saturate(rimEdgeCol.b - TEMPERATURE * 0.16);",
				)
			}
			lines = append(lines,
				"    rimEdgeCol *= 1.0 - VIGNETTE * 0.55;",
				"    col = applyRimStyle(col, pm, t, ang, rimEdgeCol);",
			)
		} else {
			lines = append(lines,
				"",
				"    // 镜圈创意边缘特效（Y 轴翻转至与 WebGL2 一致的向上坐标系）",
				"    float2 pm = float2(p.x, -p.y);",
				"    float ang = atan2(pm.y, pm.x);",
				"    col = applyRimStyle(col, pm, t, ang);",
			)
		}
	}

	if hasRimGlow {
		lines = append(lines,
			"",
			"    // 镜圈边缘光学流光/霓虹光环",
			"    if (RIM_GLOW > 0.001) {",
			"        float rimHalo = smoothstep(0.84, 0.985, tt) * (1.0 - smoothstep(0.985, 1.01, t));",
			"        col.rgb = saturate(col.rgb + float3(0.55, 0.78, 1.0) * (rimHalo * RIM_GLOW * 0.45));",
			"    }",
		)
	}

	lines = append(lines,
		"",
		"    return col;",
		"}",
		"",
		"technique Draw",
		"{",
		"    pass",
		"    {",
		"        vertex_shader = DefaultVertexShader;",
		"        pixel_shader  = mainImage;",
		"    }",
		"}",
		"",
	)

	return strings.Join(lines, "\n")
}
