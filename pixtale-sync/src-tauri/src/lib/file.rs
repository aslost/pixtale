use serde::Serialize;
use sha1::{Digest, Sha1};
use std::{fs, io::Read, path::Path, time::UNIX_EPOCH};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

// 同步目录扫描命令，只读取指定目录的当前层文件。

const IMAGE_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "png", "webp", "gif", "avif", "jfif", "heic", "heif", "hif",
];
const VIDEO_EXTENSIONS: &[&str] = &["mp4", "m4v", "mov", "webm"];
const HEIC_EXTENSIONS: &[&str] = &["heic", "heif", "hif"];

#[derive(Serialize)]
pub struct FileMetadata {
    name: String,
    path: String,
    #[serde(rename = "type")]
    file_type: String,
    size: u64,
    #[serde(rename = "modifiedAt")]
    modified_at: u64,
}

#[derive(Serialize)]
pub struct DirectoryMetadata {
    name: String,
    path: String,
}

/// 读取文件开头并判断是否为 image 支持的图片格式。
fn has_valid_image_header(path: &Path) -> Result<bool, String> {
    let mut file = fs::File::open(path)
        .map_err(|error| format!("无法打开文件 {}: {error}", path.display()))?;
    let mut buffer = [0_u8; 64];
    let length = file
        .read(&mut buffer)
        .map_err(|error| format!("无法读取文件头 {}: {error}", path.display()))?;
    let header = &buffer[..length];

    Ok(image::guess_format(header).is_ok())
}

/// 按 ftyp 品牌判断 HEIC/HEIF，避免把其他容器当成 HEIC。
fn is_heic_file(path: &Path) -> Result<bool, String> {
    let mut file = fs::File::open(path)
        .map_err(|error| format!("无法打开文件 {}: {error}", path.display()))?;
    let mut buffer = [0_u8; 12];
    let length = file
        .read(&mut buffer)
        .map_err(|error| format!("无法读取文件头 {}: {error}", path.display()))?;
    if length < 12 || &buffer[4..8] != b"ftyp" {
        return Ok(false);
    }

    Ok(matches!(
        &buffer[8..12],
        b"heic" | b"heix" | b"hevc" | b"hevx" | b"heim" | b"heis" | b"heif" | b"mif1" | b"msf1"
    ))
}

/// 把摘要格式化成小写十六进制。
fn encode_hex(bytes: impl AsRef<[u8]>) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let bytes = bytes.as_ref();
    let mut encoded = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        encoded.push(HEX[(byte >> 4) as usize] as char);
        encoded.push(HEX[(byte & 0xf) as usize] as char);
    }
    encoded
}

/// 读取指定目录下的第一层子目录，并按名称排序。
pub fn list_child_directories(path: &str) -> Result<Vec<(String, String)>, String> {
    let entries = fs::read_dir(path).map_err(|error| format!("无法读取目录 {path}: {error}"))?;
    let mut directories = Vec::new();

    for entry in entries {
        let entry = entry.map_err(|error| format!("无法读取目录项 {path}: {error}"))?;
        let file_type = entry
            .file_type()
            .map_err(|error| format!("无法读取文件类型 {}: {error}", entry.path().display()))?;

        if !file_type.is_dir() {
            continue;
        }

        directories.push((
            entry.file_name().to_string_lossy().into_owned(),
            entry.path().to_string_lossy().into_owned(),
        ));
    }

    directories.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(directories)
}

/// 读取指定目录下的第一层子目录。
#[tauri::command]
pub fn read_subdirectories(path: String) -> Result<Vec<DirectoryMetadata>, String> {
    list_child_directories(&path).map(|directories| {
        directories
            .into_iter()
            .map(|(name, path)| DirectoryMetadata { name, path })
            .collect()
    })
}

/// 按任务媒体类型和最大文件大小读取当前目录的文件元数据。
#[tauri::command]
pub fn read_directory_files(
    path: String,
    media_type: i64,
    min_size_mb: u64,
    max_size_mb: u64,
) -> Result<Vec<FileMetadata>, String> {
    if !matches!(media_type, 0..=2) {
        return Err("媒体类型无效".to_string());
    }
    if min_size_mb > 0 && max_size_mb > 0 && min_size_mb > max_size_mb {
        return Err("最小文件不能大于最大文件".to_string());
    }

    let min_size_bytes = min_size_mb.saturating_mul(1024 * 1024);
    let max_size_bytes = max_size_mb.saturating_mul(1024 * 1024);
    let entries = fs::read_dir(&path).map_err(|error| format!("无法读取目录 {path}: {error}"))?;
    let mut files = Vec::new();

    for entry in entries {
        let entry = entry.map_err(|error| format!("无法读取目录项 {path}: {error}"))?;
        let file_type = entry
            .file_type()
            .map_err(|error| format!("无法读取文件类型 {}: {error}", entry.path().display()))?;

        if !file_type.is_file() {
            continue;
        }

        let metadata = entry
            .metadata()
            .map_err(|error| format!("无法读取文件元数据 {}: {error}", entry.path().display()))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let extension = Path::new(&name)
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_lowercase();

        if !IMAGE_EXTENSIONS.contains(&extension.as_str())
            && !VIDEO_EXTENSIONS.contains(&extension.as_str())
        {
            continue;
        }

        if !is_included_by_task_options(
            media_type,
            min_size_bytes,
            max_size_bytes,
            &extension,
            metadata.len(),
        ) {
            continue;
        }

        let accepted = if VIDEO_EXTENSIONS.contains(&extension.as_str()) {
            true
        } else if HEIC_EXTENSIONS.contains(&extension.as_str()) {
            is_heic_file(&entry.path())?
        } else {
            has_valid_image_header(&entry.path())?
        };
        if !accepted {
            continue;
        }

        files.push(FileMetadata {
            name,
            path: entry.path().to_string_lossy().into_owned(),
            file_type: extension,
            size: metadata.len(),
            modified_at: metadata
                .modified()
                .map_err(|error| {
                    format!("无法读取文件修改时间 {}: {error}", entry.path().display())
                })?
                .duration_since(UNIX_EPOCH)
                .map_err(|error| format!("文件修改时间无效 {}: {error}", entry.path().display()))?
                .as_millis() as u64,
        });
    }

    Ok(files)
}

/// 判断文件扩展名、媒体筛选和最大大小是否匹配任务设置。
fn is_included_by_task_options(
    media_type: i64,
    min_size_bytes: u64,
    max_size_bytes: u64,
    extension: &str,
    size: u64,
) -> bool {
    let is_photo = IMAGE_EXTENSIONS.contains(&extension);
    let is_video = VIDEO_EXTENSIONS.contains(&extension);
    (min_size_bytes == 0 || size >= min_size_bytes)
        && (max_size_bytes == 0 || size <= max_size_bytes)
        && match media_type {
            0 => is_photo || is_video,
            1 => is_photo,
            2 => is_video,
            _ => false,
        }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 验证媒体类型和最大文件大小会一起限制扫描结果。
    #[test]
    fn filters_files_by_media_type_and_size() {
        let max_size_bytes = 5 * 1024 * 1024 * 1024;
        let min_size_bytes = 100;
        let file_size = 1024;

        assert!(is_included_by_task_options(0, min_size_bytes, max_size_bytes, "jpg", file_size));
        assert!(is_included_by_task_options(0, min_size_bytes, max_size_bytes, "mp4", file_size));
        assert!(is_included_by_task_options(1, min_size_bytes, max_size_bytes, "jpg", file_size));
        assert!(!is_included_by_task_options(1, min_size_bytes, max_size_bytes, "mp4", file_size));
        assert!(is_included_by_task_options(2, min_size_bytes, max_size_bytes, "mp4", file_size));
        assert!(!is_included_by_task_options(2, min_size_bytes, max_size_bytes, "jpg", file_size));
        assert!(!is_included_by_task_options(0, min_size_bytes, max_size_bytes, "mp4", max_size_bytes + 1));
        assert!(!is_included_by_task_options(0, min_size_bytes + file_size, 0, "jpg", file_size));
        assert!(is_included_by_task_options(0, 0, 0, "jpg", u64::MAX));
    }
}

/// 校验文件名后拼出目录内的普通文件路径。
pub(super) fn resolve_file_path(path: &str, name: &str) -> Result<std::path::PathBuf, String> {
    if Path::new(name)
        .file_name()
        .and_then(|value| value.to_str())
        != Some(name)
    {
        return Err("文件名无效".to_string());
    }

    let file_path = Path::new(path).join(name);
    let metadata = file_path
        .metadata()
        .map_err(|error| format!("无法读取文件元数据 {}: {error}", file_path.display()))?;
    if !metadata.is_file() {
        return Err(format!("不是普通文件: {}", file_path.display()));
    }

    Ok(file_path)
}

/// 计算原图 SHA-1，供 Edge 上传作为校验和。
#[tauri::command]
pub fn sha1_file(path: String, name: String) -> Result<String, String> {
    let file_path = resolve_file_path(&path, &name)?;
    let mut file = fs::File::open(&file_path)
        .map_err(|error| format!("无法读取文件 {}: {error}", file_path.display()))?;
    let mut sha1 = Sha1::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let length = file
            .read(&mut buffer)
            .map_err(|error| format!("无法读取文件 {}: {error}", file_path.display()))?;
        if length == 0 {
            break;
        }
        sha1.update(&buffer[..length]);
    }
    Ok(encode_hex(sha1.finalize()))
}

/// 读取当前目录中的指定普通文件并返回原始字节。
#[tauri::command]
pub fn read_file(path: String, name: String) -> Result<tauri::ipc::Response, String> {
    let file_path = resolve_file_path(&path, &name)?;
    fs::read(&file_path)
        .map(tauri::ipc::Response::new)
        .map_err(|error| format!("无法读取文件 {}: {error}", file_path.display()))
}

/// 校验目录后使用系统文件管理器打开它。
#[tauri::command]
pub fn open_directory(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let metadata = fs::metadata(&path).map_err(|error| format!("无法读取目录 {path}: {error}"))?;
    if !metadata.is_dir() {
        return Err(format!("不是目录: {path}"));
    }

    app.opener()
        .open_path(&path, None::<&str>)
        .map_err(|error| format!("无法打开目录 {path}: {error}"))
}

/// 使用系统文件管理器打开应用数据库所在目录。
#[tauri::command]
pub fn open_data_directory(app: tauri::AppHandle) -> Result<(), String> {
    let path = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("无法获取数据目录: {error}"))?;
    fs::create_dir_all(&path)
        .map_err(|error| format!("无法创建数据目录 {}: {error}", path.display()))?;
    let directory = path.to_string_lossy().into_owned();

    app.opener()
        .open_path(directory, None::<&str>)
        .map_err(|error| format!("无法打开数据目录 {}: {error}", path.display()))
}
