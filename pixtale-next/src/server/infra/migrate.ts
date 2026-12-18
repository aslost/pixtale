import type Database from 'better-sqlite3'
import type { AnyD1Database } from 'drizzle-orm/d1'
import { SETTING_KEY } from '@/server/const/global'
import { type Setting } from '@/server/entity/setting'
import { SettingListStyleEnum, SettingPublicAlbumEnum, SettingSyncDeleteEnum } from '@/server/enums/setting-enum'

// 这个模块负责初始化 SQLite 和 D1 的表结构与默认数据。

// 建表时写入默认设置，初始化成功后再写入版本。
const settingDefaults: Omit<Setting, 'schema_version'> = {
  title: 'Pixtale',
  syncDelete: SettingSyncDeleteEnum.ENABLE,
  clearLast: 7,
  publicAlbum: SettingPublicAlbumEnum.DISABLE,
  listStyle: SettingListStyleEnum.MASONRY,
}

const createTableSqlList = [
  `CREATE TABLE IF NOT EXISTS user (
        user_id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL,
        salt TEXT NOT NULL,
        avatar TEXT NOT NULL DEFAULT '',
        type INTEGER NOT NULL DEFAULT 2,
        sort INTEGER NOT NULL DEFAULT 0,
        status INTEGER NOT NULL DEFAULT 0,
        create_time TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    )`,

  `CREATE TABLE IF NOT EXISTS album (
        album_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        sort INTEGER NOT NULL DEFAULT 0,
        public INTEGER NOT NULL DEFAULT 1,
        create_time TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        update_time TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        user_id TEXT NOT NULL
    )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_album_user_id_name
        ON album (user_id, name)`,

  `CREATE TABLE IF NOT EXISTS photo (
        photo_id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        thumb_hash TEXT,
        checksum TEXT,
        type TEXT NOT NULL,
        type_desc TEXT NOT NULL,
        size INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        duration INTEGER,
        taken_time TEXT,
        create_time TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
        recycle_time TEXT,
        user_id TEXT NOT NULL,
        status INTEGER NOT NULL DEFAULT 1,
        favorite INTEGER NOT NULL DEFAULT 1,
        storage_id TEXT
    )`,
  `CREATE INDEX IF NOT EXISTS idx_photo_user_status_taken_id
        ON photo (user_id, status, taken_time, photo_id)`,
  `DROP INDEX IF EXISTS idx_photo_user_status_taken_time`,
  `CREATE INDEX IF NOT EXISTS idx_photo_status_recycle_time
        ON photo (status, recycle_time)`,
  `CREATE INDEX IF NOT EXISTS idx_photo_user_checksum_name_id
        ON photo (user_id, checksum, name, photo_id)`,
  `CREATE INDEX IF NOT EXISTS idx_photo_user_name_size_id
        ON photo (user_id, name, size, photo_id)`,
  `CREATE INDEX IF NOT EXISTS idx_photo_storage_photo
        ON photo (storage_id, photo_id)`,

  `CREATE TABLE IF NOT EXISTS file (
        file_id TEXT PRIMARY KEY NOT NULL,
        photo_id TEXT NOT NULL,
        key TEXT NOT NULL,
        type INTEGER NOT NULL,
        file_type TEXT NOT NULL,
        size INTEGER NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_file_photo_size ON file (photo_id, size)`,
  `DROP INDEX IF EXISTS idx_file_photo_id`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_file_key ON file (key)`,

  `CREATE TABLE IF NOT EXISTS exif (
        photo_id TEXT PRIMARY KEY NOT NULL REFERENCES photo(photo_id) ON DELETE CASCADE,
        exif TEXT,
        latitude REAL,
        longitude REAL,
        altitude REAL
    )`,

  `CREATE TABLE IF NOT EXISTS album_photo (
        id TEXT PRIMARY KEY NOT NULL,
        photo_id TEXT NOT NULL,
        album_id TEXT NOT NULL
    )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_album_photo_album_id_photo_id
        ON album_photo (album_id, photo_id)`,
  `CREATE INDEX IF NOT EXISTS idx_album_photo_photo_album
        ON album_photo (photo_id, album_id)`,
  `DROP INDEX IF EXISTS idx_album_photo_photo_id`,

  `CREATE TABLE IF NOT EXISTS storage (
        storage_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type INTEGER NOT NULL,
        domain TEXT,
        bucket TEXT,
        region TEXT,
        endpoint TEXT,
        access_key TEXT,
        secret_key TEXT,
        user_id TEXT,
        sort INTEGER NOT NULL DEFAULT 0,
        status INTEGER DEFAULT 0
    )`,
  `INSERT OR IGNORE INTO storage (storage_id, name, type, sort, status)
        VALUES ('local', '本地存储', 1, 0, 0)`,

  `CREATE TABLE IF NOT EXISTS setting (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    )`,
  `INSERT OR IGNORE INTO setting (key, value)
        VALUES ('${SETTING_KEY}', '${JSON.stringify(settingDefaults)}')`,

  `CREATE TABLE IF NOT EXISTS storage_tmp (
        tmp_id TEXT PRIMARY KEY NOT NULL,
        key TEXT NOT NULL,
        type INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        storage_id TEXT NOT NULL,
        create_time TEXT NOT NULL
    )`,
  `CREATE INDEX IF NOT EXISTS idx_storage_tmp_create_time
        ON storage_tmp (create_time)`,

  `CREATE TABLE IF NOT EXISTS cache (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expire_time INTEGER
    )`,
]

const migrate = {

  // 在本地 SQLite 中用事务创建表和索引，并写入默认数据。
  async sqlite(db: Database.Database): Promise<void> {
    const runBatch = db.transaction(() => {
      for (const sql of createTableSqlList) {
        db.exec(sql)
      }
    })

    runBatch()
  },

  // 在 D1 中批量创建表和索引，并写入默认数据。
  async d1(db: AnyD1Database): Promise<void> {
    await db.batch(createTableSqlList.map((sql) => db.prepare(sql)))
  },
}

export { migrate }
