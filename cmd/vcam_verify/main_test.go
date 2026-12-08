package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"fisheye_lens/internal/virtualcam"
)

func TestVCamVerifyCLIEndToEnd(t *testing.T) {
	releaseLock, lockErr := virtualcam.AcquireOBSTestLock(15 * time.Second)
	if lockErr != nil {
		t.Fatalf("AcquireOBSTestLock failed: %v", lockErr)
	}
	defer releaseLock()

	const (
		width  = 320
		height = 180
		fps    = 30
	)
	w, err := virtualcam.NewWriter(virtualcam.BackendOBSSharedMem)
	if err != nil {
		t.Fatalf("NewWriter failed: %v", err)
	}
	if openErr := w.Open(width, height, fps); openErr != nil {
		if strings.Contains(openErr.Error(), "已被占用") {
			t.Skipf("OBSVirtualCamVideo occupied externally: %v", openErr)
		}
		t.Fatalf("w.Open failed: %v", openErr)
	}
	defer w.Close()

	rgba := make([]byte, width*height*4)
	for i := 0; i < len(rgba); i += 4 {
		rgba[i] = 180
		rgba[i+1] = 150
		rgba[i+2] = 110
		rgba[i+3] = 255
	}
	nv12 := make([]byte, width*height*3/2)
	if err := virtualcam.ConvertRGBAToNV12BT709(rgba, width, height, nv12); err != nil {
		t.Fatalf("ConvertRGBAToNV12BT709 failed: %v", err)
	}
	_ = w.WriteFrame(nv12, virtualcam.FrameFormatNV12, uint64(time.Now().UnixNano()/100))

	var stop atomic.Bool
	done := make(chan struct{})
	go func() {
		defer close(done)
		tk := time.NewTicker(20 * time.Millisecond)
		defer tk.Stop()
		for !stop.Load() {
			<-tk.C
			if !stop.Load() {
				_ = w.WriteFrame(nv12, virtualcam.FrameFormatNV12, uint64(time.Now().UnixNano()/100))
			}
		}
	}()
	defer func() {
		stop.Store(true)
		<-done
	}()

	tmpDir := t.TempDir()
	outPNG := filepath.Join(tmpDir, "captured", "vcam_sample.png")
	var stdout bytes.Buffer
	if err := runVerify(virtualcam.BackendOBSSharedMem, outPNG, 3*time.Second, &stdout); err != nil {
		t.Fatalf("runVerify failed: %v\nstdout: %s", err, stdout.String())
	}

	var report virtualcam.VerifyReport
	if err := json.Unmarshal(stdout.Bytes(), &report); err != nil {
		t.Fatalf("failed to parse vcam_verify JSON stdout: %v\nraw: %s", err, stdout.String())
	}
	if !report.LiveStreamValid || report.Width != width || report.Height != height || report.FramesAdvanced == 0 {
		t.Fatalf("unexpected CLI VerifyReport: %+v", report)
	}
	st, err := os.Stat(outPNG)
	if err != nil || st.Size() == 0 {
		t.Fatalf("expected non-empty PNG written to %s (err=%v)", outPNG, err)
	}
}
