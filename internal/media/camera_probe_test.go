package media

import (
	"strings"
	"testing"

	"fisheye_lens/internal/model"
)

func TestDeduplicateDirectShowDevices(t *testing.T) {
	input := []model.DirectShowDevice{
		{Name: "  Insta360 Link 2 Pro  ", AlternativeName: ""},
		{Name: "insta360 link 2 pro", AlternativeName: `USB\VID_2E1A&PID_4C06&MI_00\7&7e218bd&1&0000`},
		{Name: "", AlternativeName: "ignored"},
		{Name: "HDMI Capture Card", AlternativeName: `USB\VID_1234&PID_5678\1`},
	}

	got := DeduplicateDirectShowDevices(input)
	if len(got) != 2 {
		t.Fatalf("expected 2 deduplicated devices, got %d: %+v", len(got), got)
	}
	if got[0].Name != "Insta360 Link 2 Pro" {
		t.Fatalf("unexpected first device name: %q", got[0].Name)
	}
	if got[0].AlternativeName == "" {
		t.Fatalf("expected AlternativeName to be enriched from second entry, got empty")
	}
}

func TestProbeNativeVideoDevicesAndEncoders(t *testing.T) {
	native := ProbeNativeVideoDevices()
	t.Logf("Native Windows camera probe found %d connected video device(s): %+v", len(native), native)

	seen := make(map[string]bool, len(native))
	for _, dev := range native {
		if strings.TrimSpace(dev.Name) == "" {
			t.Fatalf("device returned with empty Name: %+v", dev)
		}
		key := strings.ToLower(dev.Name)
		if seen[key] {
			t.Fatalf("duplicate camera name returned: %q", dev.Name)
		}
		seen[key] = true
	}

	ffmpegPath, available, encoders, hwAccels, devices := ProbeEncodersAndDevices()
	t.Logf("ProbeEncodersAndDevices: ffmpegAvailable=%v path=%q encoders=%v hwAccels=%v devices=%+v",
		available, ffmpegPath, encoders, hwAccels, devices)
	if len(encoders) == 0 {
		t.Fatalf("expected non-empty encoders list")
	}
	if len(hwAccels) == 0 {
		t.Fatalf("expected non-empty hwAccels list")
	}
	if len(native) > 0 && len(devices) == 0 {
		t.Fatalf("expected ProbeEncodersAndDevices to include native cameras even without FFmpeg")
	}
}
