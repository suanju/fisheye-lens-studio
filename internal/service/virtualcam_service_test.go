package service

import (
	"strings"
	"sync"
	"testing"
	"time"

	"fisheye_lens/internal/frameserver"
	"fisheye_lens/internal/model"
	"fisheye_lens/internal/virtualcam"
)

func TestVirtualCamServiceRapidStartStopAndConcurrentFrames(t *testing.T) {
	releaseLock, lockErr := virtualcam.AcquireFisheyeTestLock(15 * time.Second)
	if lockErr != nil {
		t.Fatalf("AcquireFisheyeTestLock failed: %v", lockErr)
	}
	defer releaseLock()

	hub, err := frameserver.NewHub()
	if err != nil {
		t.Fatalf("NewHub failed: %v", err)
	}
	defer hub.Close()

	svc := NewVirtualCamService(hub, nil)
	defer svc.Stop()

	const (
		w = 320
		h = 180
	)
	nv12 := make([]byte, w*h*3/2)
	for i := 0; i < w*h; i++ {
		nv12[i] = 160
	}
	for i := w * h; i < len(nv12); i++ {
		nv12[i] = 128
	}

	cfg := model.DefaultVideoOutputConfig()
	cfg.CanvasWidth = w
	cfg.CanvasHeight = h
	cfg.FPS = 60

	for round := 0; round < 5; round++ {
		tel, err := svc.Start(virtualcam.BackendFisheyeDedicated, cfg)
		if err != nil {
			if strings.Contains(err.Error(), "占用") {
				t.Skipf("Fisheye Lens Camera currently streaming in another live instance: %v", err)
			}
			t.Fatalf("round %d Start failed: %v", round, err)
		}
		if !tel.VirtualCamActive || tel.VirtualCamBackend != virtualcam.BackendFisheyeDedicated {
			t.Fatalf("round %d unexpected Start telemetry: %+v", round, tel)
		}

		// Bomb onFramePacket concurrently while Stop() is invoked
		var wg sync.WaitGroup
		stopFeed := make(chan struct{})
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-stopFeed:
					return
				default:
					svc.onFramePacket(w, h, virtualcam.FrameFormatNV12, 0, nv12, uint64(time.Now().UnixNano()/100))
					time.Sleep(2 * time.Millisecond)
				}
			}
		}()

		time.Sleep(40 * time.Millisecond)
		tStop := time.Now()
		if err := svc.Stop(); err != nil {
			close(stopFeed)
			wg.Wait()
			t.Fatalf("round %d Stop failed: %v", round, err)
		}
		stopDur := time.Since(tStop)
		close(stopFeed)
		wg.Wait()

		if stopDur > 500*time.Millisecond {
			t.Fatalf("round %d Stop took too long: %v", round, stopDur)
		}

		after := svc.GetTelemetry()
		if after.VirtualCamActive {
			t.Fatalf("round %d expected VirtualCamActive=false after Stop()", round)
		}
		if after.LastError != "" {
			t.Fatalf("round %d Stop() race polluted LastError: %q", round, after.LastError)
		}
	}
}

func TestVirtualCamServiceHotReconfigureFisheyeZeroBlink(t *testing.T) {
	releaseLock, lockErr := virtualcam.AcquireFisheyeTestLock(15 * time.Second)
	if lockErr != nil {
		t.Fatalf("AcquireFisheyeTestLock failed: %v", lockErr)
	}
	defer releaseLock()

	hub, err := frameserver.NewHub()
	if err != nil {
		t.Fatalf("NewHub failed: %v", err)
	}
	defer hub.Close()

	svc := NewVirtualCamService(hub, nil)
	defer svc.Stop()

	cfg := model.DefaultVideoOutputConfig()
	cfg.CanvasWidth = 320
	cfg.CanvasHeight = 180
	cfg.FPS = 30

	if _, err := svc.Start(virtualcam.BackendFisheyeDedicated, cfg); err != nil {
		if strings.Contains(err.Error(), "占用") {
			t.Skipf("Fisheye Lens Camera currently streaming in another live instance: %v", err)
		}
		t.Fatalf("Start failed: %v", err)
	}

	// 热切换至竖屏 180x320 @ 60fps，不应断开推流或触发占用报错
	cfg.CanvasWidth = 180
	cfg.CanvasHeight = 320
	cfg.FPS = 60
	if err := svc.UpdateVideoConfig(cfg); err != nil {
		t.Fatalf("UpdateVideoConfig hot-reconfigure failed: %v", err)
	}

	tel := svc.GetTelemetry()
	if !tel.VirtualCamActive || tel.CanvasWidth != 180 || tel.CanvasHeight != 320 || tel.TargetFPS != 60 || tel.LastError != "" {
		t.Fatalf("unexpected telemetry after hot-reconfigure: %+v", tel)
	}
}

func TestBuildVirtualCamPreflightPriorityAndPermissions(t *testing.T) {
	t.Run("primary fisheye system-registered ready", func(t *testing.T) {
		drivers := []model.VirtualCamDriverStatus{
			{
				Backend:           virtualcam.BackendFisheyeDedicated,
				DisplayName:       virtualcam.FisheyeVirtualCamDisplayName,
				Registered:        true,
				SystemRegistered:  true,
				UserRegistered:    true,
				RegistrationScope: model.DriverScopeSystem,
				Recommended:       true,
				DLLPath:           `C:\Drivers\FisheyeLensCam64.dll`,
			},
		}
		pf := BuildVirtualCamPreflight(virtualcam.BackendFisheyeDedicated, drivers)
		if !pf.IsPrimaryTarget || pf.TargetBackend != virtualcam.BackendFisheyeDedicated {
			t.Fatalf("expected primary fisheye target, got %+v", pf)
		}
		if pf.NeedsPermission || pf.ShouldSwitchPrimary || pf.FallbackUnavailable {
			t.Fatalf("expected ready without prompt, got %+v", pf)
		}
		if pf.RegistrationScope != model.DriverScopeSystem {
			t.Fatalf("expected system scope, got %q", pf.RegistrationScope)
		}
	})

	t.Run("primary fisheye hkcu user-only needs admin upgrade with user fallback", func(t *testing.T) {
		drivers := []model.VirtualCamDriverStatus{
			{
				Backend:           virtualcam.BackendFisheyeDedicated,
				DisplayName:       virtualcam.FisheyeVirtualCamDisplayName,
				Registered:        true,
				SystemRegistered:  false,
				UserRegistered:    true,
				RegistrationScope: model.DriverScopeUser,
				Recommended:       true,
				NeedsAdminUpgrade: true,
				DLLPath:           `C:\Drivers\FisheyeLensCam64.dll`,
			},
		}
		pf := BuildVirtualCamPreflight("", drivers)
		if pf.RequestedBackend != virtualcam.BackendFisheyeDedicated || pf.TargetBackend != virtualcam.BackendFisheyeDedicated {
			t.Fatalf("expected empty backend to default to fisheye-vcam, got %+v", pf)
		}
		if !pf.NeedsPermission || !pf.CanFallbackUserMode || pf.RegistrationScope != model.DriverScopeUser {
			t.Fatalf("expected NeedsPermission=true & CanFallbackUserMode=true, got %+v", pf)
		}
	})

	t.Run("primary fisheye unregistered blocks user fallback", func(t *testing.T) {
		drivers := []model.VirtualCamDriverStatus{
			{
				Backend:           virtualcam.BackendFisheyeDedicated,
				DisplayName:       virtualcam.FisheyeVirtualCamDisplayName,
				Registered:        false,
				SystemRegistered:  false,
				UserRegistered:    false,
				RegistrationScope: model.DriverScopeNone,
				Recommended:       true,
				NeedsAdminUpgrade: true,
				DLLPath:           `C:\Drivers\FisheyeLensCam64.dll`,
			},
		}
		pf := BuildVirtualCamPreflight(virtualcam.BackendFisheyeDedicated, drivers)
		if !pf.NeedsPermission || pf.CanFallbackUserMode || pf.RegistrationScope != model.DriverScopeNone {
			t.Fatalf("expected NeedsPermission=true & CanFallbackUserMode=false, got %+v", pf)
		}
	})

	t.Run("fallback obs ready prompts switch to primary fisheye", func(t *testing.T) {
		drivers := []model.VirtualCamDriverStatus{
			{
				Backend:           virtualcam.BackendFisheyeDedicated,
				DisplayName:       virtualcam.FisheyeVirtualCamDisplayName,
				Registered:        true,
				SystemRegistered:  true,
				UserRegistered:    true,
				RegistrationScope: model.DriverScopeSystem,
				Recommended:       true,
			},
			{
				Backend:           virtualcam.BackendOBSSharedMem,
				DisplayName:       "OBS Virtual Camera",
				Registered:        true,
				SystemRegistered:  true,
				RegistrationScope: model.DriverScopeSystem,
			},
		}
		pf := BuildVirtualCamPreflight(virtualcam.BackendOBSSharedMem, drivers)
		if !pf.ShouldSwitchPrimary || pf.FallbackUnavailable || pf.NeedsPermission {
			t.Fatalf("expected ShouldSwitchPrimary=true, FallbackUnavailable=false, NeedsPermission=false, got %+v", pf)
		}
		if pf.TargetBackend != virtualcam.BackendFisheyeDedicated {
			t.Fatalf("expected target fisheye-vcam, got %q", pf.TargetBackend)
		}
	})

	t.Run("fallback obs occupied externally flags unavailable and needs permission", func(t *testing.T) {
		drivers := []model.VirtualCamDriverStatus{
			{
				Backend:           virtualcam.BackendFisheyeDedicated,
				DisplayName:       virtualcam.FisheyeVirtualCamDisplayName,
				Registered:        true,
				SystemRegistered:  false,
				UserRegistered:    true,
				RegistrationScope: model.DriverScopeUser,
				Recommended:       true,
			},
			{
				Backend:            virtualcam.BackendOBSSharedMem,
				DisplayName:        "OBS Virtual Camera",
				Registered:         true,
				SystemRegistered:   true,
				RegistrationScope:  model.DriverScopeSystem,
				OccupiedExternally: true,
			},
		}
		pf := BuildVirtualCamPreflight(virtualcam.BackendOBSSharedMem, drivers)
		if !pf.ShouldSwitchPrimary || !pf.FallbackUnavailable || !pf.NeedsPermission {
			t.Fatalf("expected ShouldSwitchPrimary, FallbackUnavailable, NeedsPermission all true, got %+v", pf)
		}
	})
}
