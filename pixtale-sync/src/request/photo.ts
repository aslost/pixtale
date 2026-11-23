import { post } from "./request";

// 照片请求：上传单张照片到远端照片库。

const uploadTimeout = 3 * 60 * 1000;

export type PhotoAddResult = {
  duplicate: boolean;
  photo: unknown | null;
};

export type PhotoDirectAdd = {
  lock: string;
  storageId: string;
  albumId: string;
  lastModified: number;
  exif: string | null;
  hash1: string;
  sha1: string;
  width: number;
  height: number;
  name: string;
  type: string;
  size: number;
  photoId: string;
  key: string;
  preview: string;
  thumbnail: string;
  previewSize: number;
  thumbnailSize: number;
};

/** 上传一张照片，并允许同步任务取消请求。 */
export function add(
  form: FormData,
  signal?: AbortSignal,
): Promise<PhotoAddResult> {
  return post<PhotoAddResult>("/api/photo/add", form, {
    headers: { "Content-Type": undefined },
    signal,
    timeout: uploadTimeout,
    showError: false,
  });
}

/** 对象已经直传完成后，只保存照片信息。 */
export function addDirect(
  body: PhotoDirectAdd,
  signal?: AbortSignal,
): Promise<PhotoAddResult> {
  return post<PhotoAddResult>("/api/photo/add", body, {
    signal,
    timeout: uploadTimeout,
    showError: false,
  });
}
