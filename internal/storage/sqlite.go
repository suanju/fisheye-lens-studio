package storage

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"fisheye_lens/internal/model"

	_ "modernc.org/sqlite"
)

const (
	dbFileName            = "studio.db"
	workspaceSettingsKey  = "workspace_v1"
	legacyMigratedMetaKey = "legacy_presets_migrated"
)

// Store 基于纯 Go SQLite（modernc.org/sqlite）提供工作台设置、自定义预设及收藏状态的事务化持久化。
type Store struct {
	mu     sync.Mutex
	dir    string
	dbPath string
	db     *sql.DB
}

// DefaultConfigDir 返回当前操作系统的应用持久化目录（Windows 为 %APPDATA%\FisheyeLensStudio）。
func DefaultConfigDir() string {
	cfgDir, err := os.UserConfigDir()
	if err != nil || strings.TrimSpace(cfgDir) == "" {
		cfgDir = "."
	}
	return filepath.Join(cfgDir, "FisheyeLensStudio")
}

// OpenDefault 打开默认用户配置目录下的 studio.db SQLite 数据库。
func OpenDefault() (*Store, error) {
	return OpenDir(DefaultConfigDir())
}

// OpenDir 在指定目录中打开或初始化 studio.db，并自动执行 WAL 配置与表结构迁移。
func OpenDir(dir string) (*Store, error) {
	if strings.TrimSpace(dir) == "" {
		dir = DefaultConfigDir()
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, fmt.Errorf("创建配置目录失败 (%s): %w", dir, err)
	}

	dbPath := filepath.Join(dir, dbFileName)
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("打开 SQLite 数据库失败 (%s): %w", dbPath, err)
	}
	// 桌面单进程独占连接池，彻底规避并发写入下的 SQLITE_BUSY 锁冲突。
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	s := &Store{
		dir:    dir,
		dbPath: dbPath,
		db:     db,
	}

	if err := s.initSchema(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) DBPath() string { return s.dbPath }
func (s *Store) Dir() string    { return s.dir }

func (s *Store) initSchema() error {
	pragmas := []string{
		`PRAGMA journal_mode = WAL;`,
		`PRAGMA synchronous = NORMAL;`,
		`PRAGMA busy_timeout = 5000;`,
		`PRAGMA foreign_keys = ON;`,
	}
	for _, stmt := range pragmas {
		if _, err := s.db.Exec(stmt); err != nil {
			return fmt.Errorf("初始化 SQLite PRAGMA (%s) 失败: %w", stmt, err)
		}
	}

	ddl := []string{
		`CREATE TABLE IF NOT EXISTS meta (
			key   TEXT PRIMARY KEY,
			value TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS app_settings (
			key        TEXT PRIMARY KEY,
			value_json TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);`,
		`CREATE TABLE IF NOT EXISTS user_presets (
			id          TEXT PRIMARY KEY,
			name        TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			category    TEXT NOT NULL DEFAULT 'custom',
			tags_json   TEXT NOT NULL DEFAULT '[]',
			favorite    INTEGER NOT NULL DEFAULT 0,
			params_json TEXT NOT NULL,
			updated_at  TEXT NOT NULL,
			sort_order  INTEGER NOT NULL DEFAULT 0
		);`,
		`CREATE TABLE IF NOT EXISTS builtin_preset_overrides (
			preset_id  TEXT PRIMARY KEY,
			favorite   INTEGER NOT NULL DEFAULT 0,
			updated_at TEXT NOT NULL
		);`,
	}
	for _, stmt := range ddl {
		if _, err := s.db.Exec(stmt); err != nil {
			return fmt.Errorf("初始化 SQLite 表结构失败: %w", err)
		}
	}
	return nil
}

// Checkpoint 将 WAL 日志刷回主库文件，确保应用退出后数据库文件独立完整。
func (s *Store) Checkpoint() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return nil
	}
	_, err := s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE);`)
	return err
}

// Close 在退出前强制刷盘并关闭 SQLite 连接。
func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return nil
	}
	_, _ = s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE);`)
	err := s.db.Close()
	s.db = nil
	return err
}

// LoadAppSettings 从 SQLite 读取上次保存的工作台设置；若尚未保存过则返回默认值与 found=false。
func (s *Store) LoadAppSettings() (model.AppSettings, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	defaults := model.DefaultAppSettings()
	if s.db == nil {
		return defaults, false, nil
	}

	var raw string
	err := s.db.QueryRow(
		`SELECT value_json FROM app_settings WHERE key = ?`,
		workspaceSettingsKey,
	).Scan(&raw)
	if err == sql.ErrNoRows {
		return defaults, false, nil
	}
	if err != nil {
		return defaults, false, fmt.Errorf("读取 SQLite 工作台设置失败: %w", err)
	}

	// 在默认结构体基础上反序列化，确保新增字段平滑兼容旧版存储记录。
	out := defaults
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return defaults, false, fmt.Errorf("解析 SQLite 工作台设置 JSON 失败: %w", err)
	}
	return out, true, nil
}

// SaveAppSettings 以原子事务将完整工作台设置写入 SQLite。
func (s *Store) SaveAppSettings(cfg model.AppSettings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return nil
	}

	now := time.Now().UTC().Format(time.RFC3339)
	if cfg.Version <= 0 {
		cfg.Version = model.CurrentSettingsVersion
	}
	cfg.UpdatedAt = now

	raw, err := json.Marshal(cfg)
	if err != nil {
		return fmt.Errorf("序列化工作台设置失败: %w", err)
	}

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.Exec(
		`INSERT INTO app_settings (key, value_json, updated_at)
		 VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET
		   value_json = excluded.value_json,
		   updated_at = excluded.updated_at`,
		workspaceSettingsKey,
		string(raw),
		now,
	)
	if err != nil {
		return fmt.Errorf("写入 SQLite 工作台设置失败: %w", err)
	}

	return tx.Commit()
}

// LoadPresetsState 读取内置预设收藏覆盖与全部用户自定义预设。
func (s *Store) LoadPresetsState() (map[string]bool, []model.Preset, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	favs := make(map[string]bool)
	var users []model.Preset
	if s.db == nil {
		return favs, users, nil
	}

	favRows, err := s.db.Query(`SELECT preset_id, favorite FROM builtin_preset_overrides`)
	if err != nil {
		return nil, nil, fmt.Errorf("读取内置预设收藏状态失败: %w", err)
	}
	defer favRows.Close()
	for favRows.Next() {
		var id string
		var favInt int
		if scanErr := favRows.Scan(&id, &favInt); scanErr == nil && id != "" {
			favs[id] = favInt != 0
		}
	}

	presetRows, err := s.db.Query(
		`SELECT id, name, description, category, tags_json, favorite, params_json, updated_at
		 FROM user_presets
		 ORDER BY sort_order ASC, updated_at ASC`,
	)
	if err != nil {
		return favs, nil, fmt.Errorf("读取用户预设失败: %w", err)
	}
	defer presetRows.Close()

	for presetRows.Next() {
		var (
			id, name, desc, cat, tagsRaw, paramsRaw, updatedAt string
			favInt                                             int
		)
		if scanErr := presetRows.Scan(&id, &name, &desc, &cat, &tagsRaw, &favInt, &paramsRaw, &updatedAt); scanErr != nil {
			continue
		}
		var tags []string
		_ = json.Unmarshal([]byte(tagsRaw), &tags)
		if tags == nil {
			tags = []string{}
		}
		params := model.DefaultFisheyeParams()
		_ = json.Unmarshal([]byte(paramsRaw), &params)

		users = append(users, model.Preset{
			ID:          id,
			Name:        name,
			Description: desc,
			Category:    cat,
			Tags:        tags,
			Favorite:    favInt != 0,
			BuiltIn:     false,
			UpdatedAt:   updatedAt,
			Params:      params,
		})
	}
	return favs, users, nil
}

// SavePresetsState 在单次 SQLite 事务中原子持久化内置收藏状态与用户自定义预设列表。
func (s *Store) SavePresetsState(builtInFavorites map[string]bool, userPresets []model.Preset) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.db == nil {
		return nil
	}

	now := time.Now().UTC().Format(time.RFC3339)
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`DELETE FROM builtin_preset_overrides`); err != nil {
		return err
	}
	for id, fav := range builtInFavorites {
		favInt := 0
		if fav {
			favInt = 1
		}
		if _, err := tx.Exec(
			`INSERT INTO builtin_preset_overrides (preset_id, favorite, updated_at) VALUES (?, ?, ?)`,
			id, favInt, now,
		); err != nil {
			return err
		}
	}

	if _, err := tx.Exec(`DELETE FROM user_presets`); err != nil {
		return err
	}
	for idx, p := range userPresets {
		if p.BuiltIn {
			continue
		}
		tags := p.Tags
		if tags == nil {
			tags = []string{}
		}
		tagsBytes, err := json.Marshal(tags)
		if err != nil {
			return err
		}
		paramsBytes, err := json.Marshal(p.Params)
		if err != nil {
			return err
		}
		favInt := 0
		if p.Favorite {
			favInt = 1
		}
		updatedAt := p.UpdatedAt
		if strings.TrimSpace(updatedAt) == "" {
			updatedAt = now
		}
		if _, err := tx.Exec(
			`INSERT INTO user_presets (id, name, description, category, tags_json, favorite, params_json, updated_at, sort_order)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			p.ID, p.Name, p.Description, p.Category, string(tagsBytes), favInt, string(paramsBytes), updatedAt, idx,
		); err != nil {
			return err
		}
	}

	return tx.Commit()
}

type legacyPresetStoreV2 struct {
	Version          int             `json:"version"`
	BuiltInFavorites map[string]bool `json:"builtInFavorites,omitempty"`
	UserPresets      []model.Preset  `json:"userPresets"`
}

// MigrateLegacyPresetFiles 在首次升级到 SQLite 时，自动将历史 presets_v2.json 或 presets.json 中的自定义预设与收藏迁移至数据库。
func (s *Store) MigrateLegacyPresetFiles(v2Path, legacyPath string) (bool, error) {
	s.mu.Lock()
	if s.db == nil {
		s.mu.Unlock()
		return false, nil
	}

	var migrated string
	err := s.db.QueryRow(`SELECT value FROM meta WHERE key = ?`, legacyMigratedMetaKey).Scan(&migrated)
	if err == nil && migrated == "1" {
		s.mu.Unlock()
		return false, nil
	}

	var existingUsers, existingFavs int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM user_presets`).Scan(&existingUsers)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM builtin_preset_overrides`).Scan(&existingFavs)
	if existingUsers > 0 || existingFavs > 0 {
		_, _ = s.db.Exec(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, '1')`, legacyMigratedMetaKey)
		s.mu.Unlock()
		return false, nil
	}
	s.mu.Unlock()

	var favs map[string]bool
	var users []model.Preset
	found := false

	if v2Path != "" {
		if raw, readErr := os.ReadFile(v2Path); readErr == nil {
			var parsed legacyPresetStoreV2
			if jsonErr := json.Unmarshal(raw, &parsed); jsonErr == nil {
				favs = parsed.BuiltInFavorites
				users = parsed.UserPresets
				found = true
			}
		}
	}
	if !found && legacyPath != "" {
		if raw, readErr := os.ReadFile(legacyPath); readErr == nil {
			var legacyList []model.Preset
			if jsonErr := json.Unmarshal(raw, &legacyList); jsonErr == nil {
				users = legacyList
				found = true
			}
		}
	}

	if found {
		if err := s.SavePresetsState(favs, users); err != nil {
			return false, err
		}
	}

	s.mu.Lock()
	_, _ = s.db.Exec(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, '1')`, legacyMigratedMetaKey)
	s.mu.Unlock()
	return found, nil
}
