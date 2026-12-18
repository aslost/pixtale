import { and, count, desc, eq, inArray, max, notExists, sql } from 'drizzle-orm';
import { createId } from '@/server/lib/id';
import { type Album, albumTab } from '@/server/entity/album';
import { albumPhotoTab } from '@/server/entity/album-photo';
import { photoTab } from '@/server/entity/photo';
import { orm } from '@/server/infra/db';
import BizError from '@/server/error/biz-error';
import { type AlbumAddBo, type AlbumAddMissingPhotoBo, type AlbumAddPhotoBo, type AlbumDeleteBo, type AlbumRecycleBo, type AlbumRemovePhotoBo, type AlbumSetNameBo, type AlbumSetPublicBo } from '@/server/entity/bo/album';
import { isEdgeRuntime } from '@/server/const/runtime';
import { PhotoStatusEnum } from '@/server/enums/photo-enum';
import { type AlbumSort, AlbumPublicEnum } from '@/server/enums/album-enum';
import { type AlbumVo } from '@/server/entity/vo/album';
import { storageService } from '@/server/service/storage-service';
import { formatHttpUrl, toMediaUrl } from '@/lib/url';
import { fileService } from '@/server/service/file-service';
import { type File, fileTab } from '@/server/entity/file';
import { FileTypeEnum } from '@/server/enums/file-enum';

// 这个模块处理相册查询和写入。

const albumService = {
  albumNames: new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }),

  // 按名称查询当前用户的相册。
  async getByName(name: string, userId: string): Promise<Album | null> {
    const albumName = name.trim();

    if (!albumName) {
      return null;
    }

    const [album] = await orm
      .select()
      .from(albumTab)
      .where(and(
        eq(albumTab.name, albumName),
        eq(albumTab.userId, userId)
      ))
      .limit(1);

    return album ?? null;
  },

  // 查询当前用户的全部相册列表。
  async list(sort: AlbumSort, userId: string): Promise<AlbumVo[]> {

    const albumList = await orm
      .select()
      .from(albumTab)
      .where(eq(albumTab.userId, userId));

    return this.buildAlbumVoList(albumList, sort, userId);
  },

  // 分组统计照片，并为每个相册选取最新的正常照片作为封面。
  async buildAlbumVoList(albumList: Album[], sort: AlbumSort, userId?: string): Promise<AlbumVo[]> {
    const photoFilter = and(
      eq(photoTab.status, PhotoStatusEnum.NORMAL),
      userId ? eq(photoTab.userId, userId) : undefined,
    );
    const membership = eq(albumPhotoTab.photoId, photoTab.photoId);
    // 未归类照片归入空 ID 分组。公开列表只统计公开相册的关联记录。
    const publicAlbums = orm.select({ albumId: albumTab.albumId })
      .from(albumTab)
      .where(eq(albumTab.public, AlbumPublicEnum.ENABLE));
    const stats = orm
      .select({
        albumId: albumPhotoTab.albumId,
        photoTotal: count().as('photo_total'),
        latestTime: max(photoTab.takenTime).as('latest_time'),
      })
      .from(photoTab)
      .leftJoin(albumPhotoTab, membership)
      .where(and(photoFilter, userId ? undefined : inArray(albumPhotoTab.albumId, publicAlbums)))
      .groupBy(albumPhotoTab.albumId)
      .as('stats');

    // IS 允许匹配默认相册和拍摄时间全为空的分组。同一时间取 ID 最大的照片。
    const coverId = orm
      .select({ photoId: photoTab.photoId })
      .from(photoTab)
      .leftJoin(albumPhotoTab, membership)
      .where(and(
        photoFilter,
        sql`${photoTab.takenTime} is ${stats.latestTime}`,
        userId ? sql`${albumPhotoTab.albumId} is ${stats.albumId}` : eq(albumPhotoTab.albumId, stats.albumId),
      ))
      .orderBy(desc(photoTab.photoId))
      .limit(1);

    // 只为每组封面读取缩略图，避免大相册列表生成过长的 IN 参数列表。
    const thumbnail = orm
      .select({ key: fileTab.key })
      .from(fileTab)
      .where(and(eq(fileTab.photoId, photoTab.photoId), eq(fileTab.type, FileTypeEnum.THUMBNAIL)))
      .limit(1);
    const photoStatList = await orm
      .select({
        albumId: stats.albumId,
        photoTotal: stats.photoTotal,
        takenTime: photoTab.takenTime,
        thumbHash: photoTab.thumbHash,
        storageId: photoTab.storageId,
        thumbnail: sql<string | null>`${thumbnail}`,
      })
      .from(stats)
      .innerJoin(photoTab, eq(photoTab.photoId, coverId));

    const storageList = await storageService.getStorageList();
    const photoStatMap = new Map(photoStatList.map((stat) => [stat.albumId ?? 'default', stat]));
    this.sortAlbums(albumList, sort, photoStatMap);

    // 默认相册仅在存在未归类照片时追加到排序后的末尾。
    const albums: (Album & { nameKey?: 'albums.default' })[] = [...albumList];
    if (userId && photoStatMap.has('default')) {
      albums.push({
        albumId: 'default',
        name: 'albums.default',
        nameKey: 'albums.default',
        description: '',
        sort: 0,
        public: AlbumPublicEnum.DISABLE,
        createTime: '',
        updateTime: '',
        userId,
      });
    }

    return albums.map((album) => {
      const stat = photoStatMap.get(album.albumId);
      const fileStorage = storageList.find((item) => item.storageId === stat?.storageId);
      const domain = formatHttpUrl(fileStorage?.domain);
      return {
        ...album,
        thumbnail: stat?.thumbnail ? toMediaUrl(stat.thumbnail, domain) : null,
        thumbHash: stat?.thumbHash ?? null,
        photoTotal: Number(stat?.photoTotal ?? 0),
      };
    });
  },

  // 复用相册列表查询，排除默认相册后供选择列表使用。
  async select(sort: AlbumSort, userId: string): Promise<AlbumVo[]> {
    const list = await this.list(sort, userId);
    return list.filter((album) => album.albumId !== 'default');
  },

  // 查询所有公开相册列表，不要求登录用户身份。
  async publicList(sort: AlbumSort): Promise<AlbumVo[]> {
    const albumList = await orm
      .select()
      .from(albumTab)
      .where(eq(albumTab.public, AlbumPublicEnum.ENABLE));

    if (!albumList.length) {
      return [];
    }

    return this.buildAlbumVoList(albumList, sort);
  },

  // 查询指定的公开相册。
  async publicGetById(albumId: string): Promise<Album | null> {
    const [album] = await orm
      .select()
      .from(albumTab)
      .where(and(
        eq(albumTab.albumId, albumId),
        eq(albumTab.public, AlbumPublicEnum.ENABLE),
      ))
      .limit(1);

    return album ?? null;
  },

  // 添加当前用户的相册，并阻止同一用户创建重复名称的相册。
  async add(params: AlbumAddBo, userId: string): Promise<Album> {

    const name = params.name?.trim();

    if (!name) {
      throw new BizError('album.nameRequired');
    }

    const [existsAlbum] = await orm
      .select()
      .from(albumTab)
      .where(and(
        eq(albumTab.userId, userId),
        eq(albumTab.name, name)
      ))
      .limit(1);

    if (existsAlbum) {
      throw new BizError('album.nameExists');
    }

    const now = new Date().toISOString();

    const [album] = await orm.insert(albumTab).values({
      albumId: createId(),
      name,
      userId,
      sort: 0,
      public: AlbumPublicEnum.DISABLE,
      createTime: now,
      updateTime: now,
    }).returning();

    return album;
  },

  // 给当前用户指定相册新增照片关联，并跳过已经存在的关联。
  async addPhoto(params: AlbumAddPhotoBo, userId: string): Promise<void> {

    if (!params.photoIds?.length) {
      throw new BizError('photo.selectRequired');
    }

    if (!params.albumIds?.length) {
      throw new BizError('album.selectRequired');
    }

    const albumIds = Array.from(new Set(params.albumIds));
    const albums = await orm
      .select({
        albumId: albumTab.albumId
      })
      .from(albumTab)
      .where(and(
        eq(albumTab.userId, userId),
        inArray(albumTab.albumId, albumIds)
      ));

    // 批量操作必须先确认所有目标相册都属于当前用户。
    if (albums.length !== albumIds.length) {
      throw new BizError('auth.forbidden', 403);
    }

    const photos = await orm
      .select({
        photoId: photoTab.photoId
      })
      .from(photoTab)
      .where(and(
        eq(photoTab.userId, userId),
        inArray(photoTab.photoId, params.photoIds)
      ));
    const photoIds = Array.from(new Set(photos.map((photo) => photo.photoId)));

    if (!photoIds.length) {
      return;
    }

    const existsRows = await orm
      .select({
        albumId: albumPhotoTab.albumId,
        photoId: albumPhotoTab.photoId
      })
      .from(albumPhotoTab)
      .where(and(
        inArray(albumPhotoTab.albumId, albumIds),
        inArray(albumPhotoTab.photoId, photoIds)
      ));
    const existsKeys = new Set(existsRows.map((row) => `${row.albumId}:${row.photoId}`));
    const rows = albumIds.flatMap((albumId) => (
      photoIds
        .filter((photoId) => !existsKeys.has(`${albumId}:${photoId}`))
        .map((photoId) => ({
          id: createId(),
          photoId,
          albumId
        }))
    ));

    if (!rows.length) return;

    const batchSize = 30;
    if (isEdgeRuntime() && rows.length > batchSize) {
      // 每条关联占 3 个参数，D1 每次最多写入 30 条关联。
      for (let start = 0; start < rows.length; start += batchSize) {
        await orm.insert(albumPhotoTab).values(rows.slice(start, start + batchSize));
      }
    } else {
      await orm.insert(albumPhotoTab).values(rows);
    }
  },

  // 按每批 500 个照片 id 核对相册关联，未关联的才写入。
  async addMissingPhoto(params: AlbumAddMissingPhotoBo, userId: string): Promise<void> {

    const albumId = params.albumId?.trim();
    const photoIds = Array.from(new Set((params.photoIds ?? []).filter(Boolean)));
    const batchSize = 500;

    if (!albumId) {
      throw new BizError('album.selectRequired');
    }

    if (!photoIds.length) {
      return;
    }

    const [album] = await orm
      .select({
        albumId: albumTab.albumId
      })
      .from(albumTab)
      .where(and(
        eq(albumTab.albumId, albumId),
        eq(albumTab.userId, userId)
      ))
      .limit(1);

    if (!album) {
      throw new BizError('auth.forbidden', 403);
    }

    for (let index = 0; index < photoIds.length; index += batchSize) {

      const batchPhotoIds = photoIds.slice(index, index + batchSize);
      const linkedRows = await orm
        .select({
          photoId: albumPhotoTab.photoId
        })
        .from(albumPhotoTab)
        .where(and(
          eq(albumPhotoTab.albumId, albumId),
          inArray(albumPhotoTab.photoId, batchPhotoIds)
        ));

      const linkedIds = new Set(linkedRows.map((row) => row.photoId));
      const missingPhotoIds = batchPhotoIds.filter((photoId) => !linkedIds.has(photoId));

      if (missingPhotoIds.length) {
        await this.addPhoto({
          albumIds: [albumId],
          photoIds: missingPhotoIds,
        }, userId);
      }
    }
  },

  // 把当前用户指定相册中的照片关联移除。
  async removePhoto(params: AlbumRemovePhotoBo, userId: string): Promise<void> {

    if (!params.albumId) {
      throw new BizError('album.selectRequired');
    }

    if (!params.photoIds?.length) {
      throw new BizError('photo.selectRequired');
    }

    const [album] = await orm
      .select({
        albumId: albumTab.albumId
      })
      .from(albumTab)
      .where(and(
        eq(albumTab.albumId, params.albumId),
        eq(albumTab.userId, userId)
      ))
      .limit(1);

    if (!album) {
      return;
    }

    await orm.delete(albumPhotoTab)
      .where(and(
        eq(albumPhotoTab.albumId, params.albumId),
        inArray(albumPhotoTab.photoId, params.photoIds)
      ));
  },

  // 修改当前用户指定相册的名称。
  async setName(params: AlbumSetNameBo, userId: string): Promise<void> {
    const name = params.name?.trim();

    if (!name) {
      throw new BizError('album.nameRequired');
    }

    await orm.update(albumTab)
      .set({
        name,
        updateTime: new Date().toISOString()
      })
      .where(and(
        eq(albumTab.albumId, params.albumId),
        eq(albumTab.userId, userId)
      ));
  },

  // 修改当前用户指定相册的公开状态。
  async setPublic(params: AlbumSetPublicBo, userId: string): Promise<void> {
    if (params.public !== AlbumPublicEnum.DISABLE && params.public !== AlbumPublicEnum.ENABLE) {
      throw new BizError('album.publicInvalid');
    }

    await orm.update(albumTab)
      .set({
        public: params.public,
        updateTime: new Date().toISOString(),
      })
      .where(and(
        eq(albumTab.albumId, params.albumId),
        eq(albumTab.userId, userId),
      ));

  },

  // 把当前用户相册中的正常照片移入回收站，默认相册仅匹配未关联任何相册的照片。
  async recycle(params: AlbumRecycleBo, userId: string): Promise<void> {
    if (!params.albumId) {
      throw new BizError('album.selectRequired');
    }

    // 子查询校验相册归属，批量更新避免大量照片触发 SQL 参数数量限制。
    const photoIds = orm
      .select({ photoId: albumPhotoTab.photoId })
      .from(albumPhotoTab)
      .innerJoin(albumTab, eq(albumPhotoTab.albumId, albumTab.albumId))
      .where(and(
        eq(albumTab.albumId, params.albumId),
        eq(albumTab.userId, userId),
      ));

    await orm.update(photoTab)
      .set({
        status: PhotoStatusEnum.DELETE,
        recycleTime: new Date().toISOString(),
      })
      .where(and(
        params.albumId === 'default'
          ? notExists(orm.select({ id: albumPhotoTab.id }).from(albumPhotoTab)
            .where(eq(albumPhotoTab.photoId, photoTab.photoId)))
          : inArray(photoTab.photoId, photoIds),
        eq(photoTab.userId, userId),
        eq(photoTab.status, PhotoStatusEnum.NORMAL),
      ));
  },

  // 删除当前用户指定相册，并清理相册照片关联。
  async delete(params: AlbumDeleteBo, userId: string): Promise<void> {

    const [album] = await orm
      .select({
        albumId: albumTab.albumId
      })
      .from(albumTab)
      .where(and(
        eq(albumTab.albumId, params.albumId),
        eq(albumTab.userId, userId)
      ))
      .limit(1);

    if (!album) {
      return;
    }

    await orm.delete(albumPhotoTab)
      .where(eq(albumPhotoTab.albumId, params.albumId));

    await orm.delete(albumTab)
      .where(and(
        eq(albumTab.albumId, params.albumId),
        eq(albumTab.userId, userId)
      ));

  },

  // 删除指定用户的全部相册，并清理这些相册的照片关联。
  async deleteByUserId(userId: string): Promise<void> {

    const albumList = await orm
      .select({
        albumId: albumTab.albumId
      })
      .from(albumTab)
      .where(eq(albumTab.userId, userId));

    const albumIds = albumList.map((album) => album.albumId);

    for (let index = 0; index < albumIds.length; index += 95) {

      const deleteAlbumIds = albumIds.slice(index, index + 95);
      await orm.delete(albumPhotoTab)
        .where(inArray(albumPhotoTab.albumId, deleteAlbumIds));
    }

    await orm.delete(albumTab)
      .where(eq(albumTab.userId, userId));

  },

  // 查询当前用户回收站虚拟相册，并统计已回收照片数量和最新回收封面。
  async trash(userId: string): Promise<AlbumVo> {
    const fileStorageList = await storageService.getStorageList();
    const photoList = await orm
      .select()
      .from(photoTab)
      .where(and(
        eq(photoTab.userId, userId),
        eq(photoTab.status, PhotoStatusEnum.DELETE)
      ))
      .orderBy(desc(photoTab.recycleTime))
    const coverPhoto = photoList[0];
    const fileStorage = fileStorageList.find((item) => item.storageId === coverPhoto?.storageId);
    const domain = formatHttpUrl(fileStorage?.domain);

    const fileMap = coverPhoto
      ? await fileService.listByPhotoIds([coverPhoto.photoId])
      : new Map<string, File[]>();

    const thumbnail = coverPhoto
      ? (fileMap.get(coverPhoto.photoId) ?? []).find((file) => file.type === FileTypeEnum.THUMBNAIL)?.key ?? null
      : null;

    const now = new Date().toISOString();

    return {
      albumId: 'trash',
      name: 'trash.title',
      description: '',
      sort: 0,
      public: AlbumPublicEnum.DISABLE,
      createTime: now,
      updateTime: now,
      userId,
      thumbnail: thumbnail ? toMediaUrl(thumbnail, domain) : null,
      thumbHash: coverPhoto?.thumbHash ?? null,
      photoTotal: photoList.length
    };
  },

  // 查询后在内存排序，时间相同按名称排列，同名相册按 ID 保持稳定顺序。
  sortAlbums(albums: Album[], sort: AlbumSort, covers: ReadonlyMap<string, { takenTime: string | null }>): void {
    // 每个相册只解析一次时间，空相册和缺少有效拍摄时间的相册排在最后。
    const times = new Map<string, number>();
    if (sort !== 'name') {
      for (const album of albums) {
        const date = sort === 'taken' ? covers.get(album.albumId)?.takenTime : album.createTime;
        const time = Date.parse(date ?? '');
        if (Number.isFinite(time)) times.set(album.albumId, time);
      }
    }

    albums.sort((a, b) => {
      if (sort !== 'name') {
        const first = times.get(a.albumId) ?? -Infinity;
        const second = times.get(b.albumId) ?? -Infinity;
        if (first !== second) return second - first;
      }
      return this.albumNames.compare(a.name, b.name) || a.albumId.localeCompare(b.albumId);
    });
  },
}

export { albumService };
