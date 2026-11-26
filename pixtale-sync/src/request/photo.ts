import { post, readApiResponse } from "./request";
import { streamUpload } from "../lib/upload-stream";
import type { DirectoryFile } from "../service/file";
import { userService } from "../service/user";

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
export async function add(
  file: DirectoryFile,
  path: string,
  form: { fields: Record<string, string>; preview?: string; thumbnail?: string },
  signal: AbortSignal,
): Promise<void> {
  const user = await userService.get();
  if (!user?.endpoint || !user.token) {
    throw new Error("未登录");
  }
  const response = await streamUpload(file, path, {
    kind: "multipart",
    url: `${user.endpoint.trim().replace(/\/+$/, "")}/api/photo/add`,
    token: user.token,
    ...form,
  }, signal);
  // HTTP 错误沿用原请求的错误提示，成功响应交给统一业务处理。
  let data;
  try {
    data = JSON.parse(response.body);
  } catch {
    throw new Error(`上传响应无效 (HTTP ${response.status})`);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(data?.message || `上传失败 (HTTP ${response.status})`);
  }
  readApiResponse<PhotoAddResult>(data, false);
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
