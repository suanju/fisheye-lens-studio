package frameserver

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"io"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

const (
	// PacketMagic 帧头魔数 "FHYE" (0x46485945)，用于校验合法的二进制视频帧数据包。
	PacketMagic      uint32 = 0x46485945
	PacketHeaderSize int    = 16
	MaxFrameBytes    int    = 3840 * 2160 * 4 + PacketHeaderSize
)

// FrameConsumer 用于零 JSON/Base64 开销地接收解析后的原始 NV12/RGBA 视频帧。
type FrameConsumer func(width, height int, format uint8, seq uint32, payload []byte, ts100ns uint64)

// Hub 同时管理本地回环二进制 WebSocket 服务与 HTTP 二进制 POST 处理器
// （可直接挂载至 Wails v3 的 AssetServer），实现零拷贝高频帧分发。
type Hub struct {
	token       string
	wsURL       string
	listener    net.Listener
	httpSrv     *http.Server
	mu          sync.RWMutex
	consumers   []FrameConsumer
	framesTotal atomic.Uint64
	framesDrop  atomic.Uint64
	fpsBits     atomic.Uint64
	latencyMicros atomic.Int64

	windowStartUnixNano atomic.Int64
	windowFrames        atomic.Uint64
}

func NewHub() (*Hub, error) {
	tokBytes := make([]byte, 16)
	_, _ = rand.Read(tokBytes)
	token := hex.EncodeToString(tokBytes)

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}

	h := &Hub{
		token:    token,
		listener: ln,
		wsURL:    "ws://" + ln.Addr().String() + "/ws/frames?token=" + token,
	}
	h.windowStartUnixNano.Store(time.Now().UnixNano())

	mux := http.NewServeMux()
	mux.HandleFunc("/ws/frames", h.handleWebSocket)
	mux.HandleFunc("/push", h.handleHTTPPush)

	h.httpSrv = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		_ = h.httpSrv.Serve(ln)
	}()

	return h, nil
}

func (h *Hub) WSURL() string { return h.wsURL }
func (h *Hub) Token() string { return h.token }

func (h *Hub) AddConsumer(fn FrameConsumer) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.consumers = append(h.consumers, fn)
}

func (h *Hub) Close() error {
	if h.httpSrv != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		return h.httpSrv.Shutdown(ctx)
	}
	return nil
}

// ServeHTTP 使 Hub 可直接挂载到 Wails v3 AssetServer 的 `/api/frames` 路由上。
func (h *Hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h.handleHTTPPush(w, r)
}

func (h *Hub) handleWebSocket(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("token") != h.token {
		http.Error(w, "未授权的视频帧流令牌", http.StatusUnauthorized)
		return
	}

	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true, // 仅限带会话令牌校验的 127.0.0.1 本地回环连接
	})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(int64(MaxFrameBytes))

	ctx := r.Context()
	for {
		typ, data, readErr := conn.Read(ctx)
		if readErr != nil {
			return
		}
		if typ != websocket.MessageBinary {
			continue
		}
		h.processPacket(data)
	}
}

func (h *Hub) handleHTTPPush(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	if tok := r.Header.Get("X-Frame-Token"); tok != "" && tok != h.token {
		http.Error(w, "无效令牌", http.StatusUnauthorized)
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, int64(MaxFrameBytes)))
	if err != nil {
		h.framesDrop.Add(1)
		http.Error(w, "读取帧数据失败", http.StatusBadRequest)
		return
	}
	h.processPacket(body)
	w.WriteHeader(http.StatusNoContent)
}

// 二进制视频帧数据包布局（16 字节小端序帧头）：
// [0..3]   uint32 魔数 (0x46485945 "FHYE")
// [4..5]   uint16 画面宽度
// [6..7]   uint16 画面高度
// [8]      uint8  像素格式 (1 = NV12, 2 = RGBA)
// [9..11]  uint8[3] 保留字节
// [12..15] uint32 递增帧序号
// [16..]   原始像素字节载荷
func (h *Hub) processPacket(pkt []byte) {
	start := time.Now()
	if len(pkt) <= PacketHeaderSize {
		h.framesDrop.Add(1)
		return
	}

	magic := binary.LittleEndian.Uint32(pkt[0:4])
	if magic != PacketMagic {
		h.framesDrop.Add(1)
		return
	}

	width := int(binary.LittleEndian.Uint16(pkt[4:6]))
	height := int(binary.LittleEndian.Uint16(pkt[6:8]))
	format := pkt[8]
	seq := binary.LittleEndian.Uint32(pkt[12:16])
	payload := pkt[PacketHeaderSize:]

	ts100ns := uint64(start.UnixNano() / 100)

	h.mu.RLock()
	consumers := h.consumers
	h.mu.RUnlock()

	for _, fn := range consumers {
		fn(width, height, format, seq, payload, ts100ns)
	}

	h.framesTotal.Add(1)
	h.latencyMicros.Store(time.Since(start).Microseconds())

	// 约 1 秒滑动窗口计算实时输入帧率（FPS）
	winCount := h.windowFrames.Add(1)
	nowNano := time.Now().UnixNano()
	prevStart := h.windowStartUnixNano.Load()
	elapsed := nowNano - prevStart
	if elapsed >= int64(time.Second) {
		if h.windowStartUnixNano.CompareAndSwap(prevStart, nowNano) {
			h.windowFrames.Store(0)
			fps := float64(winCount) * float64(time.Second) / float64(elapsed)
			h.fpsBits.Store(uint64(fps * 100))
		}
	}
}

func (h *Hub) Stats() (sent uint64, dropped uint64, actualFPS float64, latencyMs float64) {
	sent = h.framesTotal.Load()
	dropped = h.framesDrop.Load()
	actualFPS = float64(h.fpsBits.Load()) / 100.0
	latencyMs = float64(h.latencyMicros.Load()) / 1000.0
	return
}
