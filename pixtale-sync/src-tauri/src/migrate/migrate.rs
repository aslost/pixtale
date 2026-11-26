use anyhow::anyhow;
use sqlx::SqlitePool;
use tauri::{App, Manager};

// 数据库初始化：使用应用代码版本管理 SQLite schema，不依赖 SQLX migration 表。

/// 当前数据库结构版本，数据库升级时递增这个值。
pub const DATABASE_VERSION: i64 = 21;

const DATABASE_SCHEMA: &str = include_str!("schema.sql");

/// 初始化数据库并在结构版本变化时执行当前 schema SQL。
pub fn initialize(app: &mut App) -> tauri::Result<()> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|error| tauri::Error::Anyhow(anyhow!(error)))?;
    std::fs::create_dir_all(&directory).map_err(|error| tauri::Error::Anyhow(anyhow!(error)))?;
    let database_url = format!("sqlite://{}", directory.join("pixtale.db").display());

    tauri::async_runtime::block_on(async move {
        let pool = SqlitePool::connect(&database_url).await?;
        let settings_exists = sqlx::query_scalar::<_, i64>(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'",
        )
        .fetch_optional(&pool)
        .await?
        .is_some();

        let current_version = if settings_exists {
            sqlx::query_scalar::<_, i64>("SELECT schema_version FROM settings WHERE id = 1")
                .fetch_optional(&pool)
                .await?
                .unwrap_or(0)
        } else {
            0
        };

        if current_version != DATABASE_VERSION {
            let mut transaction = pool.begin().await?;
            sqlx::raw_sql(DATABASE_SCHEMA)
                .execute(&mut *transaction)
                .await?;
            allow_warning_logs(&mut transaction).await?;
            sqlx::query("UPDATE settings SET schema_version = ? WHERE id = 1")
                .bind(DATABASE_VERSION)
                .execute(&mut *transaction)
                .await?;
            transaction.commit().await?;
        }

        Ok::<(), sqlx::Error>(())
    })
    .map_err(|error| tauri::Error::Anyhow(anyhow!(error)))?;

    Ok(())
}

/// 放宽已有日志表的状态约束，允许写入警告。
async fn allow_warning_logs(
    transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
) -> Result<(), sqlx::Error> {
    let sql = sqlx::query_scalar::<_, String>(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'log'",
    )
    .fetch_optional(&mut **transaction)
    .await?;

    let Some(sql) = sql else {
        return Ok(());
    };
    if sql.contains("1, 2, 3") {
        return Ok(());
    }

    sqlx::raw_sql(
        "CREATE TABLE log_next (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            path TEXT NOT NULL,
            task_name TEXT NOT NULL DEFAULT '',
            event_name TEXT NOT NULL DEFAULT '',
            status INTEGER NOT NULL CHECK (status IN (1, 2, 3)),
            message TEXT,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO log_next (id, path, task_name, event_name, status, message, created_at)
        SELECT id, path, task_name, event_name, status, message, created_at FROM log;
        DROP TABLE log;
        ALTER TABLE log_next RENAME TO log;",
    )
    .execute(&mut **transaction)
    .await?;

    Ok(())
}
