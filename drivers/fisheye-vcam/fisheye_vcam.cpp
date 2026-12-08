#include "fisheye_shm.h"

#include <windows.h>
#include <dshow.h>
#include <dvdmedia.h>
#include <mmsystem.h>

#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>

// ============================================================================
// GUID Definitions
// ============================================================================

// {F158E7E1-4C45-4E53-9A1B-7F8E2D3C4B01}
static const GUID CLSID_FisheyeLensCam = {
    0xF158E7E1, 0x4C45, 0x4E53,
    { 0x9A, 0x1B, 0x7F, 0x8E, 0x2D, 0x3C, 0x4B, 0x01 }
};

// {30323449-0000-0010-8000-00AA00389B71}  FOURCC('I','4','2','0')
static const GUID kSubtypeI420 = {
    0x30323449, 0x0000, 0x0010,
    { 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71 }
};

// {3231564E-0000-0010-8000-00AA00389B71}  FOURCC('N','V','1','2')
static const GUID kSubtypeNV12 = {
    0x3231564E, 0x0000, 0x0010,
    { 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71 }
};

// {32595559-0000-0010-8000-00AA00389B71}  FOURCC('Y','U','Y','2')
static const GUID kSubtypeYUY2 = {
    0x32595559, 0x0000, 0x0010,
    { 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71 }
};

// {E436EB7E-524F-11CE-9F53-0020AF0BA770}  MEDIASUBTYPE_RGB32
static const GUID kSubtypeRGB32 = {
    0xE436EB7E, 0x524F, 0x11CE,
    { 0x9F, 0x53, 0x00, 0x20, 0xAF, 0x0B, 0xA7, 0x70 }
};

// {9B00F101-1567-11D1-B3F1-00AA003761C5}  AMPROPSETID_Pin
static const GUID kPropSetIDPin = {
    0x9B00F101, 0x1567, 0x11D1,
    { 0xB3, 0xF1, 0x00, 0xAA, 0x00, 0x37, 0x61, 0xC5 }
};

// {FB6C4281-0353-11D1-905F-0000C0CC16BA}  PIN_CATEGORY_CAPTURE
static const GUID kPinCategoryCapture = {
    0xFB6C4281, 0x0353, 0x11D1,
    { 0x90, 0x5F, 0x00, 0x00, 0xC0, 0xCC, 0x16, 0xBA }
};

// ============================================================================
// Globals & Lightweight Utilities (Zero External C++ Runtime Dependencies)
// ============================================================================

static HMODULE g_hModule = nullptr;
static std::atomic<LONG> g_dllRefCount{0};

static inline void DllAddRef() { g_dllRefCount.fetch_add(1, std::memory_order_relaxed); }
static inline void DllRelease() { g_dllRefCount.fetch_sub(1, std::memory_order_acq_rel); }

static inline uint8_t ClampU8(int v) {
    if (v < 0) return 0;
    if (v > 255) return 255;
    return static_cast<uint8_t>(v);
}

struct ScopedCS {
    CRITICAL_SECTION* cs;
    explicit ScopedCS(CRITICAL_SECTION* c) : cs(c) { EnterCriticalSection(cs); }
    ~ScopedCS() { LeaveCriticalSection(cs); }
    ScopedCS(const ScopedCS&) = delete;
    ScopedCS& operator=(const ScopedCS&) = delete;
};

struct ByteBuf {
    uint8_t* data = nullptr;
    size_t   cap  = 0;

    ~ByteBuf() { Free(); }
    void Free() {
        if (data) {
            HeapFree(GetProcessHeap(), 0, data);
            data = nullptr;
            cap = 0;
        }
    }
    bool Ensure(size_t needed) {
        if (needed == 0) return true;
        if (cap >= needed && data != nullptr) return true;
        uint8_t* p = static_cast<uint8_t*>(
            data ? HeapReAlloc(GetProcessHeap(), 0, data, needed)
                 : HeapAlloc(GetProcessHeap(), 0, needed));
        if (!p) return false;
        data = p;
        cap = needed;
        return true;
    }
};

// ============================================================================
// Media Type Helpers
// ============================================================================

enum class OutPixFmt : uint32_t {
    NV12  = 0,
    YUY2  = 1,
    I420  = 2,
    RGB32 = 3,
};

struct VideoCapSpec {
    int width;
    int height;
    int fps;
    OutPixFmt fmt;
};

static const GUID& PixFmtToSubtype(OutPixFmt fmt) {
    switch (fmt) {
        case OutPixFmt::NV12:  return kSubtypeNV12;
        case OutPixFmt::YUY2:  return kSubtypeYUY2;
        case OutPixFmt::I420:  return kSubtypeI420;
        case OutPixFmt::RGB32: return kSubtypeRGB32;
    }
    return kSubtypeNV12;
}

static bool SubtypeToPixFmt(const GUID& subtype, OutPixFmt& out) {
    if (IsEqualGUID(subtype, kSubtypeNV12))  { out = OutPixFmt::NV12;  return true; }
    if (IsEqualGUID(subtype, kSubtypeYUY2))  { out = OutPixFmt::YUY2;  return true; }
    if (IsEqualGUID(subtype, kSubtypeI420) || IsEqualGUID(subtype, MEDIASUBTYPE_IYUV)) {
        out = OutPixFmt::I420;
        return true;
    }
    if (IsEqualGUID(subtype, kSubtypeRGB32)) { out = OutPixFmt::RGB32; return true; }
    return false;
}

static DWORD CalcFrameBytes(int w, int h, OutPixFmt fmt) {
    if (w <= 0 || h <= 0) return 0;
    switch (fmt) {
        case OutPixFmt::NV12:
        case OutPixFmt::I420:
            return static_cast<DWORD>(w) * static_cast<DWORD>(h) * 3u / 2u;
        case OutPixFmt::YUY2:
            return static_cast<DWORD>(w) * static_cast<DWORD>(h) * 2u;
        case OutPixFmt::RGB32:
            return static_cast<DWORD>(w) * static_cast<DWORD>(h) * 4u;
    }
    return 0;
}

static void FreeMediaTypeFields(AM_MEDIA_TYPE& mt) {
    if (mt.cbFormat != 0 && mt.pbFormat != nullptr) {
        CoTaskMemFree(mt.pbFormat);
        mt.pbFormat = nullptr;
        mt.cbFormat = 0;
    }
    if (mt.pUnk != nullptr) {
        mt.pUnk->Release();
        mt.pUnk = nullptr;
    }
}

static HRESULT CopyMediaTypeFields(AM_MEDIA_TYPE* dst, const AM_MEDIA_TYPE* src) {
    if (!dst || !src) return E_POINTER;
    *dst = *src;
    dst->pbFormat = nullptr;
    dst->pUnk = nullptr;
    if (src->cbFormat != 0 && src->pbFormat != nullptr) {
        dst->pbFormat = static_cast<BYTE*>(CoTaskMemAlloc(src->cbFormat));
        if (!dst->pbFormat) {
            dst->cbFormat = 0;
            return E_OUTOFMEMORY;
        }
        std::memcpy(dst->pbFormat, src->pbFormat, src->cbFormat);
    }
    if (src->pUnk != nullptr) {
        dst->pUnk = src->pUnk;
        dst->pUnk->AddRef();
    }
    return S_OK;
}

static AM_MEDIA_TYPE* CloneMediaTypeAlloc(const AM_MEDIA_TYPE* src) {
    if (!src) return nullptr;
    AM_MEDIA_TYPE* mt = static_cast<AM_MEDIA_TYPE*>(CoTaskMemAlloc(sizeof(AM_MEDIA_TYPE)));
    if (!mt) return nullptr;
    if (FAILED(CopyMediaTypeFields(mt, src))) {
        CoTaskMemFree(mt);
        return nullptr;
    }
    return mt;
}

static HRESULT BuildVideoMediaType(AM_MEDIA_TYPE* mt, int width, int height, int fps, OutPixFmt fmt) {
    if (!mt) return E_POINTER;
    std::memset(mt, 0, sizeof(AM_MEDIA_TYPE));

    width  &= ~1;
    height &= ~1;
    if (width < 64)  width = 1920;
    if (height < 64) height = 1080;
    if (fps < 10 || fps > 120) fps = 60;

    VIDEOINFOHEADER* vih = static_cast<VIDEOINFOHEADER*>(CoTaskMemAlloc(sizeof(VIDEOINFOHEADER)));
    if (!vih) return E_OUTOFMEMORY;
    std::memset(vih, 0, sizeof(VIDEOINFOHEADER));

    const DWORD imgSize = CalcFrameBytes(width, height, fmt);
    const REFERENCE_TIME interval = 10000000LL / static_cast<REFERENCE_TIME>(fps);

    vih->rcSource.left   = 0;
    vih->rcSource.top    = 0;
    vih->rcSource.right  = width;
    vih->rcSource.bottom = height;
    vih->rcTarget        = vih->rcSource;
    vih->dwBitRate       = static_cast<DWORD>(static_cast<uint64_t>(imgSize) * static_cast<uint64_t>(fps) * 8ULL);
    vih->dwBitErrorRate  = 0;
    vih->AvgTimePerFrame = interval;

    BITMAPINFOHEADER& bih = vih->bmiHeader;
    bih.biSize        = sizeof(BITMAPINFOHEADER);
    bih.biWidth       = width;
    bih.biHeight      = height; // positive (standard top-down for YUV, bottom-up for BI_RGB RGB32)
    bih.biPlanes      = 1;
    bih.biSizeImage   = imgSize;
    switch (fmt) {
        case OutPixFmt::NV12:
            bih.biBitCount    = 12;
            bih.biCompression = MAKEFOURCC('N', 'V', '1', '2');
            break;
        case OutPixFmt::I420:
            bih.biBitCount    = 12;
            bih.biCompression = MAKEFOURCC('I', '4', '2', '0');
            break;
        case OutPixFmt::YUY2:
            bih.biBitCount    = 16;
            bih.biCompression = MAKEFOURCC('Y', 'U', 'Y', '2');
            break;
        case OutPixFmt::RGB32:
            bih.biBitCount    = 32;
            bih.biCompression = BI_RGB;
            break;
    }

    mt->majortype            = MEDIATYPE_Video;
    mt->subtype              = PixFmtToSubtype(fmt);
    mt->bFixedSizeSamples    = TRUE;
    mt->bTemporalCompression = FALSE;
    mt->lSampleSize          = imgSize;
    mt->formattype           = FORMAT_VideoInfo;
    mt->pUnk                 = nullptr;
    mt->cbFormat             = sizeof(VIDEOINFOHEADER);
    mt->pbFormat             = reinterpret_cast<BYTE*>(vih);
    return S_OK;
}

static bool ExtractMediaTypeParams(
    const AM_MEDIA_TYPE* mt,
    int& width,
    int& height,
    bool& topDownRGB,
    REFERENCE_TIME& interval,
    OutPixFmt& fmt)
{
    if (!mt) return false;
    if (!IsEqualGUID(mt->majortype, MEDIATYPE_Video)) return false;
    if (!SubtypeToPixFmt(mt->subtype, fmt)) return false;

    const BITMAPINFOHEADER* bih = nullptr;
    interval = 10000000LL / 60LL;

    if (IsEqualGUID(mt->formattype, FORMAT_VideoInfo) &&
        mt->pbFormat != nullptr && mt->cbFormat >= sizeof(VIDEOINFOHEADER)) {
        const auto* vih = reinterpret_cast<const VIDEOINFOHEADER*>(mt->pbFormat);
        bih = &vih->bmiHeader;
        if (vih->AvgTimePerFrame > 0) interval = vih->AvgTimePerFrame;
    } else if (IsEqualGUID(mt->formattype, FORMAT_VideoInfo2) &&
               mt->pbFormat != nullptr && mt->cbFormat >= sizeof(VIDEOINFOHEADER2)) {
        const auto* vih2 = reinterpret_cast<const VIDEOINFOHEADER2*>(mt->pbFormat);
        bih = &vih2->bmiHeader;
        if (vih2->AvgTimePerFrame > 0) interval = vih2->AvgTimePerFrame;
    } else {
        return false;
    }

    if (!bih) return false;
    const int w = bih->biWidth;
    const int hRaw = bih->biHeight;
    const int h = (hRaw < 0) ? -hRaw : hRaw;
    if (w < 64 || w > 3840 || h < 64 || h > 2160) return false;
    if ((w & 1) != 0 || (h & 1) != 0) return false;

    width = w;
    height = h;
    topDownRGB = (hRaw < 0);
    if (interval < 83333LL) interval = 83333LL;       // max 120 fps
    if (interval > 2000000LL) interval = 2000000LL;   // min 5 fps
    return true;
}

// ============================================================================
// Dynamic Preferred Resolution Lookup (Live SHM -> Config File -> 1920x1080@60)
// ============================================================================

static void QueryPreferredConfig(int& outW, int& outH, int& outFps) {
    outW = 1920;
    outH = 1080;
    outFps = 60;

    // 1. Check active shared memory control block first
    HANDLE hCtrl = OpenFileMappingW(FILE_MAP_READ, FALSE, FISHEYE_SHM_CTRL_NAME);
    if (hCtrl) {
        const auto* ctrl = static_cast<const FisheyeControlHeader*>(
            MapViewOfFile(hCtrl, FILE_MAP_READ, 0, 0, sizeof(FisheyeControlHeader)));
        if (ctrl) {
            if (ctrl->magic == FISHEYE_SHM_MAGIC && ctrl->version == FISHEYE_SHM_VERSION &&
                ctrl->width >= 64 && ctrl->width <= 3840 &&
                ctrl->height >= 64 && ctrl->height <= 2160) {
                outW = static_cast<int>(ctrl->width & ~1u);
                outH = static_cast<int>(ctrl->height & ~1u);
                if (ctrl->fps >= 10 && ctrl->fps <= 120) {
                    outFps = static_cast<int>(ctrl->fps);
                }
                UnmapViewOfFile(ctrl);
                CloseHandle(hCtrl);
                return;
            }
            UnmapViewOfFile(ctrl);
        }
        CloseHandle(hCtrl);
    }

    // 2. Fallback to %APPDATA%\FisheyeLensStudio\vcam_config.txt ("<w>x<h>x<fps>")
    wchar_t appData[MAX_PATH] = {};
    DWORD len = GetEnvironmentVariableW(L"APPDATA", appData, MAX_PATH);
    if (len > 0 && len < MAX_PATH - 48) {
        wchar_t cfgPath[MAX_PATH] = {};
        _snwprintf_s(cfgPath, MAX_PATH, _TRUNCATE, L"%s\\FisheyeLensStudio\\vcam_config.txt", appData);
        HANDLE hFile = CreateFileW(cfgPath, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                   nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (hFile != INVALID_HANDLE_VALUE) {
            char buf[64] = {};
            DWORD bytesRead = 0;
            if (ReadFile(hFile, buf, sizeof(buf) - 1, &bytesRead, nullptr) && bytesRead > 0) {
                int w = 0, h = 0, fps = 60;
                if (std::sscanf(buf, "%dx%dx%d", &w, &h, &fps) >= 2) {
                    if (w >= 64 && w <= 3840 && h >= 64 && h <= 2160) {
                        outW = w & ~1;
                        outH = h & ~1;
                        if (fps >= 10 && fps <= 120) outFps = fps;
                    }
                }
            }
            CloseHandle(hFile);
        }
    }
}

static int BuildCapList(VideoCapSpec* specs, int maxSpecs) {
    int prefW = 1920, prefH = 1080, prefFps = 60;
    QueryPreferredConfig(prefW, prefH, prefFps);

    struct Res { int w; int h; };
    const Res baseRes[] = {
        { prefW, prefH },
        { 1920, 1080 },
        { 1080, 1920 },
        { 1280, 720  },
        { 720,  1280 },
        { 2560, 1440 },
    };
    const OutPixFmt fmts[] = {
        OutPixFmt::NV12,
        OutPixFmt::YUY2,
        OutPixFmt::I420,
        OutPixFmt::RGB32,
    };

    Res uniqueRes[8];
    int uniqueCount = 0;
    for (const auto& r : baseRes) {
        bool dup = false;
        for (int i = 0; i < uniqueCount; ++i) {
            if (uniqueRes[i].w == r.w && uniqueRes[i].h == r.h) {
                dup = true;
                break;
            }
        }
        if (!dup && uniqueCount < 8) {
            uniqueRes[uniqueCount++] = r;
        }
    }

    int count = 0;
    for (int r = 0; r < uniqueCount; ++r) {
        for (OutPixFmt f : fmts) {
            if (count >= maxSpecs) return count;
            specs[count++] = VideoCapSpec{ uniqueRes[r].w, uniqueRes[r].h, prefFps, f };
        }
    }
    return count;
}

// ============================================================================
// Pixel Format Converters & Aspect-Preserving Scaler (BT.709)
// ============================================================================

static inline void RGBToYUV709(int r, int g, int b, uint8_t& yOut, uint8_t& uOut, uint8_t& vOut) {
    int y = ((47 * r + 157 * g + 16 * b + 128) >> 8) + 16;
    int u = ((-26 * r - 87 * g + 112 * b + 128) >> 8) + 128;
    int v = ((112 * r - 102 * g - 10 * b + 128) >> 8) + 128;
    if (y < 16) y = 16; else if (y > 235) y = 235;
    if (u < 16) u = 16; else if (u > 240) u = 240;
    if (v < 16) v = 16; else if (v > 240) v = 240;
    yOut = static_cast<uint8_t>(y);
    uOut = static_cast<uint8_t>(u);
    vOut = static_cast<uint8_t>(v);
}

static inline void YUV709ToBGRA(int yv, int u, int v, uint8_t* dstBGRA) {
    int c = yv - 16;
    if (c < 0) c = 0;
    int d = u - 128;
    int e = v - 128;
    int r = (298 * c + 459 * e + 128) >> 8;
    int g = (298 * c - 55 * d - 136 * e + 128) >> 8;
    int b = (298 * c + 541 * d + 128) >> 8;
    dstBGRA[0] = ClampU8(b);
    dstBGRA[1] = ClampU8(g);
    dstBGRA[2] = ClampU8(r);
    dstBGRA[3] = 255;
}

static void ConvertNV12SameSize(
    const uint8_t* srcNV12, int w, int h,
    uint8_t* dst, OutPixFmt dstFmt, bool topDownRGB)
{
    const size_t yBytes = static_cast<size_t>(w) * static_cast<size_t>(h);
    const uint8_t* srcY  = srcNV12;
    const uint8_t* srcUV = srcNV12 + yBytes;

    switch (dstFmt) {
        case OutPixFmt::NV12:
            std::memcpy(dst, srcNV12, yBytes * 3u / 2u);
            return;

        case OutPixFmt::I420: {
            std::memcpy(dst, srcY, yBytes);
            uint8_t* dstU = dst + yBytes;
            uint8_t* dstV = dstU + (yBytes / 4u);
            const size_t chromaPairs = yBytes / 4u;
            for (size_t i = 0; i < chromaPairs; ++i) {
                dstU[i] = srcUV[i * 2u];
                dstV[i] = srcUV[i * 2u + 1u];
            }
            return;
        }

        case OutPixFmt::YUY2: {
            for (int y = 0; y < h; ++y) {
                const uint8_t* yRow  = srcY + static_cast<size_t>(y) * w;
                const uint8_t* uvRow = srcUV + static_cast<size_t>(y >> 1) * w;
                uint8_t* outRow      = dst + static_cast<size_t>(y) * w * 2u;
                for (int x = 0; x < w; x += 2) {
                    outRow[x * 2 + 0] = yRow[x];
                    outRow[x * 2 + 1] = uvRow[x];
                    outRow[x * 2 + 2] = yRow[x + 1];
                    outRow[x * 2 + 3] = uvRow[x + 1];
                }
            }
            return;
        }

        case OutPixFmt::RGB32: {
            for (int y = 0; y < h; ++y) {
                const uint8_t* yRow  = srcY + static_cast<size_t>(y) * w;
                const uint8_t* uvRow = srcUV + static_cast<size_t>(y >> 1) * w;
                const int dstY       = topDownRGB ? y : (h - 1 - y);
                uint8_t* outRow      = dst + static_cast<size_t>(dstY) * w * 4u;
                for (int x = 0; x < w; x += 2) {
                    const int u = uvRow[x];
                    const int v = uvRow[x + 1];
                    YUV709ToBGRA(yRow[x],     u, v, outRow + static_cast<size_t>(x) * 4u);
                    YUV709ToBGRA(yRow[x + 1], u, v, outRow + static_cast<size_t>(x + 1) * 4u);
                }
            }
            return;
        }
    }
}

static void ConvertRGBASameSize(
    const uint8_t* srcRGBA, int w, int h,
    uint8_t* dst, OutPixFmt dstFmt, bool topDownRGB)
{
    const size_t yBytes = static_cast<size_t>(w) * static_cast<size_t>(h);

    switch (dstFmt) {
        case OutPixFmt::RGB32: {
            for (int y = 0; y < h; ++y) {
                const uint8_t* inRow = srcRGBA + static_cast<size_t>(y) * w * 4u;
                const int dstY       = topDownRGB ? y : (h - 1 - y);
                uint8_t* outRow      = dst + static_cast<size_t>(dstY) * w * 4u;
                for (int x = 0; x < w; ++x) {
                    const size_t off = static_cast<size_t>(x) * 4u;
                    outRow[off + 0] = inRow[off + 2]; // B
                    outRow[off + 1] = inRow[off + 1]; // G
                    outRow[off + 2] = inRow[off + 0]; // R
                    outRow[off + 3] = inRow[off + 3]; // A
                }
            }
            return;
        }

        case OutPixFmt::NV12:
        case OutPixFmt::I420: {
            uint8_t* dstY  = dst;
            uint8_t* dstUV = dst + yBytes;
            uint8_t* dstU  = dstUV;
            uint8_t* dstV  = dstU + (yBytes / 4u);
            for (int y = 0; y < h; ++y) {
                const uint8_t* inRow = srcRGBA + static_cast<size_t>(y) * w * 4u;
                uint8_t* yRow        = dstY + static_cast<size_t>(y) * w;
                const bool doChroma  = (y & 1) == 0;
                const size_t uvRowIdx = static_cast<size_t>(y >> 1);
                for (int x = 0; x < w; ++x) {
                    const size_t off = static_cast<size_t>(x) * 4u;
                    uint8_t yv, u, v;
                    RGBToYUV709(inRow[off], inRow[off + 1], inRow[off + 2], yv, u, v);
                    yRow[x] = yv;
                    if (doChroma && (x & 1) == 0) {
                        if (dstFmt == OutPixFmt::NV12) {
                            const size_t uvOff = uvRowIdx * w + static_cast<size_t>(x);
                            dstUV[uvOff]     = u;
                            dstUV[uvOff + 1] = v;
                        } else {
                            const size_t cOff = uvRowIdx * (static_cast<size_t>(w) >> 1) + static_cast<size_t>(x >> 1);
                            dstU[cOff] = u;
                            dstV[cOff] = v;
                        }
                    }
                }
            }
            return;
        }

        case OutPixFmt::YUY2: {
            for (int y = 0; y < h; ++y) {
                const uint8_t* inRow = srcRGBA + static_cast<size_t>(y) * w * 4u;
                uint8_t* outRow      = dst + static_cast<size_t>(y) * w * 2u;
                for (int x = 0; x < w; x += 2) {
                    const size_t o0 = static_cast<size_t>(x) * 4u;
                    const size_t o1 = o0 + 4u;
                    uint8_t y0, u0, v0, y1, u1, v1;
                    RGBToYUV709(inRow[o0], inRow[o0 + 1], inRow[o0 + 2], y0, u0, v0);
                    RGBToYUV709(inRow[o1], inRow[o1 + 1], inRow[o1 + 2], y1, u1, v1);
                    outRow[x * 2 + 0] = y0;
                    outRow[x * 2 + 1] = static_cast<uint8_t>((static_cast<int>(u0) + static_cast<int>(u1)) >> 1);
                    outRow[x * 2 + 2] = y1;
                    outRow[x * 2 + 3] = static_cast<uint8_t>((static_cast<int>(v0) + static_cast<int>(v1)) >> 1);
                }
            }
            return;
        }
    }
}

// Aspect-preserving letterbox/pillarbox scale when negotiated resolution differs from live SHM frame.
// Uses precomputed X/Y lookup tables (zero inner-loop divisions) for 3-4x faster hot-switch scaling.
static void ConvertAndFitScaled(
    const uint8_t* src, int srcW, int srcH, uint32_t srcFmt,
    uint8_t* dst, int dstW, int dstH, OutPixFmt dstFmt, bool topDownRGB,
    int* xLut, int xLutCap)
{
    // Clear destination to studio dark (#09090B -> Y=16, U=128, V=128)
    const size_t dstYBytes = static_cast<size_t>(dstW) * static_cast<size_t>(dstH);
    if (dstFmt == OutPixFmt::NV12 || dstFmt == OutPixFmt::I420) {
        std::memset(dst, 16, dstYBytes);
        std::memset(dst + dstYBytes, 128, dstYBytes / 2u);
    } else if (dstFmt == OutPixFmt::YUY2) {
        uint16_t* dst16 = reinterpret_cast<uint16_t*>(dst);
        const uint16_t darkYUY = static_cast<uint16_t>(16u | (128u << 8));
        for (size_t i = 0; i < dstYBytes; ++i) {
            dst16[i] = darkYUY;
        }
    } else {
        uint32_t* dst32 = reinterpret_cast<uint32_t*>(dst);
        const uint32_t darkBGRA = 0xFF09090Bu;
        for (size_t i = 0; i < dstYBytes; ++i) {
            dst32[i] = darkBGRA;
        }
    }

    // Compute aspect-preserving target box (even aligned)
    const double scaleX = static_cast<double>(dstW) / static_cast<double>(srcW);
    const double scaleY = static_cast<double>(dstH) / static_cast<double>(srcH);
    const double scale  = (scaleX < scaleY) ? scaleX : scaleY;

    int boxW = static_cast<int>(std::lround(srcW * scale)) & ~1;
    int boxH = static_cast<int>(std::lround(srcH * scale)) & ~1;
    if (boxW < 2) boxW = 2;
    if (boxH < 2) boxH = 2;
    if (boxW > dstW) boxW = dstW;
    if (boxH > dstH) boxH = dstH;

    const int offX = ((dstW - boxW) / 2) & ~1;
    const int offY = ((dstH - boxH) / 2) & ~1;

    // Precompute source X mapping table once per frame (zero divisions inside pixel loops)
    int stackLut[3840];
    int* mapX = (xLut && xLutCap >= boxW) ? xLut : stackLut;
    if (boxW <= 3840 || mapX == xLut) {
        for (int bx = 0; bx < boxW; ++bx) {
            mapX[bx] = (bx * srcW) / boxW;
        }
    }

    const size_t srcYBytes = static_cast<size_t>(srcW) * static_cast<size_t>(srcH);
    const uint8_t* srcY    = src;
    const uint8_t* srcUV   = src + srcYBytes;

    // Fast path: NV12 -> NV12 scaled (most common live hot-switch case, e.g. 16:9 <-> 9:16)
    if (srcFmt == FISHEYE_FMT_NV12 && dstFmt == OutPixFmt::NV12) {
        for (int by = 0; by < boxH; ++by) {
            const int dy = offY + by;
            const int sy = (by * srcH) / boxH;
            const uint8_t* sYRow = srcY + static_cast<size_t>(sy) * srcW;
            uint8_t* dYRow = dst + static_cast<size_t>(dy) * dstW + offX;
            for (int bx = 0; bx < boxW; ++bx) {
                dYRow[bx] = sYRow[mapX[bx]];
            }
            if ((dy & 1) == 0) {
                const uint8_t* sUVRow = srcUV + static_cast<size_t>(sy >> 1) * srcW;
                uint8_t* dUVRow = dst + dstYBytes + static_cast<size_t>(dy >> 1) * dstW + offX;
                for (int bx = 0; bx < boxW; bx += 2) {
                    const int suv = mapX[bx] & ~1;
                    dUVRow[bx]     = sUVRow[suv];
                    dUVRow[bx + 1] = sUVRow[suv + 1];
                }
            }
        }
        return;
    }

    auto sampleYUV = [&](int sx, int sy, uint8_t& yv, uint8_t& u, uint8_t& v) {
        if (srcFmt == FISHEYE_FMT_NV12) {
            yv = srcY[static_cast<size_t>(sy) * srcW + sx];
            const size_t uvIdx = static_cast<size_t>(sy >> 1) * srcW + (sx & ~1);
            u = srcUV[uvIdx];
            v = srcUV[uvIdx + 1];
        } else {
            const size_t o = (static_cast<size_t>(sy) * srcW + sx) * 4u;
            RGBToYUV709(src[o], src[o + 1], src[o + 2], yv, u, v);
        }
    };

    for (int by = 0; by < boxH; ++by) {
        const int dy = offY + by;
        const int sy = (by * srcH) / boxH;
        const bool doChroma = (dy & 1) == 0;
        const int rgbRowY = topDownRGB ? dy : (dstH - 1 - dy);

        for (int bx = 0; bx < boxW; ++bx) {
            const int dx = offX + bx;
            const int sx = mapX[bx];

            if (dstFmt == OutPixFmt::RGB32) {
                uint8_t* outPx = dst + (static_cast<size_t>(rgbRowY) * dstW + dx) * 4u;
                if (srcFmt == FISHEYE_FMT_RGBA) {
                    const size_t o = (static_cast<size_t>(sy) * srcW + sx) * 4u;
                    outPx[0] = src[o + 2];
                    outPx[1] = src[o + 1];
                    outPx[2] = src[o + 0];
                    outPx[3] = src[o + 3];
                } else {
                    uint8_t yv, u, v;
                    sampleYUV(sx, sy, yv, u, v);
                    YUV709ToBGRA(yv, u, v, outPx);
                }
            } else {
                uint8_t yv, u, v;
                sampleYUV(sx, sy, yv, u, v);
                if (dstFmt == OutPixFmt::NV12) {
                    dst[static_cast<size_t>(dy) * dstW + dx] = yv;
                    if (doChroma && (dx & 1) == 0) {
                        const size_t uvOff = dstYBytes + static_cast<size_t>(dy >> 1) * dstW + dx;
                        dst[uvOff]     = u;
                        dst[uvOff + 1] = v;
                    }
                } else if (dstFmt == OutPixFmt::I420) {
                    dst[static_cast<size_t>(dy) * dstW + dx] = yv;
                    if (doChroma && (dx & 1) == 0) {
                        const size_t cOff = static_cast<size_t>(dy >> 1) * (dstW >> 1) + (dx >> 1);
                        dst[dstYBytes + cOff]                   = u;
                        dst[dstYBytes + dstYBytes / 4u + cOff]  = v;
                    }
                } else if (dstFmt == OutPixFmt::YUY2) {
                    uint8_t* outPair = dst + (static_cast<size_t>(dy) * dstW + (dx & ~1)) * 2u;
                    if ((dx & 1) == 0) {
                        outPair[0] = yv;
                        outPair[1] = u;
                        outPair[3] = v;
                    } else {
                        outPair[2] = yv;
                    }
                }
            }
        }
    }
}

// ============================================================================
// Monochrome Studio Standby Frame Generator (Cached Per Negotiated Format)
// ============================================================================

static void GenerateStandbyRGBA(uint8_t* rgba, int w, int h) {
    const float cx = w * 0.5f;
    const float cy = h * 0.5f;
    const float shortR = 0.5f * static_cast<float>(w < h ? w : h);
    const float outerR = shortR * 0.58f;
    const float innerR = shortR * 0.42f;
    const float dotR   = shortR * 0.055f;

    for (int y = 0; y < h; ++y) {
        const float dy = (y + 0.5f) - cy;
        uint8_t* row = rgba + static_cast<size_t>(y) * w * 4u;
        for (int x = 0; x < w; ++x) {
            const float dx = (x + 0.5f) - cx;
            const float r  = std::sqrt(dx * dx + dy * dy);

            // Subtle zinc-950 dark radial gradient background
            float bg = 13.0f - (r / (shortR * 1.8f)) * 5.0f;
            if (bg < 8.0f) bg = 8.0f;
            float val = bg;

            // Subtle dark aperture disc
            if (r < outerR) {
                val = 19.0f + (1.0f - r / outerR) * 8.0f;
            }
            // Thin outer optical ring
            const float dOuter = std::fabs(r - outerR);
            if (dOuter < 2.2f) {
                float a = 1.0f - dOuter / 2.2f;
                val = val * (1.0f - a) + 74.0f * a;
            }
            // Inner iris ring
            const float dInner = std::fabs(r - innerR);
            if (dInner < 1.6f) {
                float a = 1.0f - dInner / 1.6f;
                val = val * (1.0f - a) + 48.0f * a;
            }
            // Center focal point
            if (r < dotR) {
                float a = 1.0f - (r / dotR);
                val = val * (1.0f - a * 0.6f) + 92.0f * (a * 0.6f);
            }

            const uint8_t c = ClampU8(static_cast<int>(val));
            const size_t off = static_cast<size_t>(x) * 4u;
            row[off + 0] = c;
            row[off + 1] = c;
            row[off + 2] = static_cast<uint8_t>(c + 2 > 255 ? 255 : c + 2);
            row[off + 3] = 255;
        }
    }
}

// ============================================================================
// Dedicated Shared Memory Reader (Generation-Aware Hot-Switch & Crash Safe)
// ============================================================================

class FisheyeShmReader {
public:
    ~FisheyeShmReader() { CloseAll(); }

    void CloseData() {
        if (m_dataView) {
            UnmapViewOfFile(m_dataView);
            m_dataView = nullptr;
        }
        if (m_hData) {
            CloseHandle(m_hData);
            m_hData = nullptr;
        }
        m_mappedGen = 0;
        m_mappedDataBytes = 0;
    }

    void CloseAll() {
        CloseData();
        if (m_ctrlView) {
            UnmapViewOfFile(m_ctrlView);
            m_ctrlView = nullptr;
        }
        if (m_hCtrl) {
            CloseHandle(m_hCtrl);
            m_hCtrl = nullptr;
        }
    }

    // Attempts to copy the latest live frame into dstBuffer (converted/scaled to dst format).
    // Returns true if a live frame was rendered, false if writer is offline/standby.
    bool ReadFrameInto(uint8_t* dst, int dstW, int dstH, OutPixFmt dstFmt, bool topDownRGB) {
        if (!EnsureControlMapped()) {
            CloseData();
            return false;
        }

        const auto* ctrl = reinterpret_cast<const volatile FisheyeControlHeader*>(m_ctrlView);
        const uint32_t magic = ctrl->magic;
        const uint32_t ver   = ctrl->version;
        const uint32_t state = ctrl->state;
        const uint32_t gen   = ctrl->generation;
        if (magic != FISHEYE_SHM_MAGIC || ver != FISHEYE_SHM_VERSION ||
            state != FISHEYE_STATE_READY || gen == 0) {
            CloseData();
            return false;
        }

        // Liveness check via monotonic heartbeat tick
        const uint64_t hb  = ctrl->heartbeatTickMs;
        const uint64_t now = GetTickCount64();
        if (hb != 0 && now > hb && (now - hb) > FISHEYE_HEARTBEAT_TIMEOUT_MS) {
            CloseData();
            return false;
        }

        const uint32_t totalBytes = ctrl->dataTotalBytes;
        if (totalBytes < FISHEYE_FRAME_HEADER_SIZE * 3u || totalBytes > (256u * 1024u * 1024u)) {
            CloseData();
            return false;
        }

        if (!EnsureDataMapped(gen, totalBytes)) {
            return false;
        }

        const uint32_t readIdx = ctrl->readIdx;
        std::atomic_thread_fence(std::memory_order_acquire);
        if (readIdx == 0) return false;
        const uint32_t slotIdx = readIdx % FISHEYE_RING_SLOTS;
        const uint32_t slotOff = ctrl->offsets[slotIdx];
        if (slotOff + FISHEYE_FRAME_HEADER_SIZE > m_mappedDataBytes) {
            return false;
        }

        const uint8_t* slotBase = m_dataView + slotOff;
        const auto* slotHdr = reinterpret_cast<const FisheyeFrameSlotHeader*>(slotBase);
        const uint32_t srcW   = slotHdr->width;
        const uint32_t srcH   = slotHdr->height;
        const uint32_t srcFmt = slotHdr->pixelFormat;
        const uint32_t payLen = slotHdr->payloadBytes;

        if (srcW < 64 || srcW > 3840 || srcH < 64 || srcH > 2160 ||
            (srcW & 1u) != 0 || (srcH & 1u) != 0) {
            return false;
        }
        const uint32_t minPayload = (srcFmt == FISHEYE_FMT_RGBA)
            ? (srcW * srcH * 4u)
            : (srcW * srcH * 3u / 2u);
        if ((srcFmt != FISHEYE_FMT_NV12 && srcFmt != FISHEYE_FMT_RGBA) ||
            payLen < minPayload ||
            static_cast<uint64_t>(slotOff) + FISHEYE_FRAME_HEADER_SIZE + payLen > m_mappedDataBytes) {
            return false;
        }

        const uint8_t* srcPixels = slotBase + FISHEYE_FRAME_HEADER_SIZE;

        // Fast direct conversion if dimensions match, otherwise aspect-preserving fit
        if (static_cast<int>(srcW) == dstW && static_cast<int>(srcH) == dstH) {
            if (srcFmt == FISHEYE_FMT_NV12) {
                ConvertNV12SameSize(srcPixels, dstW, dstH, dst, dstFmt, topDownRGB);
            } else {
                ConvertRGBASameSize(srcPixels, dstW, dstH, dst, dstFmt, topDownRGB);
            }
        } else {
            ConvertAndFitScaled(srcPixels, static_cast<int>(srcW), static_cast<int>(srcH),
                                srcFmt, dst, dstW, dstH, dstFmt, topDownRGB,
                                m_scaleXLut, 3840);
        }

        std::atomic_thread_fence(std::memory_order_acquire);
        // Verify generation didn't rotate mid-copy; if it did, next tick immediately maps new gen
        if (ctrl->generation != m_mappedGen) {
            CloseData();
        }
        return true;
    }

private:
    bool EnsureControlMapped() {
        if (m_ctrlView) return true;
        m_hCtrl = OpenFileMappingW(FILE_MAP_READ, FALSE, FISHEYE_SHM_CTRL_NAME);
        if (!m_hCtrl) return false;
        m_ctrlView = static_cast<const uint8_t*>(
            MapViewOfFile(m_hCtrl, FILE_MAP_READ, 0, 0, sizeof(FisheyeControlHeader)));
        if (!m_ctrlView) {
            CloseHandle(m_hCtrl);
            m_hCtrl = nullptr;
            return false;
        }
        return true;
    }

    bool EnsureDataMapped(uint32_t gen, uint32_t totalBytes) {
        if (m_dataView && m_mappedGen == gen && m_mappedDataBytes == totalBytes) {
            return true;
        }
        CloseData();
        wchar_t dataName[64] = {};
        _snwprintf_s(dataName, 64, _TRUNCATE, L"%s%u", FISHEYE_SHM_DATA_PREFIX, gen);
        m_hData = OpenFileMappingW(FILE_MAP_READ, FALSE, dataName);
        if (!m_hData) return false;
        m_dataView = static_cast<const uint8_t*>(
            MapViewOfFile(m_hData, FILE_MAP_READ, 0, 0, totalBytes));
        if (!m_dataView) {
            CloseHandle(m_hData);
            m_hData = nullptr;
            return false;
        }
        m_mappedGen = gen;
        m_mappedDataBytes = totalBytes;
        return true;
    }

    HANDLE         m_hCtrl           = nullptr;
    const uint8_t* m_ctrlView        = nullptr;
    HANDLE         m_hData           = nullptr;
    const uint8_t* m_dataView        = nullptr;
    uint32_t       m_mappedGen       = 0;
    uint32_t       m_mappedDataBytes = 0;
    int            m_scaleXLut[3840]{};
};

// ============================================================================
// DirectShow COM Classes Forward Declarations
// ============================================================================

class CFisheyeFilter;
class CFisheyeOutputPin;

// ============================================================================
// CEnumMediaTypes
// ============================================================================

class CEnumMediaTypes final : public IEnumMediaTypes {
public:
    CEnumMediaTypes(int count, const VideoCapSpec* specs, int startIdx = 0)
        : m_ref(1), m_count(count), m_index(startIdx) {
        DllAddRef();
        if (m_count > 32) m_count = 32;
        for (int i = 0; i < m_count; ++i) m_specs[i] = specs[i];
    }

    ~CEnumMediaTypes() { DllRelease(); }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, IID_IEnumMediaTypes)) {
            *ppv = static_cast<IEnumMediaTypes*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override {
        return static_cast<ULONG>(m_ref.fetch_add(1, std::memory_order_relaxed) + 1);
    }

    ULONG STDMETHODCALLTYPE Release() override {
        LONG r = m_ref.fetch_sub(1, std::memory_order_acq_rel) - 1;
        if (r == 0) delete this;
        return static_cast<ULONG>(r);
    }

    HRESULT STDMETHODCALLTYPE Next(ULONG cMediaTypes, AM_MEDIA_TYPE** ppMediaTypes, ULONG* pcFetched) override {
        if (!ppMediaTypes) return E_POINTER;
        if (cMediaTypes > 1 && !pcFetched) return E_INVALIDARG;

        ULONG fetched = 0;
        while (fetched < cMediaTypes && m_index < m_count) {
            AM_MEDIA_TYPE* mt = static_cast<AM_MEDIA_TYPE*>(CoTaskMemAlloc(sizeof(AM_MEDIA_TYPE)));
            if (!mt) break;
            const auto& s = m_specs[m_index];
            if (FAILED(BuildVideoMediaType(mt, s.width, s.height, s.fps, s.fmt))) {
                CoTaskMemFree(mt);
                break;
            }
            ppMediaTypes[fetched++] = mt;
            ++m_index;
        }
        if (pcFetched) *pcFetched = fetched;
        return (fetched == cMediaTypes) ? S_OK : S_FALSE;
    }

    HRESULT STDMETHODCALLTYPE Skip(ULONG cMediaTypes) override {
        m_index += static_cast<int>(cMediaTypes);
        if (m_index > m_count) {
            m_index = m_count;
            return S_FALSE;
        }
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE Reset() override {
        m_index = 0;
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE Clone(IEnumMediaTypes** ppEnum) override {
        if (!ppEnum) return E_POINTER;
        *ppEnum = new (std::nothrow) CEnumMediaTypes(m_count, m_specs, m_index);
        return *ppEnum ? S_OK : E_OUTOFMEMORY;
    }

private:
    std::atomic<LONG> m_ref;
    VideoCapSpec      m_specs[32];
    int               m_count;
    int               m_index;
};

// ============================================================================
// CEnumPins
// ============================================================================

class CEnumPins final : public IEnumPins {
public:
    CEnumPins(IPin* pin, int startIdx = 0) : m_ref(1), m_pin(pin), m_index(startIdx) {
        DllAddRef();
        if (m_pin) m_pin->AddRef();
    }

    ~CEnumPins() {
        if (m_pin) m_pin->Release();
        DllRelease();
    }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, IID_IEnumPins)) {
            *ppv = static_cast<IEnumPins*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override {
        return static_cast<ULONG>(m_ref.fetch_add(1, std::memory_order_relaxed) + 1);
    }

    ULONG STDMETHODCALLTYPE Release() override {
        LONG r = m_ref.fetch_sub(1, std::memory_order_acq_rel) - 1;
        if (r == 0) delete this;
        return static_cast<ULONG>(r);
    }

    HRESULT STDMETHODCALLTYPE Next(ULONG cPins, IPin** ppPins, ULONG* pcFetched) override {
        if (!ppPins) return E_POINTER;
        if (cPins > 1 && !pcFetched) return E_INVALIDARG;
        ULONG fetched = 0;
        if (cPins > 0 && m_index == 0 && m_pin) {
            m_pin->AddRef();
            ppPins[0] = m_pin;
            fetched = 1;
            m_index = 1;
        }
        if (pcFetched) *pcFetched = fetched;
        return (fetched == cPins) ? S_OK : S_FALSE;
    }

    HRESULT STDMETHODCALLTYPE Skip(ULONG cPins) override {
        m_index += static_cast<int>(cPins);
        if (m_index > 1) {
            m_index = 1;
            return S_FALSE;
        }
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE Reset() override {
        m_index = 0;
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE Clone(IEnumPins** ppEnum) override {
        if (!ppEnum) return E_POINTER;
        *ppEnum = new (std::nothrow) CEnumPins(m_pin, m_index);
        return *ppEnum ? S_OK : E_OUTOFMEMORY;
    }

private:
    std::atomic<LONG> m_ref;
    IPin*             m_pin;
    int               m_index;
};

// ============================================================================
// CFisheyeOutputPin (IPin + IAMStreamConfig + IKsPropertySet + IQualityControl)
// ============================================================================

class CFisheyeOutputPin final
    : public IPin
    , public IAMStreamConfig
    , public IKsPropertySet
    , public IQualityControl
{
public:
    explicit CFisheyeOutputPin(CFisheyeFilter* filter);
    ~CFisheyeOutputPin();

    // Lifecycle called by CFisheyeFilter
    HRESULT OnPause();
    void    OnPauseFromRun();
    HRESULT OnRun(REFERENCE_TIME tStart);
    HRESULT OnStop();
    void    SetClock(IReferenceClock* clock);

    // IUnknown (delegated refcount to parent filter or self-owned with parent pointer)
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override;
    ULONG   STDMETHODCALLTYPE AddRef() override;
    ULONG   STDMETHODCALLTYPE Release() override;

    // IPin
    HRESULT STDMETHODCALLTYPE Connect(IPin* pReceivePin, const AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE ReceiveConnection(IPin* pConnector, const AM_MEDIA_TYPE* pmt) override { return E_UNEXPECTED; }
    HRESULT STDMETHODCALLTYPE Disconnect() override;
    HRESULT STDMETHODCALLTYPE ConnectedTo(IPin** pPin) override;
    HRESULT STDMETHODCALLTYPE ConnectionMediaType(AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE QueryPinInfo(PIN_INFO* pInfo) override;
    HRESULT STDMETHODCALLTYPE QueryDirection(PIN_DIRECTION* pPinDir) override;
    HRESULT STDMETHODCALLTYPE QueryId(LPWSTR* Id) override;
    HRESULT STDMETHODCALLTYPE QueryAccept(const AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE EnumMediaTypes(IEnumMediaTypes** ppEnum) override;
    HRESULT STDMETHODCALLTYPE QueryInternalConnections(IPin** apPin, ULONG* nPin) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE EndOfStream() override { return E_UNEXPECTED; }
    HRESULT STDMETHODCALLTYPE BeginFlush() override { return E_UNEXPECTED; }
    HRESULT STDMETHODCALLTYPE EndFlush() override { return E_UNEXPECTED; }
    HRESULT STDMETHODCALLTYPE NewSegment(REFERENCE_TIME, REFERENCE_TIME, double) override { return S_OK; }

    // IAMStreamConfig
    HRESULT STDMETHODCALLTYPE SetFormat(AM_MEDIA_TYPE* pmt) override;
    HRESULT STDMETHODCALLTYPE GetFormat(AM_MEDIA_TYPE** ppmt) override;
    HRESULT STDMETHODCALLTYPE GetNumberOfCapabilities(int* piCount, int* piSize) override;
    HRESULT STDMETHODCALLTYPE GetStreamCaps(int iIndex, AM_MEDIA_TYPE** ppmt, BYTE* pSCC) override;

    // IKsPropertySet
    HRESULT STDMETHODCALLTYPE Set(REFGUID, DWORD, LPVOID, DWORD, LPVOID, DWORD) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE Get(REFGUID guidPropSet, DWORD dwPropID, LPVOID pInstanceData,
                                  DWORD cbInstanceData, LPVOID pPropData, DWORD cbPropData,
                                  DWORD* pcbReturned) override;
    HRESULT STDMETHODCALLTYPE QuerySupported(REFGUID guidPropSet, DWORD dwPropID, DWORD* pTypeSupport) override;

    // IQualityControl
    HRESULT STDMETHODCALLTYPE Notify(IBaseFilter*, Quality) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE SetSink(IQualityControl*) override { return S_OK; }

private:
    HRESULT NegotiateAllocator(IMemInputPin* pMemIn, const AM_MEDIA_TYPE& mt);
    HRESULT TryConnectWithType(IPin* pReceivePin, IMemInputPin* pMemIn, const AM_MEDIA_TYPE& mt);
    void    EnsureStandbyBuffer(int w, int h, OutPixFmt fmt, bool topDownRGB);

    static DWORD WINAPI ThreadEntry(LPVOID param);
    void StreamThreadLoop();

    CFisheyeFilter*  m_filter;
    CRITICAL_SECTION m_lock;

    IPin*            m_connectedPin   = nullptr;
    IMemInputPin*    m_memInputPin    = nullptr;
    IMemAllocator*   m_allocator      = nullptr;
    IReferenceClock* m_clock          = nullptr;

    AM_MEDIA_TYPE    m_connectedMT{};
    AM_MEDIA_TYPE    m_preferredMT{};
    bool             m_hasPreferredMT = false;

    // Active negotiated stream parameters
    int              m_width      = 1920;
    int              m_height     = 1080;
    bool             m_topDownRGB = false;
    REFERENCE_TIME   m_interval   = 10000000LL / 60LL;
    OutPixFmt        m_pixFmt     = OutPixFmt::NV12;

    // Streaming worker state
    HANDLE              m_thread     = nullptr;
    HANDLE              m_stopEvent  = nullptr;
    HANDLE              m_runEvent   = nullptr;
    std::atomic<bool>   m_stopping{false};
    std::atomic<bool>   m_running{false};
    std::atomic<int64_t> m_tStart{0};

    // Cached standby frame
    ByteBuf   m_standbyBuf;
    ByteBuf   m_standbyTmpRGBA;
    int       m_standbyW   = 0;
    int       m_standbyH   = 0;
    OutPixFmt m_standbyFmt = OutPixFmt::NV12;
    bool      m_standbyTopDown = false;
};

// ============================================================================
// CFisheyeFilter (IBaseFilter + IAMFilterMiscFlags)
// ============================================================================

class CFisheyeFilter final
    : public IBaseFilter
    , public IAMFilterMiscFlags
{
public:
    CFisheyeFilter()
        : m_ref(1)
        , m_state(State_Stopped)
        , m_graph(nullptr)
        , m_clock(nullptr)
        , m_pin(nullptr)
    {
        DllAddRef();
        InitializeCriticalSection(&m_lock);
        m_name[0] = L'\0';
        m_pin = new (std::nothrow) CFisheyeOutputPin(this);
    }

    ~CFisheyeFilter() {
        if (m_pin) {
            m_pin->OnStop();
            delete m_pin;
            m_pin = nullptr;
        }
        if (m_clock) {
            m_clock->Release();
            m_clock = nullptr;
        }
        DeleteCriticalSection(&m_lock);
        DllRelease();
    }

    FILTER_STATE CurrentState() const { return m_state.load(std::memory_order_acquire); }

    // IUnknown
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (IsEqualIID(riid, IID_IUnknown) ||
            IsEqualIID(riid, IID_IPersist) ||
            IsEqualIID(riid, IID_IMediaFilter) ||
            IsEqualIID(riid, IID_IBaseFilter)) {
            *ppv = static_cast<IBaseFilter*>(this);
            AddRef();
            return S_OK;
        }
        if (IsEqualIID(riid, IID_IAMFilterMiscFlags)) {
            *ppv = static_cast<IAMFilterMiscFlags*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override {
        return static_cast<ULONG>(m_ref.fetch_add(1, std::memory_order_relaxed) + 1);
    }

    ULONG STDMETHODCALLTYPE Release() override {
        LONG r = m_ref.fetch_sub(1, std::memory_order_acq_rel) - 1;
        if (r == 0) delete this;
        return static_cast<ULONG>(r);
    }

    // IPersist
    HRESULT STDMETHODCALLTYPE GetClassID(CLSID* pClassID) override {
        if (!pClassID) return E_POINTER;
        *pClassID = CLSID_FisheyeLensCam;
        return S_OK;
    }

    // IMediaFilter
    HRESULT STDMETHODCALLTYPE Stop() override {
        if (m_pin) {
            m_pin->OnStop();
        }
        ScopedCS guard(&m_lock);
        m_state.store(State_Stopped, std::memory_order_release);
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE Pause() override {
        ScopedCS guard(&m_lock);
        const FILTER_STATE prev = m_state.load(std::memory_order_acquire);
        if (prev == State_Stopped && m_pin) {
            HRESULT hr = m_pin->OnPause();
            if (FAILED(hr)) return hr;
        } else if (prev == State_Running && m_pin) {
            m_pin->OnPauseFromRun();
        }
        m_state.store(State_Paused, std::memory_order_release);
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE Run(REFERENCE_TIME tStart) override {
        ScopedCS guard(&m_lock);
        const FILTER_STATE prev = m_state.load(std::memory_order_acquire);
        if (prev == State_Stopped && m_pin) {
            HRESULT hr = m_pin->OnPause();
            if (FAILED(hr)) return hr;
        }
        m_state.store(State_Running, std::memory_order_release);
        if (m_pin) {
            HRESULT hr = m_pin->OnRun(tStart);
            if (FAILED(hr)) return hr;
        }
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE GetState(DWORD, FILTER_STATE* State) override {
        if (!State) return E_POINTER;
        *State = m_state.load(std::memory_order_acquire);
        // Live capture source cannot cue pre-roll frames while paused
        if (*State == State_Paused) {
            return VFW_S_CANT_CUE;
        }
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE SetSyncSource(IReferenceClock* pClock) override {
        ScopedCS guard(&m_lock);
        if (pClock) pClock->AddRef();
        if (m_clock) m_clock->Release();
        m_clock = pClock;
        if (m_pin) m_pin->SetClock(m_clock);
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE GetSyncSource(IReferenceClock** pClock) override {
        if (!pClock) return E_POINTER;
        ScopedCS guard(&m_lock);
        *pClock = m_clock;
        if (m_clock) m_clock->AddRef();
        return S_OK;
    }

    // IBaseFilter
    HRESULT STDMETHODCALLTYPE EnumPins(IEnumPins** ppEnum) override {
        if (!ppEnum) return E_POINTER;
        *ppEnum = new (std::nothrow) CEnumPins(m_pin);
        return *ppEnum ? S_OK : E_OUTOFMEMORY;
    }

    HRESULT STDMETHODCALLTYPE FindPin(LPCWSTR Id, IPin** ppPin) override {
        if (!ppPin) return E_POINTER;
        *ppPin = nullptr;
        if (Id && m_pin && (wcscmp(Id, L"Capture") == 0 || wcscmp(Id, L"0") == 0)) {
            m_pin->AddRef();
            *ppPin = m_pin;
            return S_OK;
        }
        return VFW_E_NOT_FOUND;
    }

    HRESULT STDMETHODCALLTYPE QueryFilterInfo(FILTER_INFO* pInfo) override {
        if (!pInfo) return E_POINTER;
        ScopedCS guard(&m_lock);
        wcsncpy_s(pInfo->achName, MAX_FILTER_NAME, m_name, _TRUNCATE);
        pInfo->pGraph = m_graph;
        if (pInfo->pGraph) pInfo->pGraph->AddRef();
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE JoinFilterGraph(IFilterGraph* pGraph, LPCWSTR pName) override {
        ScopedCS guard(&m_lock);
        m_graph = pGraph; // weak reference per DirectShow spec (avoid circular ref)
        if (pName) {
            wcsncpy_s(m_name, MAX_FILTER_NAME, pName, _TRUNCATE);
        } else {
            m_name[0] = L'\0';
        }
        return S_OK;
    }

    HRESULT STDMETHODCALLTYPE QueryVendorInfo(LPWSTR* pVendorInfo) override {
        if (!pVendorInfo) return E_POINTER;
        const wchar_t* vendor = L"Fisheye Lens Studio";
        const size_t bytes = (wcslen(vendor) + 1) * sizeof(wchar_t);
        *pVendorInfo = static_cast<LPWSTR>(CoTaskMemAlloc(bytes));
        if (!*pVendorInfo) return E_OUTOFMEMORY;
        std::memcpy(*pVendorInfo, vendor, bytes);
        return S_OK;
    }

    // IAMFilterMiscFlags
    ULONG STDMETHODCALLTYPE GetMiscFlags() override {
        return AM_FILTER_MISC_FLAGS_IS_SOURCE;
    }

private:
    std::atomic<LONG>         m_ref;
    CRITICAL_SECTION          m_lock;
    std::atomic<FILTER_STATE> m_state;
    IFilterGraph*             m_graph;
    IReferenceClock*          m_clock;
    wchar_t                   m_name[MAX_FILTER_NAME];
    CFisheyeOutputPin*        m_pin;
};

// ============================================================================
// CFisheyeOutputPin Implementation
// ============================================================================

CFisheyeOutputPin::CFisheyeOutputPin(CFisheyeFilter* filter)
    : m_filter(filter)
{
    InitializeCriticalSection(&m_lock);
    std::memset(&m_connectedMT, 0, sizeof(m_connectedMT));
    std::memset(&m_preferredMT, 0, sizeof(m_preferredMT));
    m_stopEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    m_runEvent  = CreateEventW(nullptr, TRUE, FALSE, nullptr);
}

CFisheyeOutputPin::~CFisheyeOutputPin() {
    OnStop();
    Disconnect();
    FreeMediaTypeFields(m_preferredMT);
    if (m_clock) {
        m_clock->Release();
        m_clock = nullptr;
    }
    if (m_stopEvent) CloseHandle(m_stopEvent);
    if (m_runEvent)  CloseHandle(m_runEvent);
    DeleteCriticalSection(&m_lock);
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::QueryInterface(REFIID riid, void** ppv) {
    if (!ppv) return E_POINTER;
    if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, IID_IPin)) {
        *ppv = static_cast<IPin*>(this);
        AddRef();
        return S_OK;
    }
    if (IsEqualIID(riid, IID_IAMStreamConfig)) {
        *ppv = static_cast<IAMStreamConfig*>(this);
        AddRef();
        return S_OK;
    }
    if (IsEqualIID(riid, IID_IKsPropertySet)) {
        *ppv = static_cast<IKsPropertySet*>(this);
        AddRef();
        return S_OK;
    }
    if (IsEqualIID(riid, IID_IQualityControl)) {
        *ppv = static_cast<IQualityControl*>(this);
        AddRef();
        return S_OK;
    }
    *ppv = nullptr;
    return E_NOINTERFACE;
}

ULONG STDMETHODCALLTYPE CFisheyeOutputPin::AddRef() {
    return m_filter->AddRef();
}

ULONG STDMETHODCALLTYPE CFisheyeOutputPin::Release() {
    return m_filter->Release();
}

void CFisheyeOutputPin::SetClock(IReferenceClock* clock) {
    ScopedCS guard(&m_lock);
    if (clock) clock->AddRef();
    if (m_clock) m_clock->Release();
    m_clock = clock;
}

HRESULT CFisheyeOutputPin::NegotiateAllocator(IMemInputPin* pMemIn, const AM_MEDIA_TYPE& mt) {
    IMemAllocator* pAlloc = nullptr;
    HRESULT hr = pMemIn->GetAllocator(&pAlloc);
    if (FAILED(hr) || !pAlloc) {
        hr = CoCreateInstance(CLSID_MemoryAllocator, nullptr, CLSCTX_INPROC_SERVER,
                              IID_IMemAllocator, reinterpret_cast<void**>(&pAlloc));
        if (FAILED(hr) || !pAlloc) return hr;
    }

    ALLOCATOR_PROPERTIES req{};
    pMemIn->GetAllocatorRequirements(&req);
    if (req.cBuffers < 3) req.cBuffers = 3;
    if (req.cbBuffer < static_cast<long>(mt.lSampleSize)) {
        req.cbBuffer = static_cast<long>(mt.lSampleSize);
    }
    if (req.cbAlign < 1) req.cbAlign = 1;

    ALLOCATOR_PROPERTIES actual{};
    hr = pAlloc->SetProperties(&req, &actual);
    if (FAILED(hr)) {
        pAlloc->Release();
        return hr;
    }
    if (actual.cbBuffer < static_cast<long>(mt.lSampleSize)) {
        pAlloc->Release();
        return VFW_E_BUFFERS_OUTSTANDING;
    }

    hr = pMemIn->NotifyAllocator(pAlloc, FALSE);
    if (FAILED(hr)) {
        pAlloc->Release();
        return hr;
    }

    if (m_allocator) m_allocator->Release();
    m_allocator = pAlloc;
    return S_OK;
}

HRESULT CFisheyeOutputPin::TryConnectWithType(IPin* pReceivePin, IMemInputPin* pMemIn, const AM_MEDIA_TYPE& mt) {
    int w = 0, h = 0;
    bool topDown = false;
    REFERENCE_TIME interval = 0;
    OutPixFmt fmt = OutPixFmt::NV12;
    if (!ExtractMediaTypeParams(&mt, w, h, topDown, interval, fmt)) {
        return VFW_E_TYPE_NOT_ACCEPTED;
    }

    HRESULT hr = pReceivePin->ReceiveConnection(this, &mt);
    if (FAILED(hr)) return hr;

    hr = NegotiateAllocator(pMemIn, mt);
    if (FAILED(hr)) {
        pReceivePin->Disconnect();
        return hr;
    }

    FreeMediaTypeFields(m_connectedMT);
    hr = CopyMediaTypeFields(&m_connectedMT, &mt);
    if (FAILED(hr)) {
        pReceivePin->Disconnect();
        return hr;
    }

    m_connectedPin = pReceivePin;
    m_connectedPin->AddRef();
    m_memInputPin = pMemIn;
    m_memInputPin->AddRef();

    m_width      = w;
    m_height     = h;
    m_topDownRGB = topDown;
    m_interval   = interval;
    m_pixFmt     = fmt;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::Connect(IPin* pReceivePin, const AM_MEDIA_TYPE* pmt) {
    if (!pReceivePin) return E_POINTER;
    ScopedCS guard(&m_lock);

    if (m_connectedPin) return VFW_E_ALREADY_CONNECTED;
    if (m_filter->CurrentState() != State_Stopped) return VFW_E_NOT_STOPPED;

    IMemInputPin* pMemIn = nullptr;
    HRESULT hr = pReceivePin->QueryInterface(IID_IMemInputPin, reinterpret_cast<void**>(&pMemIn));
    if (FAILED(hr) || !pMemIn) return VFW_E_NO_TRANSPORT;

    // 1. If caller supplied a full media type, try it directly
    if (pmt && !IsEqualGUID(pmt->majortype, GUID_NULL) &&
        !IsEqualGUID(pmt->subtype, GUID_NULL) &&
        !IsEqualGUID(pmt->formattype, GUID_NULL) && pmt->pbFormat != nullptr) {
        hr = TryConnectWithType(pReceivePin, pMemIn, *pmt);
        pMemIn->Release();
        return hr;
    }

    // 2. If SetFormat was called explicitly, try that first
    if (m_hasPreferredMT) {
        bool matchesPartial = true;
        if (pmt) {
            if (!IsEqualGUID(pmt->majortype, GUID_NULL) && !IsEqualGUID(pmt->majortype, m_preferredMT.majortype)) {
                matchesPartial = false;
            }
            if (!IsEqualGUID(pmt->subtype, GUID_NULL) && !IsEqualGUID(pmt->subtype, m_preferredMT.subtype)) {
                matchesPartial = false;
            }
        }
        if (matchesPartial) {
            hr = TryConnectWithType(pReceivePin, pMemIn, m_preferredMT);
            if (SUCCEEDED(hr)) {
                pMemIn->Release();
                return S_OK;
            }
        }
    }

    // 3. Otherwise walk our supported capability list until downstream accepts
    VideoCapSpec specs[32];
    const int nSpecs = BuildCapList(specs, 32);
    for (int i = 0; i < nSpecs; ++i) {
        AM_MEDIA_TYPE cand{};
        if (FAILED(BuildVideoMediaType(&cand, specs[i].width, specs[i].height, specs[i].fps, specs[i].fmt))) {
            continue;
        }
        bool ok = true;
        if (pmt) {
            if (!IsEqualGUID(pmt->majortype, GUID_NULL) && !IsEqualGUID(pmt->majortype, cand.majortype)) ok = false;
            if (!IsEqualGUID(pmt->subtype, GUID_NULL) && !IsEqualGUID(pmt->subtype, cand.subtype)) ok = false;
        }
        if (ok) {
            hr = TryConnectWithType(pReceivePin, pMemIn, cand);
            FreeMediaTypeFields(cand);
            if (SUCCEEDED(hr)) {
                pMemIn->Release();
                return S_OK;
            }
        } else {
            FreeMediaTypeFields(cand);
        }
    }

    pMemIn->Release();
    return VFW_E_NO_ACCEPTABLE_TYPES;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::Disconnect() {
    ScopedCS guard(&m_lock);
    if (m_filter->CurrentState() != State_Stopped) return VFW_E_NOT_STOPPED;
    if (!m_connectedPin) return S_FALSE;

    if (m_allocator) {
        m_allocator->Decommit();
        m_allocator->Release();
        m_allocator = nullptr;
    }
    if (m_memInputPin) {
        m_memInputPin->Release();
        m_memInputPin = nullptr;
    }
    m_connectedPin->Release();
    m_connectedPin = nullptr;
    FreeMediaTypeFields(m_connectedMT);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::ConnectedTo(IPin** pPin) {
    if (!pPin) return E_POINTER;
    ScopedCS guard(&m_lock);
    *pPin = m_connectedPin;
    if (m_connectedPin) {
        m_connectedPin->AddRef();
        return S_OK;
    }
    return VFW_E_NOT_CONNECTED;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::ConnectionMediaType(AM_MEDIA_TYPE* pmt) {
    if (!pmt) return E_POINTER;
    ScopedCS guard(&m_lock);
    if (!m_connectedPin) {
        std::memset(pmt, 0, sizeof(AM_MEDIA_TYPE));
        return VFW_E_NOT_CONNECTED;
    }
    return CopyMediaTypeFields(pmt, &m_connectedMT);
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::QueryPinInfo(PIN_INFO* pInfo) {
    if (!pInfo) return E_POINTER;
    pInfo->pFilter = m_filter;
    m_filter->AddRef();
    pInfo->dir = PINDIR_OUTPUT;
    wcsncpy_s(pInfo->achName, MAX_PIN_NAME, L"Capture", _TRUNCATE);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::QueryDirection(PIN_DIRECTION* pPinDir) {
    if (!pPinDir) return E_POINTER;
    *pPinDir = PINDIR_OUTPUT;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::QueryId(LPWSTR* Id) {
    if (!Id) return E_POINTER;
    const wchar_t* name = L"Capture";
    const size_t bytes = (wcslen(name) + 1) * sizeof(wchar_t);
    *Id = static_cast<LPWSTR>(CoTaskMemAlloc(bytes));
    if (!*Id) return E_OUTOFMEMORY;
    std::memcpy(*Id, name, bytes);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::QueryAccept(const AM_MEDIA_TYPE* pmt) {
    int w, h;
    bool topDown;
    REFERENCE_TIME interval;
    OutPixFmt fmt;
    return ExtractMediaTypeParams(pmt, w, h, topDown, interval, fmt) ? S_OK : S_FALSE;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::EnumMediaTypes(IEnumMediaTypes** ppEnum) {
    if (!ppEnum) return E_POINTER;
    VideoCapSpec specs[32];
    const int n = BuildCapList(specs, 32);
    *ppEnum = new (std::nothrow) CEnumMediaTypes(n, specs);
    return *ppEnum ? S_OK : E_OUTOFMEMORY;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::SetFormat(AM_MEDIA_TYPE* pmt) {
    ScopedCS guard(&m_lock);
    if (m_filter->CurrentState() != State_Stopped) return VFW_E_NOT_STOPPED;

    if (!pmt) {
        FreeMediaTypeFields(m_preferredMT);
        m_hasPreferredMT = false;
        return S_OK;
    }

    int w, h;
    bool topDown;
    REFERENCE_TIME interval;
    OutPixFmt fmt;
    if (!ExtractMediaTypeParams(pmt, w, h, topDown, interval, fmt)) {
        return VFW_E_INVALIDMEDIATYPE;
    }

    AM_MEDIA_TYPE copy{};
    HRESULT hr = CopyMediaTypeFields(&copy, pmt);
    if (FAILED(hr)) return hr;

    // Ensure lSampleSize is properly populated
    if (copy.lSampleSize == 0) {
        copy.lSampleSize = CalcFrameBytes(w, h, fmt);
    }

    FreeMediaTypeFields(m_preferredMT);
    m_preferredMT = copy;
    m_hasPreferredMT = true;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::GetFormat(AM_MEDIA_TYPE** ppmt) {
    if (!ppmt) return E_POINTER;
    ScopedCS guard(&m_lock);

    if (m_connectedPin) {
        *ppmt = CloneMediaTypeAlloc(&m_connectedMT);
        return *ppmt ? S_OK : E_OUTOFMEMORY;
    }
    if (m_hasPreferredMT) {
        *ppmt = CloneMediaTypeAlloc(&m_preferredMT);
        return *ppmt ? S_OK : E_OUTOFMEMORY;
    }

    int w = 1920, h = 1080, fps = 60;
    QueryPreferredConfig(w, h, fps);
    AM_MEDIA_TYPE* mt = static_cast<AM_MEDIA_TYPE*>(CoTaskMemAlloc(sizeof(AM_MEDIA_TYPE)));
    if (!mt) return E_OUTOFMEMORY;
    HRESULT hr = BuildVideoMediaType(mt, w, h, fps, OutPixFmt::NV12);
    if (FAILED(hr)) {
        CoTaskMemFree(mt);
        return hr;
    }
    *ppmt = mt;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::GetNumberOfCapabilities(int* piCount, int* piSize) {
    if (!piCount || !piSize) return E_POINTER;
    VideoCapSpec specs[32];
    *piCount = BuildCapList(specs, 32);
    *piSize  = sizeof(VIDEO_STREAM_CONFIG_CAPS);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::GetStreamCaps(int iIndex, AM_MEDIA_TYPE** ppmt, BYTE* pSCC) {
    if (!ppmt || !pSCC) return E_POINTER;
    if (iIndex < 0) return E_INVALIDARG;

    VideoCapSpec specs[32];
    const int n = BuildCapList(specs, 32);
    if (iIndex >= n) return S_FALSE;

    const auto& s = specs[iIndex];
    AM_MEDIA_TYPE* mt = static_cast<AM_MEDIA_TYPE*>(CoTaskMemAlloc(sizeof(AM_MEDIA_TYPE)));
    if (!mt) return E_OUTOFMEMORY;
    HRESULT hr = BuildVideoMediaType(mt, s.width, s.height, s.fps, s.fmt);
    if (FAILED(hr)) {
        CoTaskMemFree(mt);
        return hr;
    }
    *ppmt = mt;

    auto* scc = reinterpret_cast<VIDEO_STREAM_CONFIG_CAPS*>(pSCC);
    std::memset(scc, 0, sizeof(VIDEO_STREAM_CONFIG_CAPS));
    scc->guid                 = FORMAT_VideoInfo;
    scc->VideoStandard        = AnalogVideo_None;
    scc->InputSize.cx         = s.width;
    scc->InputSize.cy         = s.height;
    scc->MinCroppingSize.cx   = 320;
    scc->MinCroppingSize.cy   = 180;
    scc->MaxCroppingSize.cx   = 3840;
    scc->MaxCroppingSize.cy   = 2160;
    scc->CropGranularityX     = 2;
    scc->CropGranularityY     = 2;
    scc->CropAlignX           = 2;
    scc->CropAlignY           = 2;
    scc->MinOutputSize.cx     = 320;
    scc->MinOutputSize.cy     = 180;
    scc->MaxOutputSize.cx     = 3840;
    scc->MaxOutputSize.cy     = 2160;
    scc->OutputGranularityX   = 2;
    scc->OutputGranularityY   = 2;
    scc->StretchTapsX         = 0;
    scc->StretchTapsY         = 0;
    scc->ShrinkTapsX          = 0;
    scc->ShrinkTapsY          = 0;
    scc->MinFrameInterval     = 166666LL;  // 60 fps
    scc->MaxFrameInterval     = 1000000LL; // 10 fps
    const DWORD frameBytes    = CalcFrameBytes(s.width, s.height, s.fmt);
    scc->MinBitsPerSecond     = frameBytes * 10u * 8u;
    scc->MaxBitsPerSecond     = static_cast<LONG>(static_cast<uint64_t>(frameBytes) * 60ULL * 8ULL);
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::Get(
    REFGUID guidPropSet, DWORD dwPropID,
    LPVOID, DWORD, LPVOID pPropData, DWORD cbPropData, DWORD* pcbReturned)
{
    if (!IsEqualGUID(guidPropSet, kPropSetIDPin)) return E_PROP_SET_UNSUPPORTED;
    if (dwPropID != AMPROPERTY_PIN_CATEGORY)      return E_PROP_ID_UNSUPPORTED;
    if (!pPropData && !pcbReturned)               return E_POINTER;
    if (pcbReturned) *pcbReturned = sizeof(GUID);
    if (!pPropData)  return S_OK;
    if (cbPropData < sizeof(GUID)) return E_UNEXPECTED;
    *static_cast<GUID*>(pPropData) = kPinCategoryCapture;
    return S_OK;
}

HRESULT STDMETHODCALLTYPE CFisheyeOutputPin::QuerySupported(
    REFGUID guidPropSet, DWORD dwPropID, DWORD* pTypeSupport)
{
    if (!IsEqualGUID(guidPropSet, kPropSetIDPin)) return E_PROP_SET_UNSUPPORTED;
    if (dwPropID != AMPROPERTY_PIN_CATEGORY)      return E_PROP_ID_UNSUPPORTED;
    if (pTypeSupport) *pTypeSupport = KSPROPERTY_SUPPORT_GET;
    return S_OK;
}

HRESULT CFisheyeOutputPin::OnPause() {
    ScopedCS guard(&m_lock);
    if (!m_connectedPin || !m_allocator || !m_memInputPin) {
        return S_OK; // unconnected pin can still pause
    }
    HRESULT hr = m_allocator->Commit();
    if (FAILED(hr)) return hr;

    if (!m_thread) {
        m_stopping.store(false, std::memory_order_release);
        m_running.store(false, std::memory_order_release);
        ResetEvent(m_stopEvent);
        ResetEvent(m_runEvent);
        m_thread = CreateThread(nullptr, 0, &CFisheyeOutputPin::ThreadEntry, this, 0, nullptr);
        if (!m_thread) return E_OUTOFMEMORY;
    }
    return S_OK;
}

void CFisheyeOutputPin::OnPauseFromRun() {
    ScopedCS guard(&m_lock);
    m_running.store(false, std::memory_order_release);
    if (m_runEvent) ResetEvent(m_runEvent);
}

HRESULT CFisheyeOutputPin::OnRun(REFERENCE_TIME tStart) {
    ScopedCS guard(&m_lock);
    m_tStart.store(tStart, std::memory_order_release);
    m_running.store(true, std::memory_order_release);
    if (m_runEvent) SetEvent(m_runEvent);
    return S_OK;
}

HRESULT CFisheyeOutputPin::OnStop() {
    HANDLE threadToWait = nullptr;
    IMemAllocator* allocToDecommit = nullptr;

    {
        ScopedCS guard(&m_lock);
        m_running.store(false, std::memory_order_release);
        m_stopping.store(true, std::memory_order_release);
        if (m_stopEvent) SetEvent(m_stopEvent);
        if (m_runEvent)  SetEvent(m_runEvent);
        allocToDecommit = m_allocator;
        if (allocToDecommit) allocToDecommit->AddRef();
        threadToWait = m_thread;
        m_thread = nullptr;
    }

    // Decommit allocator outside m_lock so any blocked GetBuffer() wakes immediately
    if (allocToDecommit) {
        allocToDecommit->Decommit();
        allocToDecommit->Release();
    }

    if (threadToWait) {
        WaitForSingleObject(threadToWait, 3000);
        CloseHandle(threadToWait);
    }
    return S_OK;
}

void CFisheyeOutputPin::EnsureStandbyBuffer(int w, int h, OutPixFmt fmt, bool topDownRGB) {
    const size_t outBytes = CalcFrameBytes(w, h, fmt);
    if (m_standbyBuf.data != nullptr &&
        m_standbyW == w && m_standbyH == h &&
        m_standbyFmt == fmt && m_standbyTopDown == topDownRGB &&
        m_standbyBuf.cap >= outBytes) {
        return;
    }
    if (!m_standbyBuf.Ensure(outBytes)) return;
    if (!m_standbyTmpRGBA.Ensure(static_cast<size_t>(w) * static_cast<size_t>(h) * 4u)) return;

    GenerateStandbyRGBA(m_standbyTmpRGBA.data, w, h);
    ConvertRGBASameSize(m_standbyTmpRGBA.data, w, h, m_standbyBuf.data, fmt, topDownRGB);

    m_standbyW       = w;
    m_standbyH       = h;
    m_standbyFmt     = fmt;
    m_standbyTopDown = topDownRGB;
}

DWORD WINAPI CFisheyeOutputPin::ThreadEntry(LPVOID param) {
    auto* self = static_cast<CFisheyeOutputPin*>(param);
    self->StreamThreadLoop();
    return 0;
}

void CFisheyeOutputPin::StreamThreadLoop() {
    timeBeginPeriod(1);

    FisheyeShmReader shmReader;
    LARGE_INTEGER qpf{};
    QueryPerformanceFrequency(&qpf);
    const double qpcTo100ns = (qpf.QuadPart > 0) ? (10000000.0 / static_cast<double>(qpf.QuadPart)) : 10.0;

    // Wait until Run() or Stop()
    HANDLE waitHandles[2] = { m_stopEvent, m_runEvent };
    DWORD wr = WaitForMultipleObjects(2, waitHandles, FALSE, INFINITE);
    if (wr == WAIT_OBJECT_0 || m_stopping.load(std::memory_order_acquire)) {
        timeEndPeriod(1);
        return;
    }

    LARGE_INTEGER streamStartQpc{};
    QueryPerformanceCounter(&streamStartQpc);
    int64_t frameCount = 0;
    bool firstSample = true;

    while (!m_stopping.load(std::memory_order_acquire)) {
        if (!m_running.load(std::memory_order_acquire)) {
            DWORD wres = WaitForMultipleObjects(2, waitHandles, FALSE, INFINITE);
            if (wres == WAIT_OBJECT_0 || m_stopping.load(std::memory_order_acquire)) break;
            // Re-anchor stream clock smoothly when resuming from Pause -> Run
            QueryPerformanceCounter(&streamStartQpc);
            frameCount = 0;
            firstSample = true;
            continue;
        }

        // Snapshot stream objects safely
        IMemAllocator* pAlloc = nullptr;
        IMemInputPin*  pMemIn = nullptr;
        IReferenceClock* pClock = nullptr;
        int w = 0, h = 0;
        bool topDownRGB = false;
        REFERENCE_TIME interval = 166666LL;
        OutPixFmt fmt = OutPixFmt::NV12;

        {
            ScopedCS guard(&m_lock);
            pAlloc = m_allocator;
            pMemIn = m_memInputPin;
            pClock = m_clock;
            if (pAlloc) pAlloc->AddRef();
            if (pMemIn) pMemIn->AddRef();
            if (pClock) pClock->AddRef();
            w = m_width;
            h = m_height;
            topDownRGB = m_topDownRGB;
            interval = m_interval;
            fmt = m_pixFmt;
        }

        if (!pAlloc || !pMemIn) {
            if (pAlloc) pAlloc->Release();
            if (pMemIn) pMemIn->Release();
            if (pClock) pClock->Release();
            break;
        }

        // Pace to target frame interval
        LARGE_INTEGER nowQpc{};
        QueryPerformanceCounter(&nowQpc);
        const int64_t elapsed100ns = static_cast<int64_t>((nowQpc.QuadPart - streamStartQpc.QuadPart) * qpcTo100ns);
        const int64_t target100ns  = frameCount * interval;
        if (target100ns > elapsed100ns) {
            const int64_t remain100ns = target100ns - elapsed100ns;
            const DWORD waitMs = static_cast<DWORD>(remain100ns / 10000LL);
            if (waitMs > 0) {
                if (WaitForSingleObject(m_stopEvent, waitMs) == WAIT_OBJECT_0) {
                    pAlloc->Release();
                    pMemIn->Release();
                    if (pClock) pClock->Release();
                    break;
                }
            }
        } else if (elapsed100ns - target100ns > interval * 4LL) {
            // Re-anchor clock if downstream stalled significantly
            streamStartQpc = nowQpc;
            frameCount = 0;
        }

        if (m_stopping.load(std::memory_order_acquire)) {
            pAlloc->Release();
            pMemIn->Release();
            if (pClock) pClock->Release();
            break;
        }

        IMediaSample* pSample = nullptr;
        HRESULT hr = pAlloc->GetBuffer(&pSample, nullptr, nullptr, 0);
        if (FAILED(hr) || !pSample) {
            pAlloc->Release();
            pMemIn->Release();
            if (pClock) pClock->Release();
            if (m_stopping.load(std::memory_order_acquire)) break;
            WaitForSingleObject(m_stopEvent, 5);
            continue;
        }

        BYTE* pData = nullptr;
        const long bufCap = pSample->GetSize();
        const DWORD neededBytes = CalcFrameBytes(w, h, fmt);
        if (SUCCEEDED(pSample->GetPointer(&pData)) && pData &&
            neededBytes > 0 && bufCap >= static_cast<long>(neededBytes)) {
            const bool live = shmReader.ReadFrameInto(pData, w, h, fmt, topDownRGB);
            if (!live) {
                EnsureStandbyBuffer(w, h, fmt, topDownRGB);
                if (m_standbyBuf.data && m_standbyBuf.cap >= neededBytes) {
                    std::memcpy(pData, m_standbyBuf.data, neededBytes);
                } else {
                    std::memset(pData, 16, neededBytes);
                }
            }

            pSample->SetActualDataLength(static_cast<long>(neededBytes));
            pSample->SetSyncPoint(TRUE);
            pSample->SetPreroll(FALSE);
            pSample->SetDiscontinuity(firstSample ? TRUE : FALSE);
            firstSample = false;

            REFERENCE_TIME rtStart = frameCount * interval;
            if (pClock) {
                REFERENCE_TIME rtClock = 0;
                if (SUCCEEDED(pClock->GetTime(&rtClock))) {
                    const REFERENCE_TIME t0 = m_tStart.load(std::memory_order_acquire);
                    rtStart = (rtClock > t0) ? (rtClock - t0) : 0;
                }
            }
            REFERENCE_TIME rtStop = rtStart + interval;
            pSample->SetTime(&rtStart, &rtStop);

            hr = pMemIn->Receive(pSample);
            if (FAILED(hr)) {
                pSample->Release();
                pAlloc->Release();
                pMemIn->Release();
                if (pClock) pClock->Release();
                // Downstream requested stop or rejected sample
                if (m_stopping.load(std::memory_order_acquire)) break;
                WaitForSingleObject(m_stopEvent, 10);
                continue;
            }
            ++frameCount;
        }

        pSample->Release();
        pAlloc->Release();
        pMemIn->Release();
        if (pClock) pClock->Release();
    }

    shmReader.CloseAll();
    timeEndPeriod(1);
}

// ============================================================================
// COM Class Factory
// ============================================================================

class CFisheyeClassFactory final : public IClassFactory {
public:
    CFisheyeClassFactory() : m_ref(1) { DllAddRef(); }
    ~CFisheyeClassFactory() { DllRelease(); }

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, IID_IClassFactory)) {
            *ppv = static_cast<IClassFactory*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override {
        return static_cast<ULONG>(m_ref.fetch_add(1, std::memory_order_relaxed) + 1);
    }

    ULONG STDMETHODCALLTYPE Release() override {
        LONG r = m_ref.fetch_sub(1, std::memory_order_acq_rel) - 1;
        if (r == 0) delete this;
        return static_cast<ULONG>(r);
    }

    HRESULT STDMETHODCALLTYPE CreateInstance(IUnknown* pUnkOuter, REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;
        if (pUnkOuter != nullptr) return CLASS_E_NOAGGREGATION;
        auto* filter = new (std::nothrow) CFisheyeFilter();
        if (!filter) return E_OUTOFMEMORY;
        HRESULT hr = filter->QueryInterface(riid, ppv);
        filter->Release();
        return hr;
    }

    HRESULT STDMETHODCALLTYPE LockServer(BOOL fLock) override {
        if (fLock) DllAddRef();
        else       DllRelease();
        return S_OK;
    }

private:
    std::atomic<LONG> m_ref;
};

// ============================================================================
// Registry Helpers (Both System-Wide HKLM and Zero-UAC Per-User HKCU)
// ============================================================================

// Standard DirectShow IFilterMapper2 FilterData blob:
// 1 output pin advertising MEDIATYPE_Video + MEDIASUBTYPE_NV12
static const uint8_t kFilterDataBlob[88] = {
    0x02, 0x00, 0x00, 0x00, // dwVersion = 2
    0x00, 0x00, 0x20, 0x00, // dwMerit = MERIT_DO_NOT_USE (0x00200000)
    0x01, 0x00, 0x00, 0x00, // cPins = 1
    0x00, 0x00, 0x00, 0x00, // reserved
    '0',  'p',  'i',  '3',  // pin 0 signature
    0x08, 0x00, 0x00, 0x00, // REG_PINFLAG_B_OUTPUT
    0x00, 0x00, 0x00, 0x00, // cInstances
    0x01, 0x00, 0x00, 0x00, // nMediaTypes = 1
    0x00, 0x00, 0x00, 0x00, // nMediums = 0
    0x00, 0x00, 0x00, 0x00, // clsPinCategory offset = 0
    '0',  't',  'y',  '3',  // type 0 signature
    0x00, 0x00, 0x00, 0x00, // reserved
    0x38, 0x00, 0x00, 0x00, // offset 56 -> MEDIATYPE_Video
    0x48, 0x00, 0x00, 0x00, // offset 72 -> MEDIASUBTYPE_NV12
    // offset 56: MEDIATYPE_Video ('vids'-0000-0010-8000-00AA00389B71)
    0x76, 0x69, 0x64, 0x73, 0x00, 0x00, 0x10, 0x00,
    0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71,
    // offset 72: MEDIASUBTYPE_NV12 ('NV12'-0000-0010-8000-00AA00389B71)
    0x4E, 0x56, 0x31, 0x32, 0x00, 0x00, 0x10, 0x00,
    0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71,
};

static HRESULT SetRegStringValue(HKEY hRoot, const wchar_t* subKey, const wchar_t* valueName, const wchar_t* data) {
    HKEY hKey = nullptr;
    LONG rc = RegCreateKeyExW(hRoot, subKey, 0, nullptr, REG_OPTION_NON_VOLATILE,
                              KEY_WRITE, nullptr, &hKey, nullptr);
    if (rc != ERROR_SUCCESS) return HRESULT_FROM_WIN32(rc);
    const DWORD bytes = static_cast<DWORD>((wcslen(data) + 1) * sizeof(wchar_t));
    rc = RegSetValueExW(hKey, valueName, 0, REG_SZ, reinterpret_cast<const BYTE*>(data), bytes);
    RegCloseKey(hKey);
    return (rc == ERROR_SUCCESS) ? S_OK : HRESULT_FROM_WIN32(rc);
}

static HRESULT SetRegBinaryValue(HKEY hRoot, const wchar_t* subKey, const wchar_t* valueName,
                                 const void* data, DWORD bytes) {
    HKEY hKey = nullptr;
    LONG rc = RegCreateKeyExW(hRoot, subKey, 0, nullptr, REG_OPTION_NON_VOLATILE,
                              KEY_WRITE, nullptr, &hKey, nullptr);
    if (rc != ERROR_SUCCESS) return HRESULT_FROM_WIN32(rc);
    rc = RegSetValueExW(hKey, valueName, 0, REG_BINARY, static_cast<const BYTE*>(data), bytes);
    RegCloseKey(hKey);
    return (rc == ERROR_SUCCESS) ? S_OK : HRESULT_FROM_WIN32(rc);
}

static HRESULT RegisterInHive(HKEY hRoot, const wchar_t* classesPrefix) {
    wchar_t dllPath[MAX_PATH] = {};
    if (GetModuleFileNameW(g_hModule, dllPath, MAX_PATH) == 0) {
        return HRESULT_FROM_WIN32(GetLastError());
    }

    wchar_t keyClsid[256]    = {};
    wchar_t keyInproc[256]   = {};
    wchar_t keyInstance[256] = {};

    _snwprintf_s(keyClsid, 256, _TRUNCATE, L"%sCLSID\\%s", classesPrefix, FISHEYE_VCAM_CLSID_STR);
    _snwprintf_s(keyInproc, 256, _TRUNCATE, L"%sCLSID\\%s\\InprocServer32", classesPrefix, FISHEYE_VCAM_CLSID_STR);
    _snwprintf_s(keyInstance, 256, _TRUNCATE,
                 L"%sCLSID\\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\\Instance\\%s",
                 classesPrefix, FISHEYE_VCAM_CLSID_STR);

    HRESULT hr = SetRegStringValue(hRoot, keyClsid, nullptr, FISHEYE_VCAM_NAME);
    if (FAILED(hr)) return hr;
    hr = SetRegStringValue(hRoot, keyInproc, nullptr, dllPath);
    if (FAILED(hr)) return hr;
    hr = SetRegStringValue(hRoot, keyInproc, L"ThreadingModel", L"Both");
    if (FAILED(hr)) return hr;

    hr = SetRegStringValue(hRoot, keyInstance, L"FriendlyName", FISHEYE_VCAM_NAME);
    if (FAILED(hr)) return hr;
    hr = SetRegStringValue(hRoot, keyInstance, L"CLSID", FISHEYE_VCAM_CLSID_STR);
    if (FAILED(hr)) return hr;
    hr = SetRegBinaryValue(hRoot, keyInstance, L"FilterData", kFilterDataBlob, sizeof(kFilterDataBlob));
    return hr;
}

static HRESULT UnregisterInHive(HKEY hRoot, const wchar_t* classesPrefix) {
    wchar_t keyClsid[256]    = {};
    wchar_t keyInstance[256] = {};
    _snwprintf_s(keyClsid, 256, _TRUNCATE, L"%sCLSID\\%s", classesPrefix, FISHEYE_VCAM_CLSID_STR);
    _snwprintf_s(keyInstance, 256, _TRUNCATE,
                 L"%sCLSID\\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\\Instance\\%s",
                 classesPrefix, FISHEYE_VCAM_CLSID_STR);
    RegDeleteTreeW(hRoot, keyInstance);
    RegDeleteTreeW(hRoot, keyClsid);
    return S_OK;
}

// ============================================================================
// DLL Exports
// ============================================================================

extern "C" BOOL WINAPI DllMain(HINSTANCE hInstance, DWORD dwReason, LPVOID) {
    if (dwReason == DLL_PROCESS_ATTACH) {
        g_hModule = hInstance;
        DisableThreadLibraryCalls(hInstance);
    }
    return TRUE;
}

extern "C" HRESULT __stdcall DllCanUnloadNow() {
    return (g_dllRefCount.load(std::memory_order_acquire) == 0) ? S_OK : S_FALSE;
}

extern "C" HRESULT __stdcall DllGetClassObject(REFCLSID rclsid, REFIID riid, LPVOID* ppv) {
    if (!ppv) return E_POINTER;
    *ppv = nullptr;
    if (!IsEqualCLSID(rclsid, CLSID_FisheyeLensCam)) {
        return CLASS_E_CLASSNOTAVAILABLE;
    }
    auto* factory = new (std::nothrow) CFisheyeClassFactory();
    if (!factory) return E_OUTOFMEMORY;
    HRESULT hr = factory->QueryInterface(riid, ppv);
    factory->Release();
    return hr;
}

extern "C" HRESULT __stdcall DllRegisterServer() {
    // Register system-wide in HKLM\Software\Classes (called via elevated regsvr32)
    HRESULT hr = RegisterInHive(HKEY_LOCAL_MACHINE, L"Software\\Classes\\");
    if (FAILED(hr)) {
        // Fallback to per-user HKCU if invoked without admin rights
        hr = RegisterInHive(HKEY_CURRENT_USER, L"Software\\Classes\\");
    }
    return hr;
}

extern "C" HRESULT __stdcall DllUnregisterServer() {
    UnregisterInHive(HKEY_LOCAL_MACHINE, L"Software\\Classes\\");
    UnregisterInHive(HKEY_CURRENT_USER, L"Software\\Classes\\");
    return S_OK;
}

extern "C" HRESULT __stdcall DllInstall(BOOL bInstall, LPCWSTR pszCmdLine) {
    const bool perUser = (pszCmdLine != nullptr &&
                          (_wcsicmp(pszCmdLine, L"user") == 0 || _wcsicmp(pszCmdLine, L"hkcu") == 0));
    if (bInstall) {
        if (perUser) {
            return RegisterInHive(HKEY_CURRENT_USER, L"Software\\Classes\\");
        }
        return DllRegisterServer();
    } else {
        if (perUser) {
            return UnregisterInHive(HKEY_CURRENT_USER, L"Software\\Classes\\");
        }
        return DllUnregisterServer();
    }
}
