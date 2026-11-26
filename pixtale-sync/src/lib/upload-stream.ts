import { invoke, Resource } from "@tauri-apps/api/core";
import { getMediaType } from "./media";
import type { DirectoryFile } from "../service/file";

// 从磁盘流式发送原件，使用 Tauri 资源取消请求。

type UploadTarget =
  | { kind: "put"; url: string; headers: Record<string, string> }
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
    const response = await invoke<UploadResponse>("stream_upload", {
      rid: resource.rid,
      path,
      name: file.name,
      mime: getMediaType(file),
      size: file.size,
      target,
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
