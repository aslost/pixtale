import { eq, inArray, type SQL, sum } from 'drizzle-orm';
import { type File, fileTab } from '@/server/entity/file';
import { photoTab } from '@/server/entity/photo';
import { orm } from '@/server/infra/db';

// 这个模块处理照片文件记录的查询与删除。

const fileService = {

  // 按外层照片分组汇总文件容量，每张照片只参与一次计数。
  sumPhotoFileSizes(): SQL<string | null> {
    const photoFileSize = orm
      .select({ size: sum(fileTab.size) })
      .from(fileTab)
      .where(eq(fileTab.photoId, photoTab.photoId));

    return sum(photoFileSize);
  },

  // 汇总全部原文件、高清图和缩略图的存储用量。
  async getAllSize(): Promise<number> {
    const [result] = await orm
      .select({ total: sum(fileTab.size) })
      .from(fileTab);

    return Number(result.total ?? 0);
  },

  // 按多个照片 id 查询文件记录，按 photoId 分组。
  async listByPhotoIds(photoIds: string[]): Promise<Map<string, File[]>> {

    const map = new Map<string, File[]>();

    if (!photoIds.length) {
      return map;
    }

    const list = await orm
      .select()
      .from(fileTab)
      .where(inArray(fileTab.photoId, photoIds));

    for (const file of list) {
      const files = map.get(file.photoId);

      if (files) {
        files.push(file);
      } else {
        map.set(file.photoId, [file]);
      }
    }

    return map;
  },

  // 按照片 id 列表删除文件记录。
  async deleteByPhotoIds(photoIds: string[]): Promise<void> {
    if (!photoIds.length) {
      return;
    }

    await orm.delete(fileTab)
      .where(inArray(fileTab.photoId, photoIds));
  }
};

export { fileService };
