import { inArray } from 'drizzle-orm';
import { type Exif, exifTab } from '@/server/entity/exif';
import { orm } from '@/server/infra/db';

// 这个模块处理照片 Exif 的查询。

const exifService = {

  // 按多个照片 id 批量查询 exif 记录。
  async listByPhotoIds(photoIds: string[]): Promise<Map<string, Exif>> {
    if (!photoIds.length) {
      return new Map();
    }

    const rows = await orm
      .select()
      .from(exifTab)
      .where(inArray(exifTab.photoId, photoIds));

    return new Map(rows.map((row) => [row.photoId, row]));
  }
};

export { exifService };
