// Command winresgen generates a Windows COFF resource object (.syso) containing
// the application's multi-resolution icon (RT_GROUP_ICON ID 3 for Wails v3 & Explorer),
// Win32 version info (RT_VERSION), and application manifest (RT_MANIFEST).
//
// Zero third-party dependencies are required; it works offline with only the Go toolchain.
package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
)

const (
	rtIcon      uint16 = 3
	rtGroupIcon uint16 = 14
	rtVersion   uint16 = 16
	rtManifest  uint16 = 24

	// Wails v3 runtime (webview_window_windows.go & dialogs_windows.go) loads
	// the embedded application icon specifically from resource ID 3.
	wailsAppIconGroupID uint16 = 3
	defaultLCID         uint16 = 0x0409
)

type archSpec struct {
	machine         uint16
	relocType       uint16
	characteristics uint16
}

var supportedArchs = map[string]archSpec{
	"amd64": {machine: 0x8664, relocType: 0x0003, characteristics: 0x0000}, // IMAGE_REL_AMD64_ADDR32NB
	"arm64": {machine: 0xAA64, relocType: 0x0002, characteristics: 0x0000}, // IMAGE_REL_ARM64_ADDR32NB
	"386":   {machine: 0x014C, relocType: 0x0007, characteristics: 0x0100}, // IMAGE_REL_I386_DIR32NB
}

type versionJSON struct {
	Fixed struct {
		FileVersion    string `json:"file_version"`
		ProductVersion string `json:"product_version"`
	} `json:"fixed"`
	Info map[string]map[string]string `json:"info"`
}

type icoImage struct {
	width      uint8
	height     uint8
	colorCount uint8
	reserved   uint8
	planes     uint16
	bitCount   uint16
	data       []byte
}

func parseICO(raw []byte) ([]icoImage, error) {
	if len(raw) < 6 {
		return nil, errors.New("ico file too short")
	}
	reserved := binary.LittleEndian.Uint16(raw[0:2])
	resType := binary.LittleEndian.Uint16(raw[2:4])
	count := binary.LittleEndian.Uint16(raw[4:6])
	if reserved != 0 || resType != 1 || count == 0 {
		return nil, fmt.Errorf("invalid ico header (reserved=%d type=%d count=%d)", reserved, resType, count)
	}
	dirEnd := 6 + int(count)*16
	if len(raw) < dirEnd {
		return nil, errors.New("ico directory truncated")
	}

	images := make([]icoImage, 0, count)
	for i := 0; i < int(count); i++ {
		off := 6 + i*16
		entry := raw[off : off+16]
		size := binary.LittleEndian.Uint32(entry[8:12])
		dataOff := binary.LittleEndian.Uint32(entry[12:16])
		if size == 0 || uint64(dataOff)+uint64(size) > uint64(len(raw)) {
			return nil, fmt.Errorf("ico entry %d out of bounds (offset=%d size=%d)", i, dataOff, size)
		}
		planes := binary.LittleEndian.Uint16(entry[4:6])
		if planes == 0 {
			planes = 1
		}
		bitCount := binary.LittleEndian.Uint16(entry[6:8])
		if bitCount == 0 {
			bitCount = 32
		}
		imgBytes := make([]byte, size)
		copy(imgBytes, raw[dataOff:dataOff+size])
		images = append(images, icoImage{
			width:      entry[0],
			height:     entry[1],
			colorCount: entry[2],
			reserved:   entry[3],
			planes:     planes,
			bitCount:   bitCount,
			data:       imgBytes,
		})
	}
	return images, nil
}

func buildGroupIconData(images []icoImage) []byte {
	var buf bytes.Buffer
	_ = binary.Write(&buf, binary.LittleEndian, uint16(0))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(1))
	_ = binary.Write(&buf, binary.LittleEndian, uint16(len(images)))
	for i, img := range images {
		buf.WriteByte(img.width)
		buf.WriteByte(img.height)
		buf.WriteByte(img.colorCount)
		buf.WriteByte(img.reserved)
		_ = binary.Write(&buf, binary.LittleEndian, img.planes)
		_ = binary.Write(&buf, binary.LittleEndian, img.bitCount)
		_ = binary.Write(&buf, binary.LittleEndian, uint32(len(img.data)))
		_ = binary.Write(&buf, binary.LittleEndian, uint16(i+1))
	}
	return buf.Bytes()
}

func parseQuadVersion(s string) ([4]uint16, error) {
	var out [4]uint16
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return out, nil
	}
	parts := strings.Split(trimmed, ".")
	if len(parts) > 4 {
		return out, fmt.Errorf("version %q has more than 4 components", s)
	}
	for i, p := range parts {
		v, err := strconv.ParseUint(strings.TrimSpace(p), 10, 16)
		if err != nil {
			return out, fmt.Errorf("invalid version component %q in %q: %w", p, s, err)
		}
		out[i] = uint16(v)
	}
	return out, nil
}

func encodeUTF16Null(s string) ([]byte, uint16) {
	units := utf16.Encode([]rune(s))
	units = append(units, 0)
	b := make([]byte, len(units)*2)
	for i, u := range units {
		binary.LittleEndian.PutUint16(b[i*2:], u)
	}
	return b, uint16(len(units))
}

func pad4(buf *bytes.Buffer) {
	for buf.Len()%4 != 0 {
		buf.WriteByte(0)
	}
}

func writeVersionNode(key string, wType uint16, wValueLen uint16, value []byte, children [][]byte) []byte {
	var buf bytes.Buffer
	// Reserve 6 bytes for header (wLength, wValueLength, wType).
	buf.Write(make([]byte, 6))
	keyBytes, _ := encodeUTF16Null(key)
	buf.Write(keyBytes)

	if len(value) > 0 {
		pad4(&buf)
		buf.Write(value)
	}
	for _, child := range children {
		pad4(&buf)
		buf.Write(child)
	}

	raw := buf.Bytes()
	binary.LittleEndian.PutUint16(raw[0:2], uint16(len(raw)))
	binary.LittleEndian.PutUint16(raw[2:4], wValueLen)
	binary.LittleEndian.PutUint16(raw[4:6], wType)
	return raw
}

func buildVersionInfo(rawJSON []byte) ([]byte, uint16, error) {
	var cfg versionJSON
	if err := json.Unmarshal(rawJSON, &cfg); err != nil {
		return nil, 0, fmt.Errorf("parse info.json: %w", err)
	}

	fileVer, err := parseQuadVersion(cfg.Fixed.FileVersion)
	if err != nil {
		return nil, 0, err
	}
	prodVerStr := cfg.Fixed.ProductVersion
	if strings.TrimSpace(prodVerStr) == "" {
		prodVerStr = cfg.Fixed.FileVersion
	}
	prodVer, err := parseQuadVersion(prodVerStr)
	if err != nil {
		return nil, 0, err
	}

	// VS_FIXEDFILEINFO (52 bytes)
	var fixed bytes.Buffer
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(0xFEEF04BD))                      // dwSignature
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(0x00010000))                      // dwStrucVersion
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(fileVer[0])<<16|uint32(fileVer[1])) // dwFileVersionMS
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(fileVer[2])<<16|uint32(fileVer[3])) // dwFileVersionLS
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(prodVer[0])<<16|uint32(prodVer[1])) // dwProductVersionMS
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(prodVer[2])<<16|uint32(prodVer[3])) // dwProductVersionLS
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(0x0000003F))                      // dwFileFlagsMask
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(0x00000000))                      // dwFileFlags
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(0x00040004))                      // dwFileOS (VOS_NT_WINDOWS32)
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(0x00000001))                      // dwFileType (VFT_APP)
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(0x00000000))                      // dwFileSubtype
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(0x00000000))                      // dwFileDateMS
	_ = binary.Write(&fixed, binary.LittleEndian, uint32(0x00000000))                      // dwFileDateLS

	langKeys := make([]string, 0, len(cfg.Info))
	for k := range cfg.Info {
		langKeys = append(langKeys, k)
	}
	sort.Strings(langKeys)

	var stringTables [][]byte
	var translations bytes.Buffer
	primaryLCID := defaultLCID

	for idx, langHex := range langKeys {
		lcid64, err := strconv.ParseUint(strings.TrimPrefix(strings.ToLower(strings.TrimSpace(langHex)), "0x"), 16, 16)
		if err != nil {
			return nil, 0, fmt.Errorf("invalid LCID key %q: %w", langHex, err)
		}
		lcid := uint16(lcid64)
		if idx == 0 {
			primaryLCID = lcid
		}
		entries := cfg.Info[langHex]
		propKeys := make([]string, 0, len(entries))
		for pk := range entries {
			propKeys = append(propKeys, pk)
		}
		sort.Strings(propKeys)

		var strNodes [][]byte
		for _, pk := range propKeys {
			valBytes, valUnits := encodeUTF16Null(entries[pk])
			strNodes = append(strNodes, writeVersionNode(pk, 1, valUnits, valBytes, nil))
		}

		tableKey := fmt.Sprintf("%04x04b0", lcid)
		stringTables = append(stringTables, writeVersionNode(tableKey, 1, 0, nil, strNodes))
		_ = binary.Write(&translations, binary.LittleEndian, lcid)
		_ = binary.Write(&translations, binary.LittleEndian, uint16(0x04b0)) // Unicode codepage 1200
	}

	var rootChildren [][]byte
	if len(stringTables) > 0 {
		rootChildren = append(rootChildren, writeVersionNode("StringFileInfo", 1, 0, nil, stringTables))
		varNode := writeVersionNode("Translation", 0, uint16(translations.Len()), translations.Bytes(), nil)
		rootChildren = append(rootChildren, writeVersionNode("VarFileInfo", 1, 0, nil, [][]byte{varNode}))
	}

	root := writeVersionNode("VS_VERSION_INFO", 0, uint16(fixed.Len()), fixed.Bytes(), rootChildren)
	return root, primaryLCID, nil
}

type resourceItem struct {
	resType uint16
	resID   uint16
	langID  uint16
	data    []byte
}

func buildCOFFSyso(spec archSpec, items []resourceItem) ([]byte, error) {
	if len(items) == 0 {
		return nil, errors.New("no resources to embed")
	}

	// Group resources into a 3-level tree: Type -> ID -> Lang -> Data.
	type langEntry struct {
		langID uint16
		data   []byte
	}
	type idGroup struct {
		id    uint16
		langs []langEntry
	}
	type typeGroup struct {
		typ uint16
		ids []idGroup
	}

	byType := make(map[uint16]map[uint16][]langEntry)
	for _, item := range items {
		if byType[item.resType] == nil {
			byType[item.resType] = make(map[uint16][]langEntry)
		}
		byType[item.resType][item.resID] = append(byType[item.resType][item.resID], langEntry{
			langID: item.langID,
			data:   item.data,
		})
	}

	types := make([]typeGroup, 0, len(byType))
	for typ, idMap := range byType {
		ids := make([]idGroup, 0, len(idMap))
		for id, langs := range idMap {
			sort.Slice(langs, func(i, j int) bool { return langs[i].langID < langs[j].langID })
			ids = append(ids, idGroup{id: id, langs: langs})
		}
		sort.Slice(ids, func(i, j int) bool { return ids[i].id < ids[j].id })
		types = append(types, typeGroup{typ: typ, ids: ids})
	}
	sort.Slice(types, func(i, j int) bool { return types[i].typ < types[j].typ })

	// Precompute exact section-relative offsets for every directory table, leaf, and payload.
	dirSize := func(n int) uint32 { return uint32(16 + n*8) }

	cursor := dirSize(len(types)) // Level 1 (Type directory) starts at offset 0.

	typeOffsets := make([]uint32, len(types))
	for i, tg := range types {
		typeOffsets[i] = cursor
		cursor += dirSize(len(tg.ids))
	}

	idOffsets := make([][]uint32, len(types))
	for i, tg := range types {
		idOffsets[i] = make([]uint32, len(tg.ids))
		for j, ig := range tg.ids {
			idOffsets[i][j] = cursor
			cursor += dirSize(len(ig.langs))
		}
	}

	type leafLayout struct {
		entryOffset uint32
		dataOffset  uint32
		data        []byte
	}
	leafOffsets := make([][][]uint32, len(types))
	var leaves []leafLayout
	for i, tg := range types {
		leafOffsets[i] = make([][]uint32, len(tg.ids))
		for j, ig := range tg.ids {
			leafOffsets[i][j] = make([]uint32, len(ig.langs))
			for k, lg := range ig.langs {
				leafOffsets[i][j][k] = cursor
				leaves = append(leaves, leafLayout{
					entryOffset: cursor,
					data:        lg.data,
				})
				cursor += 16 // sizeof(IMAGE_RESOURCE_DATA_ENTRY)
			}
		}
	}

	for i := range leaves {
		// Align each data payload to 8 bytes.
		cursor = (cursor + 7) &^ 7
		leaves[i].dataOffset = cursor
		cursor += uint32(len(leaves[i].data))
	}
	cursor = (cursor + 3) &^ 3

	// Assemble .rsrc section bytes.
	var rsrc bytes.Buffer
	writeDirHeader := func(numIDEntries int) {
		_ = binary.Write(&rsrc, binary.LittleEndian, uint32(0)) // Characteristics
		_ = binary.Write(&rsrc, binary.LittleEndian, uint32(0)) // TimeDateStamp
		_ = binary.Write(&rsrc, binary.LittleEndian, uint16(0)) // MajorVersion
		_ = binary.Write(&rsrc, binary.LittleEndian, uint16(0)) // MinorVersion
		_ = binary.Write(&rsrc, binary.LittleEndian, uint16(0)) // NumberOfNamedEntries
		_ = binary.Write(&rsrc, binary.LittleEndian, uint16(numIDEntries))
	}
	writeDirEntry := func(id uint16, offset uint32, isSubdir bool) {
		_ = binary.Write(&rsrc, binary.LittleEndian, uint32(id))
		if isSubdir {
			offset |= 0x80000000
		}
		_ = binary.Write(&rsrc, binary.LittleEndian, offset)
	}

	// Level 1: Types
	writeDirHeader(len(types))
	for i, tg := range types {
		writeDirEntry(tg.typ, typeOffsets[i], true)
	}
	// Level 2: IDs
	for i, tg := range types {
		writeDirHeader(len(tg.ids))
		for j, ig := range tg.ids {
			writeDirEntry(ig.id, idOffsets[i][j], true)
		}
	}
	// Level 3: Languages
	for i, tg := range types {
		for j, ig := range tg.ids {
			writeDirHeader(len(ig.langs))
			for k, lg := range ig.langs {
				writeDirEntry(lg.langID, leafOffsets[i][j][k], false)
			}
		}
	}
	// Data Entries
	for _, lf := range leaves {
		_ = binary.Write(&rsrc, binary.LittleEndian, lf.dataOffset)       // OffsetToData (relocated via ADDR32NB)
		_ = binary.Write(&rsrc, binary.LittleEndian, uint32(len(lf.data))) // Size
		_ = binary.Write(&rsrc, binary.LittleEndian, uint32(0))            // CodePage
		_ = binary.Write(&rsrc, binary.LittleEndian, uint32(0))            // Reserved
	}
	// Data Payloads
	for _, lf := range leaves {
		for uint32(rsrc.Len()) < lf.dataOffset {
			rsrc.WriteByte(0)
		}
		rsrc.Write(lf.data)
	}
	for uint32(rsrc.Len()) < cursor {
		rsrc.WriteByte(0)
	}

	rsrcBytes := rsrc.Bytes()
	const (
		coffHeaderSize    = 20
		sectionHeaderSize = 40
		relocSize         = 10
	)
	rawDataPtr := uint32(coffHeaderSize + sectionHeaderSize)
	relocsPtr := rawDataPtr + uint32(len(rsrcBytes))
	symTablePtr := relocsPtr + uint32(len(leaves)*relocSize)

	var coff bytes.Buffer
	// 1. COFF File Header (20 bytes)
	_ = binary.Write(&coff, binary.LittleEndian, spec.machine)
	_ = binary.Write(&coff, binary.LittleEndian, uint16(1)) // NumberOfSections
	_ = binary.Write(&coff, binary.LittleEndian, uint32(0)) // TimeDateStamp
	_ = binary.Write(&coff, binary.LittleEndian, symTablePtr)
	_ = binary.Write(&coff, binary.LittleEndian, uint32(1)) // NumberOfSymbols
	_ = binary.Write(&coff, binary.LittleEndian, uint16(0)) // SizeOfOptionalHeader
	_ = binary.Write(&coff, binary.LittleEndian, spec.characteristics)

	// 2. Section Header (.rsrc, 40 bytes)
	coff.Write([]byte{'.', 'r', 's', 'r', 'c', 0, 0, 0})
	_ = binary.Write(&coff, binary.LittleEndian, uint32(0))               // VirtualSize
	_ = binary.Write(&coff, binary.LittleEndian, uint32(0))               // VirtualAddress
	_ = binary.Write(&coff, binary.LittleEndian, uint32(len(rsrcBytes)))  // SizeOfRawData
	_ = binary.Write(&coff, binary.LittleEndian, rawDataPtr)              // PointerToRawData
	_ = binary.Write(&coff, binary.LittleEndian, relocsPtr)               // PointerToRelocations
	_ = binary.Write(&coff, binary.LittleEndian, uint32(0))               // PointerToLinenumbers
	_ = binary.Write(&coff, binary.LittleEndian, uint16(len(leaves)))     // NumberOfRelocations
	_ = binary.Write(&coff, binary.LittleEndian, uint16(0))               // NumberOfLinenumbers
	_ = binary.Write(&coff, binary.LittleEndian, uint32(0x40000040))      // INITIALIZED_DATA | MEM_READ

	// 3. Raw .rsrc section data
	coff.Write(rsrcBytes)

	// 4. Relocations (10 bytes each)
	for _, lf := range leaves {
		_ = binary.Write(&coff, binary.LittleEndian, lf.entryOffset) // VirtualAddress of OffsetToData
		_ = binary.Write(&coff, binary.LittleEndian, uint32(0))      // SymbolTableIndex (.rsrc)
		_ = binary.Write(&coff, binary.LittleEndian, spec.relocType)
	}

	// 5. Symbol Table (18 bytes: 1 static section symbol ".rsrc")
	coff.Write([]byte{'.', 'r', 's', 'r', 'c', 0, 0, 0})
	_ = binary.Write(&coff, binary.LittleEndian, uint32(0)) // Value
	_ = binary.Write(&coff, binary.LittleEndian, int16(1))  // SectionNumber (1-based)
	_ = binary.Write(&coff, binary.LittleEndian, uint16(0)) // Type
	coff.WriteByte(3)                                       // StorageClass: IMAGE_SYM_CLASS_STATIC
	coff.WriteByte(0)                                       // NumberOfAuxSymbols

	// 6. String Table (4 bytes = empty)
	_ = binary.Write(&coff, binary.LittleEndian, uint32(4))

	return coff.Bytes(), nil
}

func generateSyso(arch, iconPath, manifestPath, infoPath, outPath string) error {
	spec, ok := supportedArchs[arch]
	if !ok {
		return fmt.Errorf("unsupported arch %q (supported: amd64, arm64, 386)", arch)
	}

	var items []resourceItem

	if iconPath != "" {
		rawICO, err := os.ReadFile(iconPath)
		if err != nil {
			return fmt.Errorf("read icon %q: %w", iconPath, err)
		}
		images, err := parseICO(rawICO)
		if err != nil {
			return fmt.Errorf("parse icon %q: %w", iconPath, err)
		}
		for i, img := range images {
			items = append(items, resourceItem{
				resType: rtIcon,
				resID:   uint16(i + 1),
				langID:  defaultLCID,
				data:    img.data,
			})
		}
		items = append(items, resourceItem{
			resType: rtGroupIcon,
			resID:   wailsAppIconGroupID,
			langID:  defaultLCID,
			data:    buildGroupIconData(images),
		})
	}

	if infoPath != "" {
		rawInfo, err := os.ReadFile(infoPath)
		if err != nil {
			return fmt.Errorf("read info %q: %w", infoPath, err)
		}
		verData, lcid, err := buildVersionInfo(rawInfo)
		if err != nil {
			return err
		}
		items = append(items, resourceItem{
			resType: rtVersion,
			resID:   1,
			langID:  lcid,
			data:    verData,
		})
	}

	if manifestPath != "" {
		rawManifest, err := os.ReadFile(manifestPath)
		if err != nil {
			return fmt.Errorf("read manifest %q: %w", manifestPath, err)
		}
		items = append(items, resourceItem{
			resType: rtManifest,
			resID:   1,
			langID:  defaultLCID,
			data:    rawManifest,
		})
	}

	sysoBytes, err := buildCOFFSyso(spec, items)
	if err != nil {
		return err
	}

	if dir := filepath.Dir(outPath); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return fmt.Errorf("create output dir %q: %w", dir, err)
		}
	}
	if err := os.WriteFile(outPath, sysoBytes, 0o644); err != nil {
		return fmt.Errorf("write syso %q: %w", outPath, err)
	}
	return nil
}

func main() {
	arch := flag.String("arch", runtime.GOARCH, "target Windows architecture: amd64, arm64, or 386")
	iconPath := flag.String("icon", "", "path to multi-resolution .ico file")
	manifestPath := flag.String("manifest", "", "path to Windows application .manifest XML file")
	infoPath := flag.String("info", "", "path to Wails-compatible Windows info.json version metadata")
	outPath := flag.String("out", "", "output .syso path (defaults to rsrc_windows_<arch>.syso)")
	flag.Parse()

	target := strings.TrimSpace(*outPath)
	if target == "" {
		target = fmt.Sprintf("rsrc_windows_%s.syso", *arch)
	}
	if err := generateSyso(*arch, *iconPath, *manifestPath, *infoPath, target); err != nil {
		fmt.Fprintf(os.Stderr, "winresgen failed: %v\n", err)
		os.Exit(1)
	}
	fmt.Printf("Generated %s (arch=%s)\n", target, *arch)
}
