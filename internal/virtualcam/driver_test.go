package virtualcam

import (
	"image"
	"math"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"fisheye_lens/internal/model"
	"fisheye_lens/internal/shader"
)

func smoothstep(edge0, edge1, x float64) float64 {
	if edge1 <= edge0 {
		return 0
	}
	t := (x - edge0) / (edge1 - edge0)
	if t < 0 {
		t = 0
	} else if t > 1 {
		t = 1
	}
	return t * t * (3 - 2*t)
}

func synthesizeFisheyeTestFrame(width, height int, seq uint32) (*image.RGBA, []byte, error) {
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	shortSide := width
	if height < shortSide {
		shortSide = height
	}
	shortRadius := 0.5 * float64(shortSide)
	circleRadius := 0.98 * shortRadius
	cx := 0.5 * float64(width)
	cy := 0.5 * float64(height)

	const (
		fisheyeK = 1.45
		zoomK    = 1.12
		vignette = 0.35
		rimDark  = 0.55
		feather  = 0.012
		bgR      = 32.0
		bgG      = 38.0
		bgB      = 48.0
	)
	expDenom := math.Exp(fisheyeK) - 1.0
	phaseShift := 3.0 * math.Sin(float64(seq)*0.25)

	for y := 0; y < height; y++ {
		dy := (float64(y) + 0.5) - cy
		rowPix := y * img.Stride
		for x := 0; x < width; x++ {
			dx := (float64(x) + 0.5) - cx
			tNorm := math.Hypot(dx, dy) / circleRadius

			rOut, gOut, bOut := bgR, bgG, bgB
			if tNorm < 1.02 {
				tt := tNorm
				if tt > 1.0 {
					tt = 1.0
				}
				s := ((math.Exp(fisheyeK*tt) - 1.0) / expDenom) / zoomK

				domeR := 224.0 - 20.0*s + phaseShift
				domeG := 200.0 - 18.0*s + phaseShift
				domeB := 168.0 - 14.0*s + phaseShift

				atten := (1.0 - vignette*math.Pow(tt, 4.0)) * (1.0 - rimDark*smoothstep(0.90, 1.0, tt))
				mask := 1.0 - smoothstep(1.0-feather, 1.0, tNorm)

				fgR := domeR * atten
				fgG := domeG * atten
				fgB := domeB * atten

				rOut = fgR*mask + bgR*(1.0-mask)
				gOut = fgG*mask + bgG*(1.0-mask)
				bOut = fgB*mask + bgB*(1.0-mask)
			}

			idx := rowPix + x*4
			img.Pix[idx] = clampByte(int(math.Round(rOut)))
			img.Pix[idx+1] = clampByte(int(math.Round(gOut)))
			img.Pix[idx+2] = clampByte(int(math.Round(bOut)))
			img.Pix[idx+3] = 255
		}
	}

	nv12 := make([]byte, width*height*3/2)
	if err := ConvertRGBAToNV12BT709(img.Pix, width, height, nv12); err != nil {
		return nil, nil, err
	}
	return img, nv12, nil
}

func openOBSWriterWithRetry(t *testing.T, w Writer, width, height, fps int) {
	t.Helper()
	deadline := time.Now().Add(4 * time.Second)
	for {
		err := w.Open(width, height, fps)
		if err == nil {
			return
		}
		if strings.Contains(err.Error(), "已被占用") && time.Now().Before(deadline) {
			time.Sleep(40 * time.Millisecond)
			continue
		}
		t.Skipf("OBSVirtualCamVideo currently in use externally or unavailable: %v", err)
	}
}

func TestConvertRGBAToNV12BT709(t *testing.T) {
	w, h := 16, 16
	rgba := make([]byte, w*h*4)
	for i := 0; i < len(rgba); i += 4 {
		rgba[i] = 220   // R
		rgba[i+1] = 120 // G
		rgba[i+2] = 60  // B
		rgba[i+3] = 255 // A
	}

	nv12 := make([]byte, w*h*3/2)
	if err := ConvertRGBAToNV12BT709(rgba, w, h, nv12); err != nil {
		t.Fatalf("ConvertRGBAToNV12BT709 failed: %v", err)
	}

	// 校验 BT.709 广播级局部动态范围边界（Y 在 [16, 235]，UV 在 [16, 240]）
	for i := 0; i < w*h; i++ {
		if nv12[i] < 16 || nv12[i] > 235 {
			t.Fatalf("Y luma out of BT.709 studio range at %d: %d", i, nv12[i])
		}
	}
	for i := w * h; i < len(nv12); i++ {
		if nv12[i] < 16 || nv12[i] > 240 {
			t.Fatalf("UV chroma out of BT.709 studio range at %d: %d", i, nv12[i])
		}
	}
}

func TestConvertNV12ToRGBARoundTripAndStats(t *testing.T) {
	w, h := 320, 180
	refImg, nv12, err := synthesizeFisheyeTestFrame(w, h, 0)
	if err != nil {
		t.Fatalf("synthesizeFisheyeTestFrame failed: %v", err)
	}

	decoded, err := ConvertNV12ToRGBABT709(nv12, w, h)
	if err != nil {
		t.Fatalf("ConvertNV12ToRGBABT709 failed: %v", err)
	}

	wantNB, wantCenter, wantCorner, wantRim := ComputeFrameStats(refImg)
	gotNB, gotCenter, gotCorner, gotRim := ComputeFrameStats(decoded)

	if math.Abs(gotNB-wantNB) > 0.02 {
		t.Fatalf("NonBlackRatio mismatch: got %.4f, want %.4f", gotNB, wantNB)
	}
	if math.Abs(gotCenter-wantCenter) > 3.0 {
		t.Fatalf("CenterMeanLuma mismatch: got %.2f, want %.2f", gotCenter, wantCenter)
	}
	if math.Abs(gotRim-wantRim) > 3.0 {
		t.Fatalf("RimMeanLuma mismatch: got %.2f, want %.2f", gotRim, wantRim)
	}
	if math.Abs(gotCorner-wantCorner) > 3.0 {
		t.Fatalf("CornerSideMeanLuma mismatch: got %.2f, want %.2f", gotCorner, wantCorner)
	}
	if !(gotCenter > gotRim && gotRim > gotCorner) {
		t.Fatalf("expected circular fisheye radial luma gradient center(%.1f) > rim(%.1f) > cornerSide(%.1f)",
			gotCenter, gotRim, gotCorner)
	}
}

func TestShaderExporterParity(t *testing.T) {
	p := model.DefaultFisheyeParams()
	code := shader.GenerateOBSShader(p)
	requiredTokens := []string{
		"#define SRC_ASPECT   0.5625",
		"#define FISHEYE      1.45",
		"(exp(FISHEYE * tt) - 1.0) / (exp(FISHEYE) - 1.0)",
		"technique Draw",
	}
	for _, tok := range requiredTokens {
		if !strings.Contains(code, tok) {
			t.Fatalf("exported shader missing expected token %q", tok)
		}
	}
}

func TestOBSSharedMemLifecycleAndReaderVerifier(t *testing.T) {
	releaseLock, lockErr := AcquireOBSTestLock(15 * time.Second)
	if lockErr != nil {
		t.Fatalf("AcquireOBSTestLock failed: %v", lockErr)
	}
	defer releaseLock()

	drivers := ProbeDrivers()
	t.Logf("Detected %d virtual camera driver entries: %+v", len(drivers), drivers)

	const (
		width  = 320
		height = 180
		fps    = 30
	)

	w, err := NewWriter(BackendOBSSharedMem)
	if err != nil {
		t.Fatalf("NewWriter failed: %v", err)
	}
	openOBSWriterWithRetry(t, w, width, height, fps)
	defer w.Close()

	refImg, baseNV12, err := synthesizeFisheyeTestFrame(width, height, 1)
	if err != nil {
		t.Fatalf("synthesizeFisheyeTestFrame failed: %v", err)
	}
	_, wantCenter, wantCorner, wantRim := ComputeFrameStats(refImg)

	// 预写入首帧使共享内存队列立即进入 READY 状态
	if err := w.WriteFrame(baseNV12, FrameFormatNV12, uint64(time.Now().UnixNano()/100)); err != nil {
		t.Fatalf("initial WriteFrame(NV12) failed: %v", err)
	}

	var stopProducer atomic.Bool
	doneCh := make(chan struct{})
	go func() {
		defer close(doneCh)
		ticker := time.NewTicker(20 * time.Millisecond)
		defer ticker.Stop()
		var seq uint32 = 2
		for !stopProducer.Load() {
			<-ticker.C
			if stopProducer.Load() {
				return
			}
			_, frameNV12, genErr := synthesizeFisheyeTestFrame(width, height, seq)
			if genErr == nil {
				_ = w.WriteFrame(frameNV12, FrameFormatNV12, uint64(time.Now().UnixNano()/100))
			}
			seq++
		}
	}()

	defer func() {
		stopProducer.Store(true)
		<-doneCh
	}()

	report, sampleImg, err := ReadOBSVirtualCamSample(3 * time.Second)
	if err != nil {
		t.Fatalf("ReadOBSVirtualCamSample failed: %v (report=%+v)", err, report)
	}

	if !report.LiveStreamValid {
		t.Fatalf("expected LiveStreamValid=true, got report=%+v", report)
	}
	if report.Width != width || report.Height != height {
		t.Fatalf("header dimension mismatch: got %dx%d, want %dx%d", report.Width, report.Height, width, height)
	}
	if report.FramesAdvanced == 0 {
		t.Fatalf("expected WriteIdx to advance, got InitialWriteIdx=%d FinalWriteIdx=%d", report.InitialWriteIdx, report.FinalWriteIdx)
	}
	if report.Timestamp100ns == 0 {
		t.Fatalf("expected non-zero frame timestamp in 100ns units")
	}
	if sampleImg == nil || sampleImg.Bounds().Dx() != width || sampleImg.Bounds().Dy() != height {
		t.Fatalf("unexpected decoded sample image bounds")
	}
	if math.Abs(report.CenterMeanLuma-wantCenter) > 5.0 {
		t.Fatalf("CenterMeanLuma mismatch: got %.2f, want ~%.2f", report.CenterMeanLuma, wantCenter)
	}
	if math.Abs(report.RimMeanLuma-wantRim) > 5.0 {
		t.Fatalf("RimMeanLuma mismatch: got %.2f, want ~%.2f", report.RimMeanLuma, wantRim)
	}
	if math.Abs(report.CornerSideMeanLuma-wantCorner) > 5.0 {
		t.Fatalf("CornerSideMeanLuma mismatch: got %.2f, want ~%.2f", report.CornerSideMeanLuma, wantCorner)
	}
	t.Logf("Verified OBSVirtualCamVideo sample: %dx%d observedFPS=%.1f advanced=%d centerLuma=%.1f rimLuma=%.1f sideLuma=%.1f",
		report.Width, report.Height, report.ObservedFPS, report.FramesAdvanced,
		report.CenterMeanLuma, report.RimMeanLuma, report.CornerSideMeanLuma)
}
