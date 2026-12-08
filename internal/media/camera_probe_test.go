package media

import (
	"strings"
	"testing"

	"fisheye_lens/internal/model"
)

func TestClassifyVideoDevice(t *testing.T) {
	tests := []struct {
		name           string
		devName        string
		devInstance    string
		clsid          string
		driverPath     string
		isDShowFilter  bool
		wantVirtual    bool
		wantKind       string
		wantBackend    string
	}{
		{
			name:        "USB physical camera",
			devName:     "Insta360 Link 2 Pro",
			devInstance: `USB\VID_2E1A&PID_4C06&MI_00\7&7e218bd&1&0000`,
			wantVirtual: false,
			wantKind:    model.DeviceKindPhysical,
		},
		{
			name:          "Dedicated Fisheye Lens Camera by CLSID",
			devName:       "Fisheye Lens Camera",
			clsid:         "{F158E7E1-4C45-4E53-9A1B-7F8E2D3C4B01}",
			driverPath:    `C:\Users\demo\AppData\Roaming\FisheyeLensStudio\drivers\FisheyeLensCam64.dll`,
			isDShowFilter: true,
			wantVirtual:   true,
			wantKind:      model.DeviceKindSelfOutput,
			wantBackend:   "fisheye-vcam",
		},
		{
			name:          "OBS Virtual Camera by CLSID",
			devName:       "OBS Virtual Camera",
			clsid:         "{A3FCE0F5-3493-419F-958A-ABA1250EC20B}",
			driverPath:    `C:\Program Files\obs-studio\data\obs-plugins\win-dshow\obs-virtualcam-module64.dll`,
			isDShowFilter: true,
			wantVirtual:   true,
			wantKind:      model.DeviceKindSelfOutput,
			wantBackend:   "obs-sharedmem",
		},
		{
			name:          "UnityCapture by CLSID",
			devName:       "Unity Video Capture",
			clsid:         "{5C2CD55C-92AD-4999-8666-912BD3E70001}",
			isDShowFilter: true,
			wantVirtual:   true,
			wantKind:      model.DeviceKindSelfOutput,
			wantBackend:   "unity-capture",
		},
		{
			name:          "Insta360 companion virtual camera",
			devName:       "Insta360 Virtual Camera",
			clsid:         "{B6FB98A8-05A4-49DC-99E4-11905FD7E26F}",
			driverPath:    `C:\Program Files\Insta360 Link Controller\VirtualCamClient\X64\VirtualCamClient.dll`,
			isDShowFilter: true,
			wantVirtual:   true,
			wantKind:      model.DeviceKindCompanionVirtual,
		},
		{
			name:          "WebcastMate third-party virtual camera",
			devName:       "WebcastMate VirtualCamera",
			clsid:         "{0C36C4D6-8672-4C6E-A446-CDEC9D0CB1A7}",
			isDShowFilter: true,
			wantVirtual:   true,
			wantKind:      model.DeviceKindThirdPartyVirtual,
		},
		{
			name:          "AMD Privacy View placeholder",
			devName:       "AMD Privacy View camera",
			clsid:         "{99621C9D-7C66-4B70-86D1-E0CE7A8D7463}",
			driverPath:    `C:\Program Files\AMD\AMD Privacy View\ewvcam\APV\x64\eyeware_vcam.dll`,
			isDShowFilter: true,
			wantVirtual:   true,
			wantKind:      model.DeviceKindPrivacyPlaceholder,
		},
		{
			name:          "Unknown user-mode DirectShow filter detected as virtual",
			devName:       "Custom Studio Bridge",
			clsid:         "{11111111-2222-3333-4444-555555555555}",
			driverPath:    `C:\Program Files\Custom\bridge_vcam.dll`,
			isDShowFilter: true,
			wantVirtual:   true,
			wantKind:      model.DeviceKindThirdPartyVirtual,
		},
		{
			name:        "Software PnP enumerator detected as virtual",
			devName:     "Windows Frame Server Virtual Cam",
			devInstance: `SWD\DEV_0001\0000`,
			wantVirtual: true,
			wantKind:    model.DeviceKindThirdPartyVirtual,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotVirt, gotKind, gotBackend := ClassifyVideoDevice(
				tc.devName, tc.devInstance, tc.clsid, tc.driverPath, tc.isDShowFilter,
			)
			if gotVirt != tc.wantVirtual || gotKind != tc.wantKind || gotBackend != tc.wantBackend {
				t.Fatalf("ClassifyVideoDevice(%q) = (virt=%v, kind=%q, backend=%q), want (virt=%v, kind=%q, backend=%q)",
					tc.devName, gotVirt, gotKind, gotBackend, tc.wantVirtual, tc.wantKind, tc.wantBackend)
			}
		})
	}
}

func TestDeduplicateDirectShowDevices(t *testing.T) {
	input := []model.DirectShowDevice{
		{Name: "  Insta360 Link 2 Pro  ", AlternativeName: ""},
		{Name: "insta360 link 2 pro", AlternativeName: `USB\VID_2E1A&PID_4C06&MI_00\7&7e218bd&1&0000`, DeviceKind: model.DeviceKindPhysical},
		{Name: "", AlternativeName: "ignored"},
		{Name: "HDMI Capture Card", AlternativeName: `USB\VID_1234&PID_5678\1`},
		{Name: "OBS Virtual Camera", AlternativeName: ""},
		{Name: "obs virtual camera", CLSID: "{A3FCE0F5-3493-419F-958A-ABA1250EC20B}", IsVirtual: true, DeviceKind: model.DeviceKindSelfOutput, OutputBackend: "obs-sharedmem"},
	}

	got := DeduplicateDirectShowDevices(input)
	if len(got) != 3 {
		t.Fatalf("expected 3 deduplicated devices, got %d: %+v", len(got), got)
	}
	if got[0].Name != "Insta360 Link 2 Pro" {
		t.Fatalf("unexpected first device name: %q", got[0].Name)
	}
	if got[0].AlternativeName == "" || got[0].IsVirtual || got[0].DeviceKind != model.DeviceKindPhysical {
		t.Fatalf("expected physical metadata to be preserved, got %+v", got[0])
	}
	if got[2].DeviceKind != model.DeviceKindSelfOutput || got[2].OutputBackend != "obs-sharedmem" || got[2].CLSID == "" {
		t.Fatalf("expected OBS virtual camera CLSID metadata to be merged, got %+v", got[2])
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
