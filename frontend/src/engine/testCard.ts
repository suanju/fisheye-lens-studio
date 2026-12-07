/**
 * 生成 1080×1920 光学几何校准测试卡（单色中性导播台风格）
 * 包含同心圆标尺、等距方格网、中心十字准星及四角定位标记，用于直观观察鱼眼畸变曲线。
 */
export function createCalibrationTestCard(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const grad = ctx.createRadialGradient(540, 900, 60, 540, 960, 1150);
  grad.addColorStop(0, "#2c2c30");
  grad.addColorStop(0.55, "#18181b");
  grad.addColorStop(1, "#09090b");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 1920);

  ctx.strokeStyle = "rgba(212, 212, 216, 0.22)";
  ctx.lineWidth = 2;
  for (let x = 0; x <= 1080; x += 90) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 1920);
    ctx.stroke();
  }
  for (let y = 0; y <= 1920; y += 90) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1080, y);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(228, 228, 231, 0.45)";
  ctx.lineWidth = 4;
  for (let i = 1; i <= 6; i++) {
    ctx.beginPath();
    ctx.arc(540, 960, i * 100, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.88)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(540, 800);
  ctx.lineTo(540, 1120);
  ctx.moveTo(380, 960);
  ctx.lineTo(700, 960);
  ctx.stroke();

  const corners: Array<[number, number, string]> = [
    [130, 130, "#d4d4d8"],
    [950, 130, "#a1a1aa"],
    [130, 1790, "#a1a1aa"],
    [950, 1790, "#71717a"],
  ];
  for (const [cx, cy, color] of corners) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, 42, 0, Math.PI * 2);
    ctx.fill();
  }

  return canvas;
}
