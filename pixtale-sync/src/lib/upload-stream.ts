import { invoke, Resource } from "@tauri-apps/api/core";
import { settingsService } from "../service/settings";
import { getMediaType } from "./media";
import type { DirectoryFile } from "../service/file";

// 通过 Rust 上传原件和派生图，使用 Tauri 资源取消请求。

type PutTarget = { url: string; headers: Record<string, string> };
type UploadTarget =
  | ({ kind: "put" } & PutTarget)
  | {
      kind: "multipart";
      url: string;
      token: string;
      fields: Record<string, string>;
      preview?: string;
      thumbnail?: string;
    };

type UploadResponse = { status: number; body: string };

/** 上传原件并在请求完成、失败或取消时释放上传资源。 */
export async function streamUpload(
  file: DirectoryFile,
  path: string,
  target: UploadTarget,
  signal: AbortSignal,
): Promise<UploadResponse> {
  return invokeUpload("stream_upload", {
    path,
    name: file.name,
    mime: getMediaType(file),
    size: file.size,
    target,
  }, signal);
}

/** 通过 Rust 将内存中的派生图直传到对象存储。 */
export async function uploadImage(
  target: PutTarget,
  image: Blob,
  signal: AbortSignal,
): Promise<UploadResponse> {
  signal.throwIfAborted();
  const content = await encodeUploadImage(image);
  return invokeUpload("put_upload_image", { url: target.url, headers: target.headers, content }, signal);
}

/** 为原生上传统一配置超时并管理取消资源。 */
async function invokeUpload(
  command: "stream_upload" | "put_upload_image",
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<UploadResponse> {
  signal.throwIfAborted();
  const { uploadTimeout } = await settingsService.get();
  signal.throwIfAborted();
  const resource = new Resource(await invoke<number>("open_upload"));
  let closing: Promise<void> | undefined;

  /** 确保取消和结束时只关闭一次资源。 */
  function close() {
    return closing ??= resource.close().catch(() => {});
  }

  signal.addEventListener("abort", close);
  try {
    signal.throwIfAborted();
    const response = await invoke<UploadResponse>(command, {
      ...args,
      rid: resource.rid,
      timeoutSecs: uploadTimeout,
    });
    signal.throwIfAborted();
    return response;
  } finally {
    signal.removeEventListener("abort", close);
    await close();
  }
}

/** 只把小尺寸派生图编码为可通过 IPC 传输的文本。 */
export async function encodeUploadImage(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}
