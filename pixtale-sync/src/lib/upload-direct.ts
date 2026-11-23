import { getMediaType } from "./media";
import { addDirect } from "../request/photo";
import { getUploadUrl, type StorageUploadUrlFile } from "../request/storage";
import type { UploadDerived } from "./upload-derived";

// Edge 上的 S3 直传：先取三个临时地址，再上传原图、预览图和缩略图，最后保存记录。

export type PreparedPhoto = UploadDerived & {
  sha1: string;
  photo: File;
};

type DirectUpload = {
  prepared: PreparedPhoto;
  storageId: string;
  albumId: string;
  signal: AbortSignal;
};

/** 把已生成的派生图直接传到 S3，并保存照片记录。 */
export async function uploadPhotoDirect(input: DirectUpload): Promise<void> {
  const { prepared, signal } = input;
  const requests: XMLHttpRequest[] = [];
  const urls = await getUploadUrl(
    input.storageId,
    prepared.photo.name,
    getMediaType(prepared.photo),
    signal,
  );
  const parts = [
    { target: urls.original, body: prepared.photo },
    { target: urls.preview, body: prepared.preview },
    { target: urls.thumbnail, body: prepared.thumbnail },
  ];

  try {
    await Promise.all(
      parts.map((part) => putObject(part.target, part.body, signal, requests)),
    );
  } catch (error) {
    requests.forEach((request) => request.abort());
    throw error;
  }

  await addDirect(
    {
      lock: `${Date.now()}-${Math.random()}`,
      storageId: input.storageId,
      albumId: input.albumId,
      lastModified: prepared.photo.lastModified,
      exif: prepared.exif,
      hash1: prepared.hash1,
      sha1: prepared.sha1,
      width: prepared.width,
      height: prepared.height,
      name: prepared.photo.name,
      type: getMediaType(prepared.photo),
      size: prepared.photo.size,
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
  requests: XMLHttpRequest[],
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("The operation was aborted", "AbortError"));
      return;
    }

    const request = new XMLHttpRequest();
    requests.push(request);
    const onAbort = () => request.abort();
    signal.addEventListener("abort", onAbort);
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
    request.send(body);
  });
}
