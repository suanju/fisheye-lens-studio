package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"time"

	"fisheye_lens/internal/virtualcam"
)

func runVerify(outPath string, timeout time.Duration, stdout io.Writer) error {
	report, img, sampleErr := virtualcam.ReadOBSVirtualCamSample(timeout)

	if img != nil && outPath != "" {
		absOut, err := filepath.Abs(outPath)
		if err != nil {
			return fmt.Errorf("failed to resolve output path %q: %w", outPath, err)
		}
		if err := os.MkdirAll(filepath.Dir(absOut), 0o755); err != nil {
			return fmt.Errorf("failed to create output directory: %w", err)
		}
		f, err := os.Create(absOut)
		if err != nil {
			return fmt.Errorf("failed to create PNG file %q: %w", absOut, err)
		}
		if encErr := png.Encode(f, img); encErr != nil {
			_ = f.Close()
			return fmt.Errorf("failed to encode PNG %q: %w", absOut, encErr)
		}
		if closeErr := f.Close(); closeErr != nil {
			return fmt.Errorf("failed to close PNG %q: %w", absOut, closeErr)
		}
		report.OutputPNG = absOut
	}

	enc := json.NewEncoder(stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(report); err != nil {
		return fmt.Errorf("failed to encode VerifyReport JSON: %w", err)
	}

	if sampleErr != nil {
		return sampleErr
	}
	if !report.LiveStreamValid {
		return errors.New("stream is not valid/live")
	}
	return nil
}

func main() {
	outPath := flag.String("out", "", "可选：将从 OBSVirtualCamVideo 采集到的帧保存为 PNG 文件的路径")
	timeout := flag.Duration("timeout", 5*time.Second, "等待 OBSVirtualCamVideo 实时视频流就绪的最长超时时间")
	flag.Parse()

	if err := runVerify(*outPath, *timeout, os.Stdout); err != nil {
		fmt.Fprintf(os.Stderr, "vcam_verify 校验失败: %v\n", err)
		os.Exit(1)
	}
}
