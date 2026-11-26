import { type SyncCheckBo, type SyncConfigBo } from '@/server/entity/bo/sync';
import { type SyncCheckVo, type SyncGetConfigVo } from '@/server/entity/vo/sync';
import { isEdgeRuntime } from '@/server/const/runtime';
import BizError from '@/server/error/biz-error';
import { albumService } from '@/server/service/album-service';
import { photoService } from '@/server/service/photo-service';

// 这个模块处理照片同步检查相关业务。

const syncService = {

  // 按名称查询同步配置，并创建当前用户缺少的相册。
  async getConfig(params: SyncConfigBo, userId: string): Promise<SyncGetConfigVo> {
    const albumNames = Array.from(new Set(
      (params.albumName ?? []).map((name) => name.trim()).filter(Boolean)
    ));
    const album = [];

    for (const albumName of albumNames) {
      const item = await albumService.getByName(albumName, userId)
        ?? await albumService.add({ name: albumName }, userId);
      album.push(item);
    }

    return { album };
  },

  // 筛选当前用户照片库中不存在的文件。Node 把已存在且未关联的照片挂到指定相册，Edge 只返回缺失文件。
  async check(params: SyncCheckBo, userId: string): Promise<SyncCheckVo[]> {
    const albumId = params.albumId?.trim();
    const files = params.files ?? [];

    if (!albumId) {
      throw new BizError('album.selectRequired');
    }

    const photos = await photoService.listNameSize(userId);
    const photoMap = new Map<string, string[]>();

    for (const photo of photos) {
      const key = `${photo.name}\0${photo.size}`;
      const photoIds = photoMap.get(key);

      if (photoIds) {
        photoIds.push(photo.photoId);
      } else {
        photoMap.set(key, [photo.photoId]);
      }
    }

    const missing: SyncCheckVo[] = [];
    const existingPhotoIds: string[] = [];
    const edge = isEdgeRuntime();

    for (const file of files) {
      const photoIds = photoMap.get(`${file.name}\0${file.size}`);

      if (photoIds) {
        if (!edge) {
          existingPhotoIds.push(...photoIds);
        }
      } else {
        missing.push(file);
      }
    }

    // Edge 不写相册关联，直接返回缺失文件。
    if (edge) {
      return missing;
    }

    if (existingPhotoIds.length) {
      await albumService.addMissingPhoto({
        albumId,
        photoIds: existingPhotoIds,
      }, userId);
    }

    return missing;
  },
};

export { syncService };
