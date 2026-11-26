use super::file::resolve_file_path;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{header, multipart, Body, Client, RequestBuilder};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::Arc, time::Duration};
use tauri::{Manager, Resource, ResourceId, State, WebviewWindow};
use tokio::io::AsyncReadExt;
use tokio_util::{io::ReaderStream, sync::CancellationToken};

// 通过原生 HTTP 客户端上传磁盘原件和内存中的派生图。

struct Upload(CancellationToken);

impl Resource for Upload {
    /// 关闭资源时取消正在进行的上传。
    fn close(self: Arc<Self>) {
        self.0.cancel();
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UploadTarget {
    Put {
        url: String,
        headers: BTreeMap<String, String>,
    },
    Multipart {
        url: String,
        token: String,
        fields: BTreeMap<String, String>,
        preview: Option<String>,
        thumbnail: Option<String>,
    },
}

#[derive(Serialize)]
pub struct UploadResponse {
    status: u16,
    body: String,
}

/// 创建可复用连接的 HTTP 客户端。
pub fn create_client() -> reqwest::Result<Client> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .build()
}

/// 为一次上传登记取消资源。
#[tauri::command]
pub fn open_upload(window: WebviewWindow) -> ResourceId {
    window.resources_table().add(Upload(CancellationToken::new()))
}

/// 打开本地文件并流式上传，关闭资源时结束请求。
#[tauri::command]
pub async fn stream_upload(
    window: WebviewWindow,
    client: State<'_, Client>,
    rid: ResourceId,
    path: String,
    name: String,
    mime: String,
    size: u64,
    target: UploadTarget,
    timeout_secs: u64,
) -> Result<UploadResponse, String> {
    let upload = window.resources_table().get::<Upload>(rid).map_err(|e| e.to_string())?;
    tokio::select! {
        biased;
        _ = upload.0.cancelled() => Err("上传已取消".into()),
        result = send_upload(&client, &path, name, &mime, size, target, Duration::from_secs(timeout_secs)) => result,
    }
}

/// 将派生图直传到对象存储，关闭资源时结束请求。
#[tauri::command]
pub async fn put_upload_image(
    window: WebviewWindow,
    client: State<'_, Client>,
    rid: ResourceId,
    url: String,
    headers: BTreeMap<String, String>,
    content: String,
    timeout_secs: u64,
) -> Result<UploadResponse, String> {
    let upload = window.resources_table().get::<Upload>(rid).map_err(|e| e.to_string())?;
    tokio::select! {
        biased;
        _ = upload.0.cancelled() => Err("上传已取消".into()),
        result = send_upload_image(&client, url, headers, &content, Duration::from_secs(timeout_secs)) => result,
    }
}

/// 从磁盘读取固定大小的数据块，按目标协议发送。
async fn send_upload(
    client: &Client,
    path: &str,
    name: String,
    mime: &str,
    size: u64,
    target: UploadTarget,
    timeout: Duration,
) -> Result<UploadResponse, String> {
    let path = resolve_file_path(path, &name)?;
    let file = tokio::fs::File::open(path).await.map_err(|e| e.to_string())?;
    if file.metadata().await.map_err(|e| e.to_string())?.len() != size {
        return Err("文件大小在扫描后发生变化".into());
    }
    let stream = Body::wrap_stream(ReaderStream::with_capacity(file.take(size), 64 * 1024));
    let request = match target {
        UploadTarget::Put { url, headers } => put_request(client, url, headers, size, stream),
        UploadTarget::Multipart { url, token, fields, preview, thumbnail } => {
            let original = multipart::Part::stream_with_length(stream, size)
                .file_name(name)
                .mime_str(mime)
                .map_err(|e| e.to_string())?;
            let mut form = multipart::Form::new();
            for (name, value) in fields {
                form = form.text(name, value);
            }
            form = form.part("file", original);
            if let Some(preview) = preview {
                form = form.part("preview", image_part(&preview, "preview.jpg", "image/jpeg")?);
            }
            if let Some(thumbnail) = thumbnail {
                form = form.part("thumbnail", image_part(&thumbnail, "thumbnail.webp", "image/webp")?);
            }
            client.post(url)
                .header(header::AUTHORIZATION, token)
                .header(header::ACCEPT, "application/json")
                .multipart(form)
        }
    };
    read_response(request.timeout(timeout)).await
}

/// 解码派生图并按对象存储签名发送 PUT 请求。
async fn send_upload_image(
    client: &Client,
    url: String,
    headers: BTreeMap<String, String>,
    content: &str,
    timeout: Duration,
) -> Result<UploadResponse, String> {
    let bytes = STANDARD.decode(content).map_err(|e| e.to_string())?;
    let request = put_request(client, url, headers, bytes.len() as u64, Body::from(bytes));
    read_response(request.timeout(timeout)).await
}

/// 保留签名请求头，并按实际请求体设置长度。
fn put_request(
    client: &Client,
    url: String,
    headers: BTreeMap<String, String>,
    size: u64,
    body: Body,
) -> RequestBuilder {
    let mut request = client.put(url);
    for (name, value) in headers {
        if !name.eq_ignore_ascii_case("content-length") {
            request = request.header(name, value);
        }
    }
    request.header(header::CONTENT_LENGTH, size).body(body)
}

/// 将 IPC 传入的派生图还原成表单文件。
fn image_part(content: &str, name: &str, mime: &str) -> Result<multipart::Part, String> {
    let bytes = STANDARD.decode(content).map_err(|e| e.to_string())?;
    multipart::Part::bytes(bytes).file_name(name.to_owned()).mime_str(mime).map_err(|e| e.to_string())
}

/// 读取上传结果并从网络错误中移除可能含有签名的 URL。
async fn read_response(request: RequestBuilder) -> Result<UploadResponse, String> {
    let response = request.send().await.map_err(|e| e.without_url().to_string())?;
    let status = response.status().as_u16();
    let body = response.text().await.map_err(|e| e.without_url().to_string())?;
    Ok(UploadResponse { status, body })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{BufRead, BufReader, Read, Write}, net::TcpListener, thread};

    /// 接收一个完整的 HTTP 请求并按 Content-Length 读取请求体。
    fn receiver() -> (String, thread::JoinHandle<(String, Vec<u8>)>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/upload", listener.local_addr().unwrap());
        let task = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut headers = String::new();
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                headers.push_str(&line);
            }
            let size = headers.lines().find_map(|line| {
                line.strip_prefix("content-length: ").map(|value| value.parse::<usize>().unwrap())
            }).unwrap();
            let mut body = vec![0; size];
            reader.read_exact(&mut body).unwrap();
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK").unwrap();
            (headers, body)
        });
        (url, task)
    }

    /// 验证派生图直传保留二进制内容和签名请求头。
    #[tokio::test]
    async fn puts_upload_image_with_signed_headers() {
        let client = Client::builder().no_proxy().build().unwrap();
        let (url, received) = receiver();
        let bytes = [0, 127, 128, 255];
        let headers = BTreeMap::from([
            ("Content-Type".into(), "image/webp".into()),
            ("Content-Length".into(), bytes.len().to_string()),
            ("X-Amz-Meta-Test".into(), "thumbnail".into()),
        ]);
        let result = send_upload_image(&client, url, headers, &STANDARD.encode(bytes), Duration::from_secs(5))
            .await
            .unwrap();
        let (headers, body) = received.join().unwrap();
        assert_eq!(result.status, 200);
        assert_eq!(body, bytes);
        assert!(headers.starts_with("PUT /upload "));
        assert!(headers.contains("content-type: image/webp"));
        assert!(headers.contains("x-amz-meta-test: thumbnail"));
    }

    /// 验证两种请求发送原件的全部字节，并保留表单字段和派生图。
    #[tokio::test]
    async fn streams_original_for_both_upload_targets() {
        let folder = std::env::temp_dir().join(format!("pixtale-stream-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let name = "同步照片.jpg";
        let path = folder.to_str().unwrap();
        let bytes: Vec<u8> = (0..200_001).map(|offset| (offset % 251) as u8).collect();
        std::fs::write(folder.join(name), &bytes).unwrap();
        let client = Client::builder()
            .no_proxy()
            .build()
            .unwrap();
        let timeout = Duration::from_secs(10);

        let (url, received) = receiver();
        let headers = BTreeMap::from([
            ("content-type".into(), "image/jpeg".into()),
            ("x-amz-meta-test".into(), "original".into()),
        ]);
        let result = send_upload(&client, path, name.into(), "image/jpeg", bytes.len() as u64,
            UploadTarget::Put { url, headers }, timeout).await.unwrap();
        let (headers, body) = received.join().unwrap();
        assert_eq!(result.status, 200);
        assert_eq!(body, bytes);
        assert!(headers.starts_with("PUT /upload "));
        assert!(headers.contains("x-amz-meta-test: original"));

        let (url, received) = receiver();
        let result = send_upload(&client, path, name.into(), "image/jpeg", bytes.len() as u64,
            UploadTarget::Multipart {
                url, token: "test-token".into(),
                fields: BTreeMap::from([("albumId".into(), "test-album".into())]),
                preview: Some(STANDARD.encode("preview-content")),
                thumbnail: Some(STANDARD.encode("thumbnail-content")),
            }, timeout).await.unwrap();
        let (headers, body) = received.join().unwrap();
        std::fs::remove_file(folder.join(name)).unwrap();
        std::fs::remove_dir(&folder).unwrap();
        assert_eq!(result.body, "OK");
        assert!(headers.starts_with("POST /upload "));
        assert!(headers.contains("authorization: test-token"));
        assert!(headers.contains("content-type: multipart/form-data; boundary="));
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("name=\"albumId\"\r\n\r\ntest-album"));
        assert!(text.contains("name=\"file\"; filename=\"同步照片.jpg\""));
        assert!(text.contains("name=\"preview\"; filename=\"preview.jpg\""));
        assert!(text.contains("name=\"thumbnail\"; filename=\"thumbnail.webp\""));
        assert!(text.contains("preview-content"));
        assert!(text.contains("thumbnail-content"));
        assert!(body.windows(bytes.len()).any(|window| window == bytes));
    }
}
