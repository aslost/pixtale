import { invoke } from "@tauri-apps/api/core";
import type { TaskMediaType } from "./task";

// 文件扫描业务：读取任务目录当前层的图片和视频，或列出第一层子目录。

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

  /** 按任务媒体类型和最大文件大小扫描目录当前层。 */
  async scan(
    path: string,
    name: string,
    mediaType: TaskMediaType,
    minSizeMb: number,
    maxSizeMb: number,
  ): Promise<ScannedDirectory[]> {
    const files = await invoke<DirectoryFile[]>("read_directory_files", {
      path,
      mediaType,
      minSizeMb,
      maxSizeMb,
    });
    return [{ name, path, files }];
  },
};

export { fileService };
