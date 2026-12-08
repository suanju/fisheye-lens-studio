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

func TestHighThroughput1080p60NV12WebSocket(t *testing.T) {
	hub, err := frameserver.NewHub()
	if err != nil {
		t.Fatalf("NewHub failed: %v", err)
	}
	defer hub.Close()

	const (
		width  = 1080
		height = 1920
		frames = 60
	)

	var recvCount atomic.Uint32
	hub.AddConsumer(func(w, h int, format uint8, _ uint32, payload []byte, _ uint64) {
		if w == width && h == height && format == virtualcam.FrameFormatNV12 && len(payload) == width*height*3/2 {
			recvCount.Add(1)
		}
	})

	// 直接走 /push 本地回环二进制通道与 WebSocket 通道分别验证 1080×1920 NV12 (3.11MB/帧) 高吞吐能力
	payload := make([]byte, width*height*3/2)
	for i := range payload {
		payload[i] = byte(i & 0xff)
	}
	pkt := buildFramePacket(width, height, virtualcam.FrameFormatNV12, 1, payload)

	// 1. 验证二进制 WebSocket 连续接收 1080×1920 NV12 帧的零丢帧完整性
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	wsConn, _, err := websocket.Dial(ctx, hub.WSURL(), nil)
	if err != nil {
		t.Fatalf("websocket.Dial failed: %v", err)
	}
	defer wsConn.CloseNow()

	for seq := uint32(1); seq <= 10; seq++ {
		binary.LittleEndian.PutUint32(pkt[12:16], seq)
		if err := wsConn.Write(ctx, websocket.MessageBinary, pkt); err != nil {
			t.Fatalf("ws write frame %d failed: %v", seq, err)
		}
	}
	deadline := time.Now().Add(3 * time.Second)
	for recvCount.Load() < 10 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if recvCount.Load() != 10 {
		t.Fatalf("expected 10 received 1080x1920 NV12 WebSocket frames, got %d", recvCount.Load())
	}

	// 2. 验证服务端处理 60 帧 1080×1920 NV12 原始二进制帧的吞吐速率远超 60 FPS（无 4KB 客户端写放大干扰）
	hub.ResetWindow()
	recvCount.Store(0)
	pushURL := strings.Replace(hub.WSURL(), "ws://", "http://", 1)
	pushURL = strings.Replace(pushURL, "/ws/frames", "/push", 1)
	httpClient := &http.Client{Timeout: 5 * time.Second}

	start := time.Now()
	for seq := uint32(1); seq <= frames; seq++ {
		binary.LittleEndian.PutUint32(pkt[12:16], seq)
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, pushURL, bytes.NewReader(pkt))
		if reqErr != nil {
			t.Fatalf("NewRequest failed: %v", reqErr)
		}
		req.Header.Set("X-Frame-Token", hub.Token())
		resp, doErr := httpClient.Do(req)
		if doErr != nil {
			t.Fatalf("HTTP push frame %d failed: %v", seq, doErr)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusNoContent {
			t.Fatalf("unexpected HTTP push status %d", resp.StatusCode)
		}
	}
	elapsed := time.Since(start)
	if recvCount.Load() != frames {
		t.Fatalf("expected %d received 1080x1920 NV12 frames, got %d", frames, recvCount.Load())
	}
	fps := float64(frames) / elapsed.Seconds()
	t.Logf("1080x1920 NV12 Hub throughput: %d frames in %v (%.1f FPS)", frames, elapsed, fps)
	if fps < 60.0 {
		t.Fatalf("expected 1080x1920 NV12 Hub throughput >= 60 FPS, got %.1f FPS", fps)
	}
}

func TestChunked64KBWebSocketAndSeqOrdering(t *testing.T) {
	hub, err := frameserver.NewHub()
	if err != nil {
		t.Fatalf("NewHub failed: %v", err)
	}
	defer hub.Close()

	const (
		width  = 1080
		height = 1920
	)
	var receivedSeqs []uint32
	var recvCount atomic.Uint32
	hub.AddConsumer(func(w, h int, format uint8, seq uint32, payload []byte, _ uint64) {
		if w == width && h == height && format == virtualcam.FrameFormatNV12 && len(payload) == width*height*3/2 {
			// 校验首尾字节确保 64KB 分片无偏移错位
			if payload[0] == byte(seq&0xff) && payload[len(payload)-1] == byte((seq*7)&0xff) {
				receivedSeqs = append(receivedSeqs, seq)
				recvCount.Add(1)
			}
		}
	})

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	ws1, _, err := websocket.Dial(ctx, hub.WSURL(), nil)
	if err != nil {
		t.Fatalf("ws1 dial failed: %v", err)
	}
	defer ws1.CloseNow()

	ws2, _, err := websocket.Dial(ctx, hub.WSURL(), nil)
	if err != nil {
		t.Fatalf("ws2 dial failed: %v", err)
	}
	defer ws2.CloseNow()

	sendChunked := func(conn *websocket.Conn, seq uint32) {
		payload := make([]byte, width*height*3/2)
		payload[0] = byte(seq & 0xff)
		payload[len(payload)-1] = byte((seq * 7) & 0xff)
		pkt := buildFramePacket(width, height, virtualcam.FrameFormatNV12, seq, payload)
		const chunk = 65536
		for off := 0; off < len(pkt); off += chunk {
			end := off + chunk
			if end > len(pkt) {
				end = len(pkt)
			}
			if wErr := conn.Write(ctx, websocket.MessageBinary, pkt[off:end]); wErr != nil {
				t.Fatalf("chunked ws write seq=%d failed: %v", seq, wErr)
			}
		}
	}

	// 连续通过 2 条连接发送 64KB 分片帧：seq 1, 2, 4 均应接收，随后迟到的 seq 3 应被保序丢弃，再发 seq 5 接收
	sendChunked(ws1, 1)
	sendChunked(ws2, 2)
	sendChunked(ws2, 4)

	deadline := time.Now().Add(3 * time.Second)
	for recvCount.Load() < 3 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if recvCount.Load() != 3 {
		t.Fatalf("expected 3 chunked frames before out-of-order test, got %d", recvCount.Load())
	}

	// 模拟 Worker1 稍晚投递旧序号 seq=3（应被保序保护跳过）
	sendChunked(ws1, 3)
	sendChunked(ws1, 5)
	deadline = time.Now().Add(3 * time.Second)
	for recvCount.Load() < 4 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if recvCount.Load() != 4 {
		t.Fatalf("expected 4 total ordered frames (skipping late seq=3), got %d (seqs=%v)", recvCount.Load(), receivedSeqs)
	}
	want := []uint32{1, 2, 4, 5}
	for i, w := range want {
		if receivedSeqs[i] != w {
			t.Fatalf("unexpected received seq order: got %v, want %v", receivedSeqs, want)
		}
	}
}

func TestLoopbackBridgeEndpointsAuthAndContent(t *testing.T) {
	hub, err := frameserver.NewHub()
	if err != nil {
		t.Fatalf("NewHub failed: %v", err)
	}
	defer hub.Close()

	bridgeURL := hub.BridgeURL()
	if !strings.HasPrefix(bridgeURL, "http://127.0.0.1:") || !strings.Contains(bridgeURL, "/bridge?token=") {
		t.Fatalf("unexpected BridgeURL: %q", bridgeURL)
	}

	client := &http.Client{Timeout: 3 * time.Second}

	// Wrong token rejected with 401
	badURL := strings.Replace(bridgeURL, hub.Token(), "invalid-token", 1)
	respBad, err := client.Get(badURL)
	if err != nil {
		t.Fatalf("GET bad bridge url failed: %v", err)
	}
	_ = respBad.Body.Close()
	if respBad.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong bridge token, got %d", respBad.StatusCode)
	}

	// Valid bridge HTML
	respHTML, err := client.Get(bridgeURL)
	if err != nil {
		t.Fatalf("GET bridge HTML failed: %v", err)
	}
	defer respHTML.Body.Close()
	if respHTML.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for bridge HTML, got %d", respHTML.StatusCode)
	}
	var htmlBuf bytes.Buffer
	_, _ = htmlBuf.ReadFrom(respHTML.Body)
	if !strings.Contains(htmlBuf.String(), "SharedWorker") || !strings.Contains(htmlBuf.String(), "/bridge-worker.js") {
		t.Fatalf("bridge HTML missing SharedWorker bootstrap")
	}

	// Valid bridge worker JS
	workerURL := strings.Replace(bridgeURL, "/bridge?", "/bridge-worker.js?", 1)
	respJS, err := client.Get(workerURL)
	if err != nil {
		t.Fatalf("GET bridge worker JS failed: %v", err)
	}
	defer respJS.Body.Close()
	if respJS.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 for bridge worker JS, got %d", respJS.StatusCode)
	}
}
