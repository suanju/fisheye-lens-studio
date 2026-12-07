package frameserver_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"image"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"fisheye_lens/internal/frameserver"
	"fisheye_lens/internal/model"
	"fisheye_lens/internal/service"
	"fisheye_lens/internal/virtualcam"

	"github.com/coder/websocket"
)

func buildFramePacket(width, height int, format uint8, seq uint32, payload []byte) []byte {
	pkt := make([]byte, frameserver.PacketHeaderSize+len(payload))
	binary.LittleEndian.PutUint32(pkt[0:4], frameserver.PacketMagic)
	binary.LittleEndian.PutUint16(pkt[4:6], uint16(width))
	binary.LittleEndian.PutUint16(pkt[6:8], uint16(height))
	pkt[8] = format
	binary.LittleEndian.PutUint32(pkt[12:16], seq)
	copy(pkt[frameserver.PacketHeaderSize:], payload)
	return pkt
}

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

func clampU8(v float64) byte {
	iv := int(math.Round(v))
	if iv < 0 {
		return 0
	}
	if iv > 255 {
		return 255
	}
	return byte(iv)
}

func generateCircularFisheyeNV12(width, height int, seq uint32) (*image.RGBA, []byte, error) {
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
		bgR      = 28.0
		bgG      = 34.0
		bgB      = 44.0
	)
	expDenom := math.Exp(fisheyeK) - 1.0
	anim := 2.5 * math.Cos(float64(seq)*0.2)

	for y := 0; y < height; y++ {
		dy := (float64(y) + 0.5) - cy
		row := y * img.Stride
		for x := 0; x < width; x++ {
			dx := (float64(x) + 0.5) - cx
			tNorm := math.Hypot(dx, dy) / circleRadius

			rOut, gOut, bOut := bgR, bgG, bgB
			if tNorm < 1.02 {
				tt := math.Min(tNorm, 1.0)
				s := ((math.Exp(fisheyeK*tt) - 1.0) / expDenom) / zoomK

				fgR := 230.0 - 24.0*s + anim
				fgG := 206.0 - 20.0*s + anim
				fgB := 172.0 - 16.0*s + anim

				atten := (1.0 - vignette*math.Pow(tt, 4.0)) * (1.0 - rimDark*smoothstep(0.90, 1.0, tt))
				mask := 1.0 - smoothstep(1.0-feather, 1.0, tNorm)

				rOut = (fgR*atten)*mask + bgR*(1.0-mask)
				gOut = (fgG*atten)*mask + bgG*(1.0-mask)
				bOut = (fgB*atten)*mask + bgB*(1.0-mask)
			}

			idx := row + x*4
			img.Pix[idx] = clampU8(rOut)
			img.Pix[idx+1] = clampU8(gOut)
			img.Pix[idx+2] = clampU8(bOut)
			img.Pix[idx+3] = 255
		}
	}

	nv12 := make([]byte, width*height*3/2)
	if err := virtualcam.ConvertRGBAToNV12BT709(img.Pix, width, height, nv12); err != nil {
		return nil, nil, err
	}
	return img, nv12, nil
}

func startVirtualCamWithRetry(t *testing.T, svc *service.VirtualCamService, cfg model.VideoOutputConfig) {
	t.Helper()
	deadline := time.Now().Add(4 * time.Second)
	for {
		_, err := svc.Start(virtualcam.BackendOBSSharedMem, cfg)
		if err == nil {
			return
		}
		if strings.Contains(err.Error(), "已被占用") && time.Now().Before(deadline) {
			time.Sleep(40 * time.Millisecond)
			continue
		}
		t.Skipf("OBSVirtualCamVideo currently occupied externally or unavailable: %v", err)
	}
}

func TestHubHTTPPushAndTokenValidation(t *testing.T) {
	hub, err := frameserver.NewHub()
	if err != nil {
		t.Fatalf("NewHub failed: %v", err)
	}
	defer hub.Close()

	var received atomic.Uint32
	hub.AddConsumer(func(width, height int, format uint8, seq uint32, payload []byte, _ uint64) {
		if width == 64 && height == 64 && format == virtualcam.FrameFormatNV12 && seq == 7 && len(payload) == 64*64*3/2 {
			received.Add(1)
		}
	})

	// 1. 拒绝错误的 X-Frame-Token 请求头
	badAuthReq := httptest.NewRequest(http.MethodPost, "/api/frames/push", bytes.NewReader([]byte("bad")))
	badAuthReq.Header.Set("X-Frame-Token", "wrong-token")
	badAuthRec := httptest.NewRecorder()
	hub.ServeHTTP(badAuthRec, badAuthReq)
	if badAuthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 Unauthorized on wrong token, got %d", badAuthRec.Code)
	}

	// 2. 丢弃魔数头非法的数据包
	badMagic := make([]byte, 32)
	badMagicReq := httptest.NewRequest(http.MethodPost, "/api/frames/push", bytes.NewReader(badMagic))
	badMagicReq.Header.Set("X-Frame-Token", hub.Token())
	badMagicRec := httptest.NewRecorder()
	hub.ServeHTTP(badMagicRec, badMagicReq)
	_, dropped, _, _ := hub.Stats()
	if dropped != 1 {
		t.Fatalf("expected dropped=1 for invalid magic header, got %d", dropped)
	}

	// 3. 投递合法的二进制视频帧数据包
	payload := make([]byte, 64*64*3/2)
	validPkt := buildFramePacket(64, 64, virtualcam.FrameFormatNV12, 7, payload)
	validReq := httptest.NewRequest(http.MethodPost, "/api/frames/push", bytes.NewReader(validPkt))
	validReq.Header.Set("X-Frame-Token", hub.Token())
	validRec := httptest.NewRecorder()
	hub.ServeHTTP(validRec, validReq)
	if validRec.Code != http.StatusNoContent {
		t.Fatalf("expected 204 NoContent on valid push, got %d", validRec.Code)
	}
	if received.Load() != 1 {
		t.Fatalf("expected consumer to receive 1 valid packet, got %d", received.Load())
	}
}

func TestEndToEndHubToVirtualCamSharedMem(t *testing.T) {
	releaseLock, lockErr := virtualcam.AcquireOBSTestLock(15 * time.Second)
	if lockErr != nil {
		t.Fatalf("AcquireOBSTestLock failed: %v", lockErr)
	}
	defer releaseLock()

	const (
		width  = 640
		height = 360
		fps    = 60
	)

	hub, err := frameserver.NewHub()
	if err != nil {
		t.Fatalf("NewHub failed: %v", err)
	}
	defer hub.Close()

	vcamSvc := service.NewVirtualCamService(hub, nil)
	defer vcamSvc.Stop()

	cfg := model.DefaultVideoOutputConfig()
	cfg.CanvasWidth = width
	cfg.CanvasHeight = height
	cfg.FPS = fps
	cfg.PixelFormat = "nv12"

	startVirtualCamWithRetry(t, vcamSvc, cfg)

	refRGBA, firstNV12, err := generateCircularFisheyeNV12(width, height, 1)
	if err != nil {
		t.Fatalf("generateCircularFisheyeNV12 failed: %v", err)
	}
	wantNB, wantCenter, wantCornerSide, wantRim := virtualcam.ComputeFrameStats(refRGBA)

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()

	wsConn, _, err := websocket.Dial(ctx, hub.WSURL(), nil)
	if err != nil {
		t.Fatalf("websocket.Dial(%s) failed: %v", hub.WSURL(), err)
	}
	defer wsConn.CloseNow()

	// 通过二进制 WebSocket 发送首帧
	firstPkt := buildFramePacket(width, height, virtualcam.FrameFormatNV12, 1, firstNV12)
	if err := wsConn.Write(ctx, websocket.MessageBinary, firstPkt); err != nil {
		t.Fatalf("initial websocket write failed: %v", err)
	}

	// 在 ReadOBSVirtualCamSample 采样期间持续推送合成圆形鱼眼 NV12 帧流
	var stopStream atomic.Bool
	streamDone := make(chan struct{})
	go func() {
		defer close(streamDone)
		ticker := time.NewTicker(16 * time.Millisecond)
		defer ticker.Stop()
		var seq uint32 = 2
		for !stopStream.Load() {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if stopStream.Load() {
					return
				}
				_, nv12Payload, genErr := generateCircularFisheyeNV12(width, height, seq)
				if genErr != nil {
					continue
				}
				pkt := buildFramePacket(width, height, virtualcam.FrameFormatNV12, seq, nv12Payload)
				_ = wsConn.Write(ctx, websocket.MessageBinary, pkt)
				seq++
			}
		}
	}()

	defer func() {
		stopStream.Store(true)
		<-streamDone
	}()

	report, decodedImg, err := virtualcam.ReadOBSVirtualCamSample(3 * time.Second)
	if err != nil {
		t.Fatalf("ReadOBSVirtualCamSample failed: %v (report=%+v)", err, report)
	}

	if !report.LiveStreamValid {
		t.Fatalf("expected LiveStreamValid=true, got report=%+v", report)
	}
	if report.State != 2 {
		t.Fatalf("expected queue State == 2 (READY), got %d", report.State)
	}
	if report.Width != width || report.Height != height {
		t.Fatalf("header dimensions mismatch: got %dx%d, want %dx%d", report.Width, report.Height, width, height)
	}
	for i, off := range report.Offsets {
		if off%32 != 0 {
			t.Fatalf("Invariant 3 violation: slot %d offset %d is not 32-byte aligned", i, off)
		}
	}
	if report.FramesAdvanced == 0 {
		t.Fatalf("expected WriteIdx to advance during observation window, got 0")
	}
	if report.ObservedFPS <= 5.0 {
		t.Fatalf("expected healthy ObservedFPS > 5.0, got %.2f", report.ObservedFPS)
	}
	if report.Timestamp100ns == 0 {
		t.Fatalf("expected non-zero Timestamp100ns in slot header")
	}
	if decodedImg == nil || decodedImg.Bounds().Dx() != width || decodedImg.Bounds().Dy() != height {
		t.Fatalf("unexpected decoded RGBA image dimensions")
	}

	if math.Abs(report.NonBlackRatio-wantNB) > 0.03 {
		t.Fatalf("NonBlackRatio mismatch: got %.4f, want %.4f", report.NonBlackRatio, wantNB)
	}
	if math.Abs(report.CenterMeanLuma-wantCenter) > 5.0 {
		t.Fatalf("CenterMeanLuma mismatch: got %.2f, want ~%.2f", report.CenterMeanLuma, wantCenter)
	}
	if math.Abs(report.RimMeanLuma-wantRim) > 5.0 {
		t.Fatalf("RimMeanLuma mismatch: got %.2f, want ~%.2f", report.RimMeanLuma, wantRim)
	}
	if math.Abs(report.CornerSideMeanLuma-wantCornerSide) > 5.0 {
		t.Fatalf("CornerSideMeanLuma mismatch: got %.2f, want ~%.2f", report.CornerSideMeanLuma, wantCornerSide)
	}
	if !(report.CenterMeanLuma > report.RimMeanLuma && report.RimMeanLuma > report.CornerSideMeanLuma) {
		t.Fatalf("expected circular fisheye luma profile center(%.1f) > rim(%.1f) > cornerSide(%.1f)",
			report.CenterMeanLuma, report.RimMeanLuma, report.CornerSideMeanLuma)
	}

	telemetry := vcamSvc.GetTelemetry()
	if !telemetry.VirtualCamActive {
		t.Fatalf("expected VirtualCamActive=true in telemetry")
	}
	if telemetry.FramesSent == 0 {
		t.Fatalf("expected telemetry.FramesSent > 0")
	}

	t.Logf("E2E Hub->VirtualCamService->OBSVirtualCamVideo->Reader verified: %dx%d framesSent=%d advanced=%d fps=%.1f centerLuma=%.1f rimLuma=%.1f sideLuma=%.1f",
		report.Width, report.Height, telemetry.FramesSent, report.FramesAdvanced, report.ObservedFPS,
		report.CenterMeanLuma, report.RimMeanLuma, report.CornerSideMeanLuma)
}
