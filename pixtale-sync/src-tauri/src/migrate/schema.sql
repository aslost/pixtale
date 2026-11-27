CREATE TABLE IF NOT EXISTS user (
    user_id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    avatar TEXT NOT NULL DEFAULT '',
    type INTEGER NOT NULL,
    token TEXT NOT NULL,
    endpoint TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS storage (
    storage_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    path TEXT NOT NULL,
    storage_id TEXT NOT NULL DEFAULT '',
    media_type INTEGER NOT NULL DEFAULT 0,
    min_size_mb INTEGER NOT NULL DEFAULT 0 CHECK (min_size_mb >= 0),
    max_size_mb INTEGER NOT NULL DEFAULT 0 CHECK (max_size_mb >= 0),
    item_count INTEGER NOT NULL DEFAULT 0,
    item_size INTEGER NOT NULL DEFAULT 0,
    completed_count INTEGER NOT NULL DEFAULT 0,
    completed_size INTEGER NOT NULL DEFAULT 0,
    task_status INTEGER NOT NULL DEFAULT 1,
    last_sync_at TEXT,
    sort_at INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS task_user_id_idx ON task(user_id);

CREATE TABLE IF NOT EXISTS log (
    id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    task_name TEXT NOT NULL DEFAULT '',
    event_name TEXT NOT NULL DEFAULT '',
    status INTEGER NOT NULL DEFAULT 1,
    message TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    task_interval INTEGER NOT NULL DEFAULT 10,
    upload_timeout INTEGER NOT NULL DEFAULT 300 CHECK (upload_timeout > 0),
    log_max_count INTEGER NOT NULL DEFAULT 10000,
    task_status INTEGER NOT NULL DEFAULT 2,
    upload_concurrency INTEGER NOT NULL DEFAULT 1,
    last_sync_at TEXT,
    schema_version INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO settings (id) VALUES (1);
