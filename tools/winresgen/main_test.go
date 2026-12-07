package main

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

func TestGenerateSysoFromProjectAssets(t *testing.T) {
	root := filepath.Join("..", "..")
	iconPath := filepath.Join(root, "build", "windows", "icon.ico")
	manifestPath := filepath.Join(root, "build", "windows", "wails.exe.manifest")
	infoPath := filepath.Join(root, "build", "windows", "info.json")

	for _, arch := range []string{"amd64", "arm64"} {
		out := filepath.Join(t.TempDir(), "rsrc_windows_"+arch+".syso")
		if err := generateSyso(arch, iconPath, manifestPath, infoPath, out); err != nil {
			t.Fatalf("generateSyso(%s) failed: %v", arch, err)
		}
		data, err := os.ReadFile(out)
		if err != nil {
			t.Fatalf("read generated syso: %v", err)
		}
		if len(data) < 60 {
			t.Fatalf("generated syso too small: %d bytes", len(data))
		}
		machine := binary.LittleEndian.Uint16(data[0:2])
		wantMachine := supportedArchs[arch].machine
		if machine != wantMachine {
			t.Fatalf("arch %s machine = 0x%04x, want 0x%04x", arch, machine, wantMachine)
		}
		if got := string(data[20:25]); got != ".rsrc" {
			t.Fatalf("section name = %q, want .rsrc", got)
		}
		if !bytes.Contains(data, []byte{0xBD, 0x04, 0xEF, 0xFE}) {
			t.Fatalf("missing VS_FIXEDFILEINFO signature in syso")
		}
		if !bytes.Contains(data, []byte("permonitorv2")) {
			t.Fatalf("missing DPI awareness manifest in syso")
		}
	}
}

func TestParseQuadVersion(t *testing.T) {
	got, err := parseQuadVersion("1.2.3")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := [4]uint16{1, 2, 3, 0}
	if got != want {
		t.Fatalf("parseQuadVersion(1.2.3) = %v, want %v", got, want)
	}
}
