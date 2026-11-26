import { getMediaType } from "./media";
import { addDirect } from "../request/photo";
import { getUploadUrl, type StorageUploadUrlFile } from "../request/storage";
import type { UploadDerived } from "./upload-derived";
import { streamUpload } from "./upload-stream";
import type { DirectoryFile } from "../service/file";

// Edge 上的 S3 直传：先取三个临时地址，再上传原图、预览图和缩略图，最后保存记录。

export type PreparedPhoto = UploadDerived & {
  sha1: string;
};

type DirectUpload = {
  prepared: PreparedPhoto;
  file: DirectoryFile;
  path: string;
  storageId: string;
  albumId: string;
  signal: AbortSignal;
};

/** 把已生成的派生图直接传到 S3，并保存照片记录。 */
export async function uploadPhotoDirect(input: DirectUpload): Promise<void> {
  const { prepared, file, path, signal } = input;
  const mime = getMediaType(file);
  const urls = await getUploadUrl(
    input.storageId,
    file.name,
    mime,
    signal,
  );
  const controller = new AbortController();
  const uploadSignal = AbortSignal.any([signal, controller.signal]);
  const uploads = [
    putOriginal(file, path, urls.original, uploadSignal),
    putObject(urls.preview, prepared.preview, uploadSignal),
    putObject(urls.thumbnail, prepared.thumbnail, uploadSignal),
  ];
  try {
    await Promise.all(uploads);
  } catch (error) {
    controller.abort();
    await Promise.allSettled(uploads);
    throw error;
  }

  await addDirect(
    {
      lock: `${Date.now()}-${Math.random()}`,
      storageId: input.storageId,
      albumId: input.albumId,
      lastModified: file.modifiedAt,
      exif: prepared.exif,
      hash1: prepared.hash1,
      sha1: prepared.sha1,
      width: prepared.width,
      height: prepared.height,
      name: file.name,
      type: mime,
      size: file.size,
      photoId: urls.photoId,
      key: urls.original.key,
      preview: urls.preview.key,
      thumbnail: urls.thumbnail.key,
      previewSize: prepared.preview.size,
      thumbnailSize: prepared.thumbnail.size,
    },
    signal,
  );
}

/** 从磁盘流式 PUT 原件，保留对象存储的错误提示。 */
async function putOriginal(
  file: DirectoryFile,
  path: string,
  target: StorageUploadUrlFile,
  signal: AbortSignal,
): Promise<void> {
  const result = await streamUpload(file, path, { kind: "put", ...target }, signal);
  if (result.status < 200 || result.status >= 300) {
    throw new Error(getPutErrorText(result.body));
  }
}

/** 从对象存储的错误响应里取出提示，XML 优先读取 Message。 */
function getPutErrorText(text: string): string {
  const value = text.trim();
  if (!value.startsWith("<") || !value.endsWith(">")) {
    return value || "Upload failed";
  }

  const xml = new DOMParser().parseFromString(value, "text/xml");
  return xml.querySelector("Message")?.textContent?.trim() || value;
}

/** 按签名头把一个文件 PUT 到临时地址。 */
function putObject(
  target: StorageUploadUrlFile,
  body: Blob,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("The operation was aborted", "AbortError"));
      return;
    }

    const request = new XMLHttpRequest();
    const onAbort = () => request.abort();
    request.open("PUT", target.url);

    for (const [name, value] of Object.entries(target.headers)) {
      request.setRequestHeader(name, value);
    }

    request.onload = () => {
      signal.removeEventListener("abort", onAbort);
      if (request.status >= 200 && request.status < 300) {
        resolve();
        return;
      }
      reject(new Error(getPutErrorText(request.responseText)));
    };
    request.onerror = () => {
      signal.removeEventListener("abort", onAbort);
      reject(new Error("Upload failed"));
    };
    request.onabort = () => {
      signal.removeEventListener("abort", onAbort);
      reject(new DOMException("The operation was aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort);
    try {
      request.send(body);
    } catch (error) {
      signal.removeEventListener("abort", onAbort);
      reject(error);
    }
  });
}
