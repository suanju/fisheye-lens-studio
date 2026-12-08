package frameserver

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"
)

const (
	// PacketMagic 帧头魔数 "FHYE" (0x46485945)，用于校验合法的二进制视频帧数据包。
	PacketMagic      uint32 = 0x46485945
	PacketHeaderSize int    = 16
	MaxFrameBytes    int    = 3840*2160*4 + PacketHeaderSize

	wsRFC6455GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
)

// FrameConsumer 用于零 JSON/Base64 开销地接收解析后的原始 NV12/RGBA 视频帧。
type FrameConsumer func(width, height int, format uint8, seq uint32, payload []byte, ts100ns uint64)

// Hub 同时管理本地回环二进制 WebSocket 服务与 HTTP 二进制 POST 处理器
// （可直接挂载至 Wails v3 的 AssetServer），实现零拷贝高频帧分发。
type Hub struct {
	token     string
	wsURL     string
	bridgeURL string
	listener  net.Listener
	httpSrv   *http.Server

	mu        sync.RWMutex
	consumers []FrameConsumer

	// 串行化多连接/多 Worker 并发帧分发与序号保序，防止旧帧倒流或共享内存写入竞争
	dispatchMu sync.Mutex
	lastSeq    uint32

	// 追踪已 Hijack 的高吞吐 WebSocket 连接，确保 Hub.Close() 能即时释放全部连接
	connMu      sync.Mutex
	activeConns map[net.Conn]struct{}

	framesTotal   atomic.Uint64
	framesDrop    atomic.Uint64
	fpsBits       atomic.Uint64
	latencyMicros atomic.Int64

	windowStartUnixNano atomic.Int64
	windowFrames        atomic.Uint64
	lastFrameUnixNano   atomic.Int64
}

type fastLoopbackListener struct {
	net.Listener
}

func (l *fastLoopbackListener) Accept() (net.Conn, error) {
	conn, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}
	if tc, ok := conn.(*net.TCPConn); ok {
		_ = tc.SetNoDelay(true)
		_ = tc.SetReadBuffer(8 * 1024 * 1024)
		_ = tc.SetWriteBuffer(4 * 1024 * 1024)
	}
	return conn, nil
}

func NewHub() (*Hub, error) {
	tokBytes := make([]byte, 16)
	_, _ = rand.Read(tokBytes)
	token := hex.EncodeToString(tokBytes)

	rawLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	ln := &fastLoopbackListener{Listener: rawLn}

	h := &Hub{
		token:       token,
		listener:    ln,
		wsURL:       "ws://" + ln.Addr().String() + "/ws/frames?token=" + token,
		bridgeURL:   "http://" + ln.Addr().String() + "/bridge?token=" + token,
		activeConns: make(map[net.Conn]struct{}),
	}
	h.windowStartUnixNano.Store(time.Now().UnixNano())

	mux := http.NewServeMux()
	mux.HandleFunc("/ws/frames", h.handleWebSocket)
	mux.HandleFunc("/push", h.handleHTTPPush)
	mux.HandleFunc("/bridge", h.handleBridgeHTML)
	mux.HandleFunc("/bridge-worker.js", h.handleBridgeWorkerJS)

	h.httpSrv = &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		_ = h.httpSrv.Serve(ln)
	}()

	return h, nil
}

func (h *Hub) WSURL() string     { return h.wsURL }
func (h *Hub) BridgeURL() string { return h.bridgeURL }
func (h *Hub) Token() string     { return h.token }

func (h *Hub) AddConsumer(fn FrameConsumer) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.consumers = append(h.consumers, fn)
}

func (h *Hub) trackConn(c net.Conn) {
	h.connMu.Lock()
	h.activeConns[c] = struct{}{}
	h.connMu.Unlock()
}

func (h *Hub) untrackConn(c net.Conn) {
	h.connMu.Lock()
	delete(h.activeConns, c)
	h.connMu.Unlock()
}

func (h *Hub) Close() error {
	h.connMu.Lock()
	for c := range h.activeConns {
		_ = c.Close()
	}
	clear(h.activeConns)
	h.connMu.Unlock()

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

// expectedPacketLength 根据 16 字节 FHYE 帧头解析该帧的总字节数（含帧头），
// 用于支持 64KB 分片 WebSocket 流式无拷贝拼帧，同时 100% 兼容单包整帧客户端。
func expectedPacketLength(hdr []byte) (int, bool) {
	if len(hdr) < PacketHeaderSize {
		return 0, false
	}
	if binary.LittleEndian.Uint32(hdr[0:4]) != PacketMagic {
		return 0, false
	}
	width := int(binary.LittleEndian.Uint16(hdr[4:6]))
	height := int(binary.LittleEndian.Uint16(hdr[6:8]))
	format := hdr[8]
	if width <= 0 || height <= 0 {
		return 0, false
	}
	var payloadLen int
	switch format {
	case 1: // NV12: Y(W*H) + UV(W*H/2)
		payloadLen = (width * height * 3) / 2
	case 2: // RGBA: W*H*4
		payloadLen = width * height * 4
	default:
		return 0, false
	}
	total := PacketHeaderSize + payloadLen
	if total <= PacketHeaderSize || total > MaxFrameBytes {
		return 0, false
	}
	return total, true
}

// unmaskFast 以 64-bit 字宽原地解除 RFC 6455 客户端掩码，吞吐量可达数 GB/s。
func unmaskFast(b []byte, mask [4]byte) {
	n := len(b)
	if n == 0 {
		return
	}
	m32 := binary.LittleEndian.Uint32(mask[:])
	m64 := uint64(m32) | (uint64(m32) << 32)
	i := 0
	for ; i+8 <= n; i += 8 {
		p := (*uint64)(unsafe.Pointer(&b[i]))
		*p ^= m64
	}
	for ; i < n; i++ {
		b[i] ^= mask[i&3]
	}
}

func computeWebSocketAccept(clientKey string) string {
	sum := sha1.Sum([]byte(strings.TrimSpace(clientKey) + wsRFC6455GUID))
	return base64.StdEncoding.EncodeToString(sum[:])
}

func (h *Hub) handleWebSocket(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("token") != h.token {
		http.Error(w, "未授权的视频帧流令牌", http.StatusUnauthorized)
		return
	}
	wantAck := r.URL.Query().Get("ack") == "1"
	wsKey := r.Header.Get("Sec-WebSocket-Key")
	if wsKey == "" {
		http.Error(w, "缺少 Sec-WebSocket-Key", http.StatusBadRequest)
		return
	}

	hj, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "当前连接不支持 WebSocket 升级", http.StatusInternalServerError)
		return
	}
	conn, _, err := hj.Hijack()
	if err != nil {
		return
	}
	h.trackConn(conn)
	defer func() {
		h.untrackConn(conn)
		_ = conn.Close()
	}()

	if tc, ok := conn.(*net.TCPConn); ok {
		_ = tc.SetNoDelay(true)
		_ = tc.SetReadBuffer(8 * 1024 * 1024)
		_ = tc.SetWriteBuffer(1 * 1024 * 1024)
	}

	accept := computeWebSocketAccept(wsKey)
	handshake := "HTTP/1.1 101 Switching Protocols\r\n" +
		"Upgrade: websocket\r\n" +
		"Connection: Upgrade\r\n" +
		"Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
	if _, err := conn.Write([]byte(handshake)); err != nil {
		return
	}

	// 512KB 大读缓冲 + 单连接复用拼帧缓冲（默认 4MB，按需扩展至 MaxFrameBytes）：
	// 消除 4KB 小块 syscall 与每帧 3~8MB 堆分配，支撑多 Worker 64KB 分片满速 220+ MB/s 零抖动接收。
	br := bufio.NewReaderSize(conn, 512*1024)
	const defaultFrameBufCap = 4 * 1024 * 1024
	const shrinkThresholdCap = 6 * 1024 * 1024
	frameBuf := make([]byte, 0, defaultFrameBufCap)
	expectedLen := 0
	smallFrameStreak := 0
	inBinaryMsg := false

	var hdr [14]byte
	var ctrlBuf [125]byte
	for {
		if _, err := io.ReadFull(br, hdr[:2]); err != nil {
			return
		}
		fin := (hdr[0] & 0x80) != 0
		opcode := hdr[0] & 0x0f
		masked := (hdr[1] & 0x80) != 0
		plen := uint64(hdr[1] & 0x7f)

		if plen == 126 {
			if _, err := io.ReadFull(br, hdr[2:4]); err != nil {
				return
			}
			plen = uint64(binary.BigEndian.Uint16(hdr[2:4]))
		} else if plen == 127 {
			if _, err := io.ReadFull(br, hdr[2:10]); err != nil {
				return
			}
			plen = binary.BigEndian.Uint64(hdr[2:10])
		}

		var mask [4]byte
		if masked {
			if _, err := io.ReadFull(br, mask[:]); err != nil {
				return
			}
		}

		// 处理 RFC 6455 控制帧（Close / Ping / Pong）
		if opcode >= 0x8 {
			if plen > uint64(len(ctrlBuf)) {
				return
			}
			if plen > 0 {
				if _, err := io.ReadFull(br, ctrlBuf[:plen]); err != nil {
					return
				}
				if masked {
					unmaskFast(ctrlBuf[:plen], mask)
				}
			}
			switch opcode {
			case 0x8: // Close
				_, _ = conn.Write([]byte{0x88, 0x00})
				return
			case 0x9: // Ping -> 回复 Pong
				pong := make([]byte, 2+plen)
				pong[0] = 0x8A
				pong[1] = byte(plen)
				copy(pong[2:], ctrlBuf[:plen])
				_, _ = conn.Write(pong)
			}
			continue
		}

		if plen > uint64(MaxFrameBytes) {
			h.framesDrop.Add(1)
			return
		}

		if opcode == 0x1 {
			// 忽略非二进制文本消息
			inBinaryMsg = false
			if plen > 0 {
				if _, err := io.CopyN(io.Discard, br, int64(plen)); err != nil {
					return
				}
			}
			continue
		}
		if opcode == 0x2 {
			inBinaryMsg = true
		} else if opcode != 0x0 || !inBinaryMsg {
			if plen > 0 {
				if _, err := io.CopyN(io.Discard, br, int64(plen)); err != nil {
					return
				}
			}
			continue
		}

		if plen == 0 {
			continue
		}

		need := len(frameBuf) + int(plen)
		if need > MaxFrameBytes {
			// 异常超长帧：丢弃并重置拼帧状态以迅速重新同步下一帧头
			h.framesDrop.Add(1)
			if _, err := io.CopyN(io.Discard, br, int64(plen)); err != nil {
				return
			}
			frameBuf = frameBuf[:0]
			expectedLen = 0
			continue
		}
		if need > cap(frameBuf) {
			nextCap := need
			if nextCap < cap(frameBuf)*2 {
				nextCap = cap(frameBuf) * 2
			}
			if nextCap > MaxFrameBytes {
				nextCap = MaxFrameBytes
			}
			grown := make([]byte, len(frameBuf), nextCap)
			copy(grown, frameBuf)
			frameBuf = grown
		}

		off := len(frameBuf)
		frameBuf = frameBuf[:need]
		if _, err := io.ReadFull(br, frameBuf[off:need]); err != nil {
			return
		}
		if masked {
			unmaskFast(frameBuf[off:need], mask)
		}

		// 若当前处于新帧起始，解析 FHYE 帧头获取精确总长度（兼容 64KB 分片流与单包整帧）
		if expectedLen == 0 && len(frameBuf) >= PacketHeaderSize {
			exp, valid := expectedPacketLength(frameBuf)
			if !valid {
				h.framesDrop.Add(1)
				frameBuf = frameBuf[:0]
				expectedLen = 0
				continue
			}
			expectedLen = exp
		}

		if expectedLen > 0 && len(frameBuf) >= expectedLen {
			var ackFrame [6]byte
			if wantAck {
				ackFrame[0] = 0x82 // FIN + Binary opcode
				ackFrame[1] = 0x04 // 4-byte payload (seq)
				copy(ackFrame[2:6], frameBuf[12:16])
			}
			h.processPacket(frameBuf[:expectedLen])
			if wantAck {
				_, _ = conn.Write(ackFrame[:])
			}
			rem := len(frameBuf) - expectedLen
			if rem > 0 {
				copy(frameBuf[:rem], frameBuf[expectedLen:])
				frameBuf = frameBuf[:rem]
				if rem >= PacketHeaderSize {
					if exp, valid := expectedPacketLength(frameBuf); valid {
						expectedLen = exp
					} else {
						frameBuf = frameBuf[:0]
						expectedLen = 0
					}
				} else {
					expectedLen = 0
				}
			} else {
				// 若此前因临时 RGBA/4K 扩容超过 6MB，连续 60 帧回到 <=4MB 后自动缩容释放堆内存
				if cap(frameBuf) > shrinkThresholdCap && expectedLen <= defaultFrameBufCap {
					smallFrameStreak++
					if smallFrameStreak >= 60 {
						frameBuf = make([]byte, 0, defaultFrameBufCap)
						smallFrameStreak = 0
					} else {
						frameBuf = frameBuf[:0]
					}
				} else {
					smallFrameStreak = 0
					frameBuf = frameBuf[:0]
				}
				expectedLen = 0
			}
		} else if fin && expectedLen == 0 && len(frameBuf) < PacketHeaderSize {
			// 孤立短无效包，直接丢弃
			h.framesDrop.Add(1)
			frameBuf = frameBuf[:0]
		}
	}
}

// handleBridgeHTML 提供同源本地回环中继页（挂载在隐藏 <iframe> 中）。
// 该中继页在 127.0.0.1 同源上下文中创建 SharedWorker 连接 /ws/frames：
// 由于 Chromium 页面级 CDP Target.setAutoAttach 不会向 SharedWorker 注入 Network.enable，
// 高频二进制帧不会触发 Base64 CDP 事件与 128KB Mojo Section 句柄泄漏，同时彻底消除对 Wails RPC 控制面的阻塞。
func (h *Hub) handleBridgeHTML(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("token") != h.token {
		http.Error(w, "未授权的桥接令牌", http.StatusUnauthorized)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = io.WriteString(w, bridgeHostHTML)
}

func (h *Hub) handleBridgeWorkerJS(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("token") != h.token {
		http.Error(w, "未授权的桥接令牌", http.StatusUnauthorized)
		return
	}
	w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = io.WriteString(w, bridgeSharedWorkerJS)
}

const bridgeHostHTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>Fisheye Frame Bridge</title></head><body><script>
(function () {
  var params = new URLSearchParams(location.search);
  var token = params.get("token") || "";
  var LANE_COUNT = 2;
  var lanes = [];
  var rr = 0;
  var active = false;

  if (typeof SharedWorker === "undefined") {
    try { window.parent.postMessage({ type: "bridge-unsupported" }, "*"); } catch (e) {}
    return;
  }

  function notifyParentStatus() {
    var openCount = 0;
    for (var i = 0; i < lanes.length; i++) {
      if (lanes[i].open) openCount++;
    }
    try {
      window.parent.postMessage({ type: "bridge-state", open: openCount > 0, openCount: openCount }, "*");
    } catch (e) {}
  }

  for (var i = 0; i < LANE_COUNT; i++) {
    (function (laneIdx) {
      var swUrl = "/bridge-worker.js?token=" + encodeURIComponent(token) + "&lane=" + laneIdx;
      var sw = new SharedWorker(swUrl, { name: "fisheye-frame-lane-" + laneIdx + "-" + token.slice(0, 12) });
      var lane = {
        sw: sw,
        port: sw.port,
        open: false,
        inFlight: false,
        lastSendMs: 0,
      };
      sw.port.onmessage = function (ev) {
        var msg = ev.data || {};
        if (msg.type === "state") {
          lane.open = Boolean(msg.open);
          if (!lane.open) lane.inFlight = false;
          notifyParentStatus();
        } else if (msg.type === "ack") {
          lane.inFlight = false;
        } else if (msg.type === "recycle") {
          if (!msg.sent) {
            lane.inFlight = false;
          }
          if (msg.buf instanceof ArrayBuffer) {
            try {
              window.parent.postMessage({ type: "recycle", buf: msg.buf, sent: Boolean(msg.sent) }, "*", [msg.buf]);
            } catch (e) {}
          }
        }
      };
      sw.port.start();
      var wsUrl = "ws://" + location.host + "/ws/frames?token=" + encodeURIComponent(token) + "&ack=1";
      sw.port.postMessage({ type: "connect", url: wsUrl });
      lanes.push(lane);
    })(i);
  }

  window.addEventListener("message", function (ev) {
    if (ev.source !== window.parent) return;
    var msg = ev.data || {};
    if (msg.type === "active") {
      active = Boolean(msg.active);
      for (var i = 0; i < lanes.length; i++) {
        if (!active) lanes[i].inFlight = false;
        lanes[i].port.postMessage({ type: "active", active: active });
      }
      return;
    }
    if (msg.type === "close") {
      active = false;
      for (var j = 0; j < lanes.length; j++) {
        lanes[j].inFlight = false;
        lanes[j].open = false;
        try { lanes[j].port.postMessage({ type: "close" }); } catch (e) {}
      }
      return;
    }
    if (msg.type === "send") {
      var buf = msg.buf;
      var totalLen = msg.totalLen || (buf ? buf.byteLength : 0);
      if (!buf || !active) {
        if (buf instanceof ArrayBuffer) {
          try { window.parent.postMessage({ type: "recycle", buf: buf, sent: false }, "*", [buf]); } catch (e) {}
        }
        return;
      }
      var now = performance.now();
      var chosen = null;
      for (var k = 0; k < lanes.length; k++) {
        var idx = (rr + k) % lanes.length;
        var cand = lanes[idx];
        if (!cand.open) continue;
        if (cand.inFlight && now - cand.lastSendMs > 1200) {
          cand.inFlight = false;
        }
        if (!cand.inFlight) {
          chosen = cand;
          rr = (idx + 1) % lanes.length;
          break;
        }
      }
      if (!chosen) {
        try { window.parent.postMessage({ type: "recycle", buf: buf, sent: false }, "*", [buf]); } catch (e) {}
        return;
      }
      chosen.inFlight = true;
      chosen.lastSendMs = now;
      chosen.port.postMessage({ type: "send", buf: buf, totalLen: totalLen }, [buf]);
    }
  });

  window.addEventListener("beforeunload", function () {
    for (var i = 0; i < lanes.length; i++) {
      try { lanes[i].port.postMessage({ type: "close" }); } catch (e) {}
    }
  });
})();
</script></body></html>`

const bridgeSharedWorkerJS = `
var ws = null;
var targetUrl = "";
var activePort = null;
var streamingActive = false;
var closedByHost = false;
var reconnectTimer = null;
var CHUNK = 65536;

function clearReconnect() {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function postToPort(msg, transfer) {
  if (!activePort) return;
  try {
    if (transfer && transfer.length) {
      activePort.postMessage(msg, transfer);
    } else {
      activePort.postMessage(msg);
    }
  } catch (e) {}
}

function scheduleReconnect() {
  if (closedByHost || !targetUrl || reconnectTimer !== null) return;
  reconnectTimer = setTimeout(function () {
    reconnectTimer = null;
    openSocket();
  }, 800);
}

function openSocket() {
  if (closedByHost || !targetUrl) return;
  clearReconnect();
  try {
    if (ws) {
      try { ws.onclose = null; ws.close(); } catch (e) {}
    }
    var sock = new WebSocket(targetUrl);
    sock.binaryType = "arraybuffer";
    sock.onopen = function () {
      if (ws === sock) {
        postToPort({ type: "state", open: true });
      }
    };
    sock.onmessage = function () {
      if (ws === sock) {
        postToPort({ type: "ack" });
      }
    };
    sock.onerror = function () {};
    sock.onclose = function () {
      if (ws === sock) {
        ws = null;
        postToPort({ type: "state", open: false });
        scheduleReconnect();
      }
    };
    ws = sock;
  } catch (e) {
    ws = null;
    postToPort({ type: "state", open: false });
    scheduleReconnect();
  }
}

self.onconnect = function (ev) {
  var port = ev.ports[0];
  if (activePort && activePort !== port) {
    try { activePort.close(); } catch (e) {}
  }
  activePort = port;
  port.onmessage = function (e) {
    var d = e.data || {};
    if (d.type === "connect") {
      closedByHost = false;
      targetUrl = d.url || "";
      if (ws && ws.readyState === WebSocket.OPEN) {
        postToPort({ type: "state", open: true });
      } else {
        openSocket();
      }
    } else if (d.type === "active") {
      streamingActive = Boolean(d.active);
    } else if (d.type === "send") {
      var buf = d.buf;
      var totalLen = d.totalLen || (buf ? buf.byteLength : 0);
      var sent = false;
      if (streamingActive && buf && ws && ws.readyState === WebSocket.OPEN && ws.bufferedAmount < totalLen * 2) {
        var u8 = new Uint8Array(buf, 0, totalLen);
        for (var off = 0; off < totalLen; off += CHUNK) {
          var end = off + CHUNK < totalLen ? off + CHUNK : totalLen;
          ws.send(u8.subarray(off, end));
        }
        sent = true;
      }
      if (buf instanceof ArrayBuffer) {
        postToPort({ type: "recycle", buf: buf, sent: sent }, [buf]);
      }
    } else if (d.type === "close") {
      closedByHost = true;
      streamingActive = false;
      clearReconnect();
      if (ws) {
        try { ws.onclose = null; ws.close(); } catch (err) {}
        ws = null;
      }
      try { self.close(); } catch (err) {}
    }
  };
  port.start();
};
`

func (h *Hub) handleHTTPPush(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	tok := r.Header.Get("X-Frame-Token")
	if tok != h.token {
		http.Error(w, "无效令牌", http.StatusUnauthorized)
		return
	}
	var body []byte
	var err error
	if r.ContentLength > 0 && r.ContentLength <= int64(MaxFrameBytes) {
		body = make([]byte, int(r.ContentLength))
		_, err = io.ReadFull(r.Body, body)
	} else {
		body, err = io.ReadAll(io.LimitReader(r.Body, int64(MaxFrameBytes)))
	}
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

	h.mu.RLock()
	consumers := h.consumers
	h.mu.RUnlock()

	h.dispatchMu.Lock()
	// 多 Worker 并发传输保序保护：若某条通道的旧序号帧晚到，直接跳过防止画面倒退抖动；
	// 若客户端重启/重连导致序号大幅回跳（差值 >= 240），自动重新对齐基准序号。
	if seq != 0 && h.lastSeq != 0 && seq <= h.lastSeq && (h.lastSeq-seq) < 240 {
		h.dispatchMu.Unlock()
		return
	}
	if seq != 0 {
		h.lastSeq = seq
	}

	ts100ns := uint64(time.Now().UnixNano() / 100)
	for _, fn := range consumers {
		fn(width, height, format, seq, payload, ts100ns)
	}
	h.dispatchMu.Unlock()

	h.framesTotal.Add(1)
	h.latencyMicros.Store(time.Since(start).Microseconds())

	// 约 500ms 滑动窗口计算实时输入帧率（FPS），兼顾高响应度与平滑读数
	winCount := h.windowFrames.Add(1)
	nowNano := time.Now().UnixNano()
	h.lastFrameUnixNano.Store(nowNano)
	prevStart := h.windowStartUnixNano.Load()
	elapsed := nowNano - prevStart
	if elapsed >= int64(500*time.Millisecond) {
		if h.windowStartUnixNano.CompareAndSwap(prevStart, nowNano) {
			h.windowFrames.Store(0)
			fps := float64(winCount) * float64(time.Second) / float64(elapsed)
			h.fpsBits.Store(uint64(fps * 100))
		}
	}
}

// ResetWindow 在新一轮推流开始时重置滑动帧率采样窗口与保序基准。
func (h *Hub) ResetWindow() {
	h.dispatchMu.Lock()
	h.lastSeq = 0
	h.dispatchMu.Unlock()
	h.windowStartUnixNano.Store(time.Now().UnixNano())
	h.windowFrames.Store(0)
	h.fpsBits.Store(0)
}

func (h *Hub) Stats() (sent uint64, dropped uint64, actualFPS float64, latencyMs float64) {
	sent = h.framesTotal.Load()
	dropped = h.framesDrop.Load()
	actualFPS = float64(h.fpsBits.Load()) / 100.0
	if last := h.lastFrameUnixNano.Load(); last == 0 || time.Now().UnixNano()-last > int64(1500*time.Millisecond) {
		actualFPS = 0
	}
	latencyMs = float64(h.latencyMicros.Load()) / 1000.0
	return
}
