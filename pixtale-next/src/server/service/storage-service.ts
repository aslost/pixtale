import { stat } from 'node:fs/promises';
import path from 'node:path';
import { and, count, desc, eq, inArray, lt, sum } from 'drizzle-orm';
import { createId } from '@/server/lib/id';
import { fileTab } from '@/server/entity/file';
import { photoTab } from '@/server/entity/photo';
import { storageTmpTab } from '@/server/entity/storage-tmp';
import { type Storage, type StorageInto, storageTab } from '@/server/entity/storage';
import { type StorageGetUploadUrlBo, type StorageSetTopBo, type StorageToggleStatusBo } from '@/server/entity/bo/storage';
import { type PageVo } from '@/server/entity/vo/common';
import { type StorageSelectVo, type StorageUploadUrlVo, type StorageUsageVo, type StorageVo } from '@/server/entity/vo/storage';
import { isEdgeRuntime } from '@/server/const/runtime';
import { getD1DatabaseSize } from '@/server/lib/system/worker';
import { FileTypeEnum } from '@/server/enums/file-enum';
import { SettingSyncDeleteEnum } from '@/server/enums/setting-enum';
import { StorageStatusEnum, StorageTypeEnum } from '@/server/enums/storage-enum';
import BizError from '@/server/error/biz-error';
import { STORAGE_LIST_CACHE_KEY } from '@/server/const/cache';
import { cache } from '@/server/infra/cache';
import { orm } from '@/server/infra/db';
import { buildContentDisposition } from '@/server/lib/file';
import { buildPreviewKey, buildThumbnailKey } from '@/server/lib/photo-path';
import { fileService } from '@/server/service/file-service';
import { photoService } from '@/server/service/photo-service';
import { settingService } from '@/server/service/setting-service';
import { resolveStorageStrategy } from '@/server/storage/storage-registry';
import { type StorageUploadObject } from '@/server/storage/storage-types';
import '@/server/storage/s3-storage';

// 这个模块处理存储配置的数据查询和写入业务。

// 判断存储类型是否仍受支持，旧配置保留在数据库中。
function isSupportedStorageType(type: number): boolean {
  return Object.values(StorageTypeEnum).some((item) => item === type);
}

// 按运行环境和支持的类型过滤存储配置。KV 只给头像用，不出现在列表里。
function filterVisibleStorage<T extends { type: number }>(list: T[]): T[] {
  return list.filter((item) => {
    if (!isSupportedStorageType(item.type) || item.type === StorageTypeEnum.KV) {
      return false;
    }

    return !(isEdgeRuntime() && item.type === StorageTypeEnum.LOCAL);
  });
}

const storageService = {

  // 按存储汇总关联文件大小，返回用量最高的六个存储用于概览页汇总。
  async getTopStorageUsage(): Promise<StorageUsageVo[]> {
    const totalSize = sum(fileTab.size);
    const usageList = await orm
      .select({
        storageId: photoTab.storageId,
        size: totalSize,
      })
      .from(photoTab)
      .innerJoin(fileTab, eq(photoTab.photoId, fileTab.photoId))
      .groupBy(photoTab.storageId)
      .orderBy(desc(totalSize))
      .limit(6);

    if (!usageList.length) {
      return [];
    }

    const storageIds = usageList.map((item) => item.storageId).filter(
      (storageId): storageId is string => storageId !== null,
    );
    const storageList = storageIds.length
      ? await orm
        .select({
          storageId: storageTab.storageId,
          name: storageTab.name,
        })
        .from(storageTab)
        .where(inArray(storageTab.storageId, storageIds))
      : [];
    const storageNames = new Map(storageList.map((item) => [item.storageId, item.name]));

    return usageList.flatMap((item) => {
      if (!item.storageId) {
        return [];
      }

      const name = storageNames.get(item.storageId);

      return name ? [{ storageId: item.storageId, name, size: Number(item.size ?? 0) }] : [];
    });
  },

  // 读取数据库占用。Node 读本地 SQLite 文件，Edge 读 D1 的 file_size。
  async getDatabaseSize(): Promise<number> {
    if (isEdgeRuntime()) {
      return getD1DatabaseSize();
    }

    const databaseFile = await stat(path.join(process.cwd(), 'data', 'pixtale.sqlite'));
    return databaseFile.size;
  },

  // 查询全部正常存储配置，返回下拉选择需要的字段。
  async select(): Promise<StorageSelectVo[]> {
    const list = await orm
      .select({
        storageId: storageTab.storageId,
        name: storageTab.name,
        type: storageTab.type,
      })
      .from(storageTab)
      .where(eq(storageTab.status, StorageStatusEnum.NORMAL))
      .orderBy(desc(storageTab.sort));

    return filterVisibleStorage(list);
  },

  // 查询全部存储配置，并统计每个存储下的照片数量和已用容量。
  async list(): Promise<PageVo<StorageVo>> {

    const storageList = await orm
      .select()
      .from(storageTab)
      .orderBy(desc(storageTab.sort));

    if (!storageList.length) {
      return { list: [], total: 0 };
    }

    const storageIds = storageList.map((storage) => storage.storageId);

    const photoStatList = await orm
      .select({
        storageId: photoTab.storageId,
        photoTotal: count(),
        usedCapacity: fileService.sumPhotoFileSizes()
      })
      .from(photoTab)
      .where(inArray(photoTab.storageId, storageIds))
      .groupBy(photoTab.storageId);

    const list = filterVisibleStorage(storageList.map((storage) => {
      const photoStat = photoStatList.find((stat) => stat.storageId === storage.storageId);

      return {
        ...storage,
        photoTotal: Number(photoStat?.photoTotal ?? 0),
        usedCapacity: Number(photoStat?.usedCapacity ?? 0)
      };
    }));

    return { list, total: list.length };
  },

  // 添加当前用户的存储配置，并阻止创建重复名称。
  async add(params: StorageInto, userId: string): Promise<void> {
    const name = params.name?.trim();

    if (!name) {
      throw new BizError('storage.nameRequired');
    }

    if (!isSupportedStorageType(params.type) || params.type === StorageTypeEnum.KV) {
      throw new BizError('storage.typeRequired');
    }

    const [existsStorage] = await orm
      .select()
      .from(storageTab)
      .where(eq(storageTab.name, name))
      .limit(1);

    if (existsStorage) {
      throw new BizError('storage.nameExists');
    }

    await orm.insert(storageTab).values({
      ...params,
      storageId: createId(),
      name,
      userId,
      sort: 0
    });

    await this.refreshStorageCache();
  },

  // 把指定存储配置置顶。
  async setTop(params: StorageSetTopBo): Promise<void> {
    if (!params.storageId) {
      throw new BizError('storage.selectRequired');
    }

    await orm.update(storageTab)
      .set({
        sort: Date.now()
      })
      .where(eq(storageTab.storageId, params.storageId));

    await this.refreshStorageCache();
  },

  // 切换指定存储配置的启用状态。
  async toggleStatus(params: StorageToggleStatusBo): Promise<void> {
    if (!params.storageId) {
      throw new BizError('storage.selectRequired');
    }

    const [storage] = await orm
      .select({
        status: storageTab.status
      })
      .from(storageTab)
      .where(eq(storageTab.storageId, params.storageId))
      .limit(1);

    if (!storage) {
      throw new BizError('storage.notFound');
    }

    await orm.update(storageTab)
      .set({
        status: storage.status === StorageStatusEnum.NORMAL
          ? StorageStatusEnum.DISABLE
          : StorageStatusEnum.NORMAL
      })
      .where(eq(storageTab.storageId, params.storageId));

    await this.refreshStorageCache();
  },

  // 修改指定存储配置。
  async set(params: Storage): Promise<void> {
    const name = params.name?.trim();

    if (!params.storageId) {
      throw new BizError('storage.selectRequired');
    }

    if (!name) {
      throw new BizError('storage.nameRequired');
    }

    if (!isSupportedStorageType(params.type) || params.type === StorageTypeEnum.KV) {
      throw new BizError('storage.typeRequired');
    }

    await orm.update(storageTab)
      .set({
        name,
        type: params.type,
        domain: params.domain?.trim() || null,
        bucket: params.bucket?.trim() || null,
        region: params.region?.trim() || null,
        endpoint: params.endpoint?.trim() || null,
        accessKey: params.accessKey?.trim() || null,
        secretKey: params.secretKey?.trim() || null,
        status: params.status ?? StorageStatusEnum.NORMAL
      })
      .where(eq(storageTab.storageId, params.storageId));

    await this.refreshStorageCache();
  },

  // 删除指定存储配置及其关联照片，远端文件是否删除由系统设置决定。
  async delete(storageId: string): Promise<void> {
    if (!storageId) {
      throw new BizError('storage.selectRequired');
    }

    const [fileStorage] = await orm
      .select()
      .from(storageTab)
      .where(eq(storageTab.storageId, storageId))
      .limit(1);

    if (!fileStorage) {
      throw new BizError('storage.notFound');
    }

    if (!isSupportedStorageType(fileStorage.type) || fileStorage.type === StorageTypeEnum.KV || fileStorage.type === StorageTypeEnum.LOCAL) {
      throw new BizError('storage.selectRequired');
    }

    await photoService.deleteByUserOrStorage(undefined, storageId);

    await orm.delete(storageTab)
      .where(eq(storageTab.storageId, storageId));

    await this.refreshStorageCache();
  },

  // 为 S3 生成原图、高清图和缩略图的临时上传地址。
  async getUploadUrl(params: StorageGetUploadUrlBo, userId: string): Promise<StorageUploadUrlVo> {
    const storageId = params.storageId?.trim();
    const name = params.name?.trim();

    if (!storageId) {
      throw new BizError('storage.configRequired');
    }

    if (!name) {
      throw new BizError('photo.fileNameRequired');
    }

    const storageList = await this.getStorageList();
    const fileStorage = storageList.find((item) => item.storageId === storageId);

    if (!fileStorage) {
      throw new BizError('storage.notFound');
    }

    if (fileStorage.status === StorageStatusEnum.DISABLE) {
      throw new BizError('storage.disabled');
    }

    if (fileStorage.type !== StorageTypeEnum.S3) {
      throw new BizError('storage.uploadUnsupported');
    }

    const photoId = createId();
    const key = await photoService.resolvePhotoKey(userId, name);
    const preview = buildPreviewKey(userId, photoId);
    const thumbnail = buildThumbnailKey(userId, photoId);
    const type = params.type?.trim() || 'application/octet-stream';
    const cacheMetadata = [['Cache-Control', 'private, max-age=86400']];
    const files: StorageUploadObject[] = [
      {
        key,
        type,
        metadata: [
          ...cacheMetadata,
          ['Content-Disposition', buildContentDisposition(name)],
        ],
      },
      {
        key: preview,
        type: 'image/jpeg',
        metadata: [
          ...cacheMetadata,
          ['Content-Disposition', buildContentDisposition(name, '_preview.jpg')],
        ],
      },
      {
        key: thumbnail,
        type: 'image/webp',
        metadata: [
          ...cacheMetadata,
          ['Content-Disposition', buildContentDisposition(name, '_thumb.webp')],
        ],
      },
    ];

    const strategy = resolveStorageStrategy(fileStorage.type)?.();
    const urls = strategy ? await strategy.getUploadUrl(files, fileStorage) : [];
    const [originalUrl, previewUrl, thumbnailUrl] = urls;

    if (!originalUrl?.url || !previewUrl?.url || !thumbnailUrl?.url) {
      throw new BizError('storage.uploadUnsupported');
    }

    const now = new Date().toISOString();
    await orm.insert(storageTmpTab).values([
      { tmpId: createId(), key, type: FileTypeEnum.ORIGINAL, userId, storageId, createTime: now },
      { tmpId: createId(), key: preview, type: FileTypeEnum.PREVIEW, userId, storageId, createTime: now },
      { tmpId: createId(), key: thumbnail, type: FileTypeEnum.THUMBNAIL, userId, storageId, createTime: now },
    ]);

    return {
      photoId,
      original: originalUrl,
      preview: previewUrl,
      thumbnail: thumbnailUrl,
    };
  },

  // 直传入库后删除对应的临时记录，不删除已经保存的远端文件。
  async deleteTmp(keys: string[], userId: string): Promise<void> {
    if (!keys.length || !userId) {
      return;
    }

    await orm.delete(storageTmpTab)
      .where(and(
        eq(storageTmpTab.userId, userId),
        inArray(storageTmpTab.key, keys),
      ));
  },

  // 清理超过一小时的直传临时记录。是否删除远端文件由同步删除设置决定。
  async clearExpiredTmp(): Promise<void> {
    const setting = await settingService.get();
    const syncDelete = setting.syncDelete === SettingSyncDeleteEnum.ENABLE;
    const expireTime = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { storage } = await import('@/server/storage/storage');

    while (true) {
      // 每次只取 95 条，避免一次清理太多导致存储删除请求过大。
      const rows = await orm
        .select()
        .from(storageTmpTab)
        .where(lt(storageTmpTab.createTime, expireTime))
        .limit(95);

      if (!rows.length) {
        return;
      }

      if (syncDelete) {
        const keys = rows.map((row) => row.key);
        const saved = await orm
          .select({ key: fileTab.key })
          .from(fileTab)
          .where(inArray(fileTab.key, keys));
        const savedKeys = new Set(saved.map((item) => item.key));
        const storageIds = [...new Set(rows.map((row) => row.storageId))];

        for (const storageId of storageIds) {
          const deleteKeys = rows
            .filter((row) => row.storageId === storageId && !savedKeys.has(row.key))
            .map((row) => row.key);

          if (!deleteKeys.length) {
            continue;
          }

          try {
            await storage.delete(deleteKeys, storageId);
          } catch (error) {
            // 存储配置已删除时远端文件清不掉，记录仍要删掉，避免同一批反复卡住。
            if (!(error instanceof BizError) || error.message !== 'storage.notFound') {
              throw error;
            }
          }
        }
      }

      await orm.delete(storageTmpTab)
        .where(inArray(storageTmpTab.tmpId, rows.map((row) => row.tmpId)));
    }
  },

  // 查询全部存储配置，优先读缓存。
  async getStorageList(): Promise<Storage[]> {
    let storageList = await cache.get<Storage[]>(STORAGE_LIST_CACHE_KEY);

    if (!storageList) {
      storageList = await orm
        .select()
        .from(storageTab)
        .orderBy(desc(storageTab.sort));

      await cache.set(STORAGE_LIST_CACHE_KEY, storageList);
    }

    return filterVisibleStorage(storageList);
  },

  // 刷新存储配置缓存。
  async refreshStorageCache(): Promise<void> {
    const storageList = await orm
      .select()
      .from(storageTab)
      .orderBy(desc(storageTab.sort));

    await cache.set(STORAGE_LIST_CACHE_KEY, storageList);
  }
}

export { storageService };
