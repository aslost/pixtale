import { post } from "./request";
import type { StorageType } from "../enum/storage";

// 存储请求：查询服务端可用于同步的存储配置。

export type StorageOption = {
  storageId: string;
  name: string;
  type: StorageType;
};

export type StorageUploadUrlFile = {
  key: string;
  url: string;
  headers: Record<string, string>;
};

export type StorageUploadUrl = {
  photoId: string;
  original: StorageUploadUrlFile;
  preview: StorageUploadUrlFile;
  thumbnail: StorageUploadUrlFile;
};

/** 查询全部正常状态的存储选项。 */
export function select(): Promise<StorageOption[]> {
  return post<StorageOption[]>("/api/storage/select", undefined, {
    showError: false,
  });
}

/** 为 S3 原图、预览图和缩略图申请临时上传地址。 */
export function getUploadUrl(
  storageId: string,
  name: string,
  type: string,
  signal?: AbortSignal,
): Promise<StorageUploadUrl> {
  return post<StorageUploadUrl>(
    "/api/storage/getUploadUrl",
    { storageId, name, type },
    { showError: false, signal },
  );
}
