#pragma once

#include <cstdint>
#include <cstddef>

// ============================================================================
// Fisheye Lens Camera — Dedicated Shared Memory IPC Protocol (ABI v1)
// Keep strictly synchronized with internal/virtualcam/fisheye_sharedmem_windows.go
// ============================================================================

#define FISHEYE_VCAM_CLSID_STR   L"{F158E7E1-4C45-4E53-9A1B-7F8E2D3C4B01}"
#define FISHEYE_VCAM_NAME        L"Fisheye Lens Camera"

#define FISHEYE_SHM_CTRL_NAME    L"FisheyeLensCam_Ctrl"
#define FISHEYE_SHM_DATA_PREFIX  L"FisheyeLensCam_Data_"
#define FISHEYE_SHM_WRITER_MUTEX L"Local\\FisheyeLensCam_WriterMutex"

constexpr uint32_t FISHEYE_SHM_MAGIC   = 0x464C434Du; // 'FLCM'
constexpr uint32_t FISHEYE_SHM_VERSION = 1u;

constexpr uint32_t FISHEYE_STATE_OFFLINE  = 0u;
constexpr uint32_t FISHEYE_STATE_STARTING = 1u;
constexpr uint32_t FISHEYE_STATE_READY    = 2u;
constexpr uint32_t FISHEYE_STATE_STOPPING = 3u;

constexpr uint32_t FISHEYE_FMT_NV12 = 1u;
constexpr uint32_t FISHEYE_FMT_RGBA = 2u;

constexpr uint32_t FISHEYE_FRAME_HEADER_SIZE = 32u;
constexpr uint32_t FISHEYE_RING_SLOTS        = 3u;

// Heartbeat staleness threshold (ms): if writer process stalls/dies without
// setting STOPPING, reader falls back cleanly to standby image.
constexpr uint64_t FISHEYE_HEARTBEAT_TIMEOUT_MS = 3000ULL;

#pragma pack(push, 8)
struct FisheyeControlHeader {
    uint32_t magic;            // offset 0:  FISHEYE_SHM_MAGIC
    uint32_t version;          // offset 4:  FISHEYE_SHM_VERSION
    uint32_t state;            // offset 8:  FISHEYE_STATE_*
    uint32_t generation;       // offset 12: selects FisheyeLensCam_Data_<generation>
    uint32_t width;            // offset 16: even frame width
    uint32_t height;           // offset 20: even frame height
    uint32_t fps;              // offset 24: target FPS
    uint32_t pixelFormat;      // offset 28: FISHEYE_FMT_NV12 or FISHEYE_FMT_RGBA
    uint64_t interval100ns;    // offset 32: 10_000_000 / fps
    uint32_t writeIdx;         // offset 40: incremented before writing slot
    uint32_t readIdx;          // offset 44: published after slot write completes
    uint32_t offsets[3];       // offset 48: 32-byte aligned offsets in Data section
    uint32_t slotPayloadBytes; // offset 60: bytes of pixel payload per slot
    uint32_t dataTotalBytes;   // offset 64: total size of Data_<generation> mapping
    uint32_t writerPid;        // offset 68: active writer PID
    uint64_t heartbeatTickMs;  // offset 72: GetTickCount64() ms refreshed on WriteFrame
    uint32_t reserved[12];     // offset 80..127
};

struct FisheyeFrameSlotHeader {
    uint64_t timestamp100ns; // offset 0
    uint32_t width;          // offset 8
    uint32_t height;         // offset 12
    uint32_t pixelFormat;    // offset 16
    uint32_t seq;            // offset 20 (equals writeIdx when committed)
    uint32_t payloadBytes;   // offset 24
    uint32_t reserved;       // offset 28
};
#pragma pack(pop)

static_assert(sizeof(FisheyeControlHeader) == 128, "FisheyeControlHeader must be 128 bytes");
static_assert(offsetof(FisheyeControlHeader, interval100ns) == 32, "interval100ns offset must be 32");
static_assert(offsetof(FisheyeControlHeader, writeIdx) == 40, "writeIdx offset must be 40");
static_assert(offsetof(FisheyeControlHeader, offsets) == 48, "offsets offset must be 48");
static_assert(offsetof(FisheyeControlHeader, writerPid) == 68, "writerPid offset must be 68");
static_assert(offsetof(FisheyeControlHeader, heartbeatTickMs) == 72, "heartbeatTickMs offset must be 72");
static_assert(sizeof(FisheyeFrameSlotHeader) == 32, "FisheyeFrameSlotHeader must be 32 bytes");
