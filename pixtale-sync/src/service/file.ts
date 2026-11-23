import { invoke } from "@tauri-apps/api/core";
import { StorageTypeEnum } from "../enum/storage";
import { storageService } from "./storage";

// 文件扫描业务：读取任务目录当前层的图片和视频，或列出第一层子目录。

const telegramMaxFileSize = 19_900_000;

export type DirectoryFile = {
  name: string;
  path: string;
  type: string;
  size: number;
  modifiedAt: number;
};

export type ScannedDirectory = {
  name: string;
  path: string;
  files: DirectoryFile[];
};

export type Subdirectory = {
  name: string;
  path: string;
};

const fileService = {
  /** 读取目录下的第一层子目录。 */
  async listSubdirectories(path: string): Promise<Subdirectory[]> {
    return invoke<Subdirectory[]>("read_subdirectories", { path });
  },

  /** 扫描任务目录当前层的图片和视频。 */
  async scan(
    path: string,
    name: string,
    storageId: string,
  ): Promise<ScannedDirectory[]> {
    const storages = await storageService.list();
    const storage = storages.find((item) => item.storageId === storageId);
    const maxFileSize =
      storage?.type === StorageTypeEnum.TELEGRAM
        ? telegramMaxFileSize
        : undefined;

    return [{ name, path, files: await readFiles(path, maxFileSize) }];
  },
};

export { fileService };

/** 读取当前层图片元数据并按目标存储过滤超限文件。 */
async function readFiles(
  path: string,
  maxFileSize?: number,
): Promise<DirectoryFile[]> {
  const files = await invoke<DirectoryFile[]>("read_directory_files", { path });
  return maxFileSize === undefined
    ? files
    : files.filter((file) => file.size < maxFileSize);
}
