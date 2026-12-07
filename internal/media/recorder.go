package media

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"fisheye_lens/internal/model"
	"fisheye_lens/internal/virtualcam"
)

// Recorder 通过标准输入管道将实时合成的原始视频帧送入 FFmpeg 硬件或软件编码子进程。
type Recorder struct {
	mu          sync.Mutex
	active      bool
	outputPath  string
	startedAt   time.Time
	width       int
	height      int
	fps         int
	inputFmt    uint8
	cmd         *exec.Cmd
	stdin       io.WriteCloser
	frameCh     chan []byte
	pool        sync.Pool
	doneCh      chan struct{}
	scratchNV12 []byte
}

func NewRecorder() *Recorder {
	return &Recorder{}
}

func (r *Recorder) Start(videoCfg model.VideoOutputConfig, encCfg model.EncoderRecordConfig, inputFormat uint8) (string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.active {
		return r.outputPath, errors.New("录制已在运行中")
	}

	ffmpegPath, ok := ResolveFFmpegPath()
	if !ok {
		return "", errors.New("未检测到 ffmpeg，请执行 `winget install Gyan.FFmpeg` 或将 ffmpeg.exe 放入 bin/ 目录")
	}

	outDir := encCfg.OutputDir
	if outDir == "" {
		outDir = "recordings"
	}
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return "", fmt.Errorf("创建录制目录失败: %w", err)
	}

	ext := encCfg.Container
	if ext != "mkv" && ext != "mp4" {
		ext = "mp4"
	}
	filename := fmt.Sprintf("fisheye_%s.%s", time.Now().Format("20060102_150405"), ext)
	fullPath, err := filepath.Abs(filepath.Join(outDir, filename))
	if err != nil {
		return "", err
	}

	width := videoCfg.CanvasWidth & ^1
	height := videoCfg.CanvasHeight & ^1
	fps := videoCfg.FPS
	if fps <= 0 {
		fps = 30
	}

	pixFmt := "nv12"
	frameBytes := width * height * 3 / 2
	if inputFormat == virtualcam.FrameFormatRGBA {
		pixFmt = "rgba"
		frameBytes = width * height * 4
	}

	bitrate := encCfg.BitrateKbps
	if bitrate < 500 {
		bitrate = 8000
	}
	gop := fps * max(1, encCfg.KeyframeIntervalSec)

	args := []string{
		"-y",
		"-hide_banner",
		"-loglevel", "warning",
		"-f", "rawvideo",
		"-pix_fmt", pixFmt,
		"-s", fmt.Sprintf("%dx%d", width, height),
		"-r", strconv.Itoa(fps),
		"-i", "pipe:0",
		"-c:v", encCfg.Encoder,
		"-b:v", fmt.Sprintf("%dk", bitrate),
		"-maxrate", fmt.Sprintf("%dk", bitrate),
		"-bufsize", fmt.Sprintf("%dk", bitrate*2),
		"-g", strconv.Itoa(gop),
		"-pix_fmt", "yuv420p",
	}
	if ext == "mp4" {
		args = append(args, "-movflags", "+faststart")
	}
	args = append(args, fullPath)

	cmd := exec.Command(ffmpegPath, args...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return "", err
	}
	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		return "", fmt.Errorf("启动 FFmpeg 编码器 (%s) 失败: %w", encCfg.Encoder, err)
	}

	r.active = true
	r.outputPath = fullPath
	r.startedAt = time.Now()
	r.width = width
	r.height = height
	r.fps = fps
	r.inputFmt = inputFormat
	r.cmd = cmd
	r.stdin = stdin
	r.frameCh = make(chan []byte, 8)
	r.doneCh = make(chan struct{})
	r.pool = sync.Pool{
		New: func() any {
			return make([]byte, frameBytes)
		},
	}

	go r.writeLoop(stdin, cmd, r.frameCh, r.doneCh)
	return fullPath, nil
}

func (r *Recorder) writeLoop(stdin io.WriteCloser, cmd *exec.Cmd, ch <-chan []byte, done chan<- struct{}) {
	defer close(done)
	for buf := range ch {
		_, err := stdin.Write(buf)
		r.pool.Put(buf)
		if err != nil {
			break
		}
	}
	_ = stdin.Close()
	_ = cmd.Wait()
}

// PushFrame 以非阻塞方式将视频帧投递至录制队列，磁盘编码偶发拥堵时主动丢弃录制帧，
// 避免拖慢虚拟摄像头实时推流主路径。
func (r *Recorder) PushFrame(payload []byte, format uint8) {
	r.mu.Lock()
	if !r.active || format != r.inputFmt {
		r.mu.Unlock()
		return
	}
	ch := r.frameCh
	buf := r.pool.Get().([]byte)
	if len(payload) < len(buf) {
		r.pool.Put(buf)
		r.mu.Unlock()
		return
	}
	copy(buf, payload[:len(buf)])
	select {
	case ch <- buf:
	default:
		// 录制缓冲已满时丢弃当前录制帧，优先保障虚拟摄像头推流不卡顿
		r.pool.Put(buf)
	}
	r.mu.Unlock()
}

func (r *Recorder) Stop() (string, error) {
	r.mu.Lock()
	if !r.active {
		r.mu.Unlock()
		return "", nil
	}
	r.active = false
	outPath := r.outputPath
	close(r.frameCh)
	done := r.doneCh
	r.mu.Unlock()

	if done != nil {
		<-done
	}
	return outPath, nil
}

func (r *Recorder) Status() (active bool, path string, elapsedSec int64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.active {
		return false, r.outputPath, 0
	}
	return true, r.outputPath, int64(time.Since(r.startedAt).Seconds())
}
