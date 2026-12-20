import { join } from 'node:path';
import { and, asc, count, desc, eq, getTableColumns, gte, inArray, isNotNull, like, lt, lte, notExists, or, sql } from 'drizzle-orm';
import { createId } from '@/server/lib/id';
import { type Photo, photoTab } from '@/server/entity/photo';
import { albumPhotoTab } from '@/server/entity/album-photo';
import { albumTab } from '@/server/entity/album';
import { orm } from '@/server/infra/db';
import BizError from '@/server/error/biz-error';
import { storage } from '@/server/storage/storage';
import {
  type PhotoDeleteBo,
  type PhotoExistsBo,
  type PhotoFavoriteBo,
  type PhotoListBo,
  type PhotoRecycleBo,
  type PhotoRestoreBo,
  type PhotoTakenDateListBo,
} from '@/server/entity/bo/photo';
import { isEdgeRuntime } from '@/server/const/runtime';
import { PHOTO_LIST_PAGE_SIZE } from '@/server/const/global';
import { PhotoFavoriteEnum, PhotoStatusEnum } from '@/server/enums/photo-enum';
import { AlbumPublicEnum } from '@/server/enums/album-enum';
import { StorageTypeEnum, StorageTypeOptions } from '@/server/enums/storage-enum';
import { type PageVo } from '@/server/entity/vo/common';
import { type PhotoAddResultVo, type PhotoExistsVo, type PhotoNameSizeVo, type PhotoTakenDateVo, type PhotoTypeUsageVo, type PhotoVo } from '@/server/entity/vo/photo';
import { type Storage } from '@/server/entity/storage';
import { storageService } from '@/server/service/storage-service';
import { buildContentDisposition, formatFileTimestamp, splitFileName } from '@/server/lib/file';
import { albumService } from '@/server/service/album-service';
import { settingService } from '@/server/service/setting-service';
import { SettingSyncDeleteEnum } from '@/server/enums/setting-enum';
import { parseUtcTime } from '@/lib/date';
import { formatHttpUrl, toMediaUrl } from '@/lib/url';
import { fileChecksumFromBuffer } from '@/server/lib/photo-checksum';
import { processPhotoImages } from '@/server/lib/photo-process';
import { parseUploadedExif, readPhotoExif, type UploadedExifMeta } from '@/server/lib/photo-exif';
import { type Exif, exifTab } from '@/server/entity/exif';
import { exifService } from '@/server/service/exif-service';
import { buildPhotoKey, buildPreviewKey, buildThumbnailKey, isValidPhotoFileName } from '@/server/lib/photo-path';
import { type File as PhotoFile, fileTab } from '@/server/entity/file';
import { fileService } from '@/server/service/file-service';
import { FileTypeEnum } from '@/server/enums/file-enum';
import { type PhotoUpload, withOriginalFile } from '@/server/lib/photo-upload';
import { readVideoDuration, readVideoFrame } from '@/server/lib/video-process';

// 这个模块处理照片数据查询相关业务。

// Cloudflare 构建会把数据库模块替换为 D1，此引用仅用于 Edge 分支。
const writeOrm = orm as unknown as typeof import('@/server/infra/d1').orm;

const photoService = {

  // 一次统计所有用户和状态的媒体数量，按 MIME 类型区分视频和照片。
  async getMediaCounts(): Promise<{ photoCount: number; videoCount: number }> {
    const [result] = await orm
      .select({
        total: count(),
        videoCount: count(sql`case when ${like(photoTab.type, 'video/%')} then 1 end`),
      })
      .from(photoTab);

    const videoCount = Number(result.videoCount);
    return { photoCount: Number(result.total) - videoCount, videoCount };
  },

  // 按类型描述统计全部照片数量，返回前六项供分析页合并其他类型。
  async getTopTypeUsage(): Promise<PhotoTypeUsageVo[]> {
    const total = count(photoTab.photoId);
    return orm
      .select({
        typeDesc: photoTab.typeDesc,
        count: total,
      })
      .from(photoTab)
      .groupBy(photoTab.typeDesc)
      .orderBy(desc(total), asc(photoTab.typeDesc))
      .limit(6);
  },

  // 查询当前用户全部照片的 id、文件名和大小，供同步检查使用。
  async listNameSize(userId: string): Promise<PhotoNameSizeVo[]> {
    return orm
      .select({
        photoId: photoTab.photoId,
        name: photoTab.name,
        size: photoTab.size,
      })
      .from(photoTab)
      .where(eq(photoTab.userId, userId));
  },

  // 分页查询当前用户照片，并按传入条件和拍摄时间排序。
  async list(params: PhotoListBo, userId: string): Promise<PageVo<PhotoVo>> {

    const size = params.size && params.size > 0 ? params.size : PHOTO_LIST_PAGE_SIZE;
    const status = params.status ?? PhotoStatusEnum.NORMAL;
    const orderColumn = status === PhotoStatusEnum.DELETE
      ? photoTab.recycleTime
      : photoTab.takenTime;

    const whereList = [
      eq(photoTab.status, status),
      eq(photoTab.userId, userId)
    ];
    const fileStorageList = await storageService.getStorageList();

    const keyword = params.keyword?.trim();

    if (keyword) {
      const pattern = `%${keyword}%`;

      if (params.searchType === "storage") {
        const normalizedKeyword = keyword.toLocaleLowerCase();

        const storageIds = fileStorageList
          .filter((fileStorage) => fileStorage.name.toLocaleLowerCase().includes(normalizedKeyword))
          .map((fileStorage) => fileStorage.storageId);

        whereList.push(inArray(photoTab.storageId, storageIds));
      } else {
        whereList.push(like(photoTab.name, pattern));
      }
    }

    if (params.favorite) {
      whereList.push(eq(photoTab.favorite, params.favorite));
    }

    if (params.videoOnly) {
      whereList.push(like(photoTab.type, 'video/%'));
    }

    if (params.startTakenTime) {
      whereList.push(gte(photoTab.takenTime, params.startTakenTime));
    }

    if (params.endTakenTime) {
      whereList.push(lte(photoTab.takenTime, params.endTakenTime));
    }

    if (params.cursorPhotoId && params.cursorTime) {
      const cursorWhere = or(
        lt(orderColumn, params.cursorTime),
        and(
          eq(orderColumn, params.cursorTime),
          lt(photoTab.photoId, params.cursorPhotoId)
        )
      );

      if (cursorWhere) {
        whereList.push(cursorWhere);
      }
    }

    // 默认相册仅匹配没有任何相册关联的照片。
    if (params.albumId === 'default') {
      whereList.push(notExists(orm.select({ id: albumPhotoTab.id }).from(albumPhotoTab)
        .where(eq(albumPhotoTab.photoId, photoTab.photoId))));
    }

    const list = params.albumId && params.albumId !== 'default'
      ? await orm
        .select(getTableColumns(photoTab))
        .from(photoTab)
        .innerJoin(albumPhotoTab, eq(photoTab.photoId, albumPhotoTab.photoId))
        .where(and(
          ...whereList,
          eq(albumPhotoTab.albumId, params.albumId)
        ))
        .orderBy(desc(orderColumn), desc(photoTab.photoId))
        .limit(size)
      : await orm
        .select()
        .from(photoTab)
        .where(and(...whereList))
        .orderBy(desc(orderColumn), desc(photoTab.photoId))
        .limit(size);

    const photoIds = list.map((photo) => photo.photoId);
    const [exifMap, fileMap] = await Promise.all([
      exifService.listByPhotoIds(photoIds),
      fileService.listByPhotoIds(photoIds),
    ]);

    const result = list.map((photo) => {
      const fileStorage = fileStorageList.find((item) => item.storageId === photo.storageId);
      const domain = formatHttpUrl(fileStorage?.domain);

      return this.toPhotoVo(photo, fileMap.get(photo.photoId) ?? [], fileStorage, domain, exifMap.get(photo.photoId) ?? null);
    });

    return {
      list: result,
      total: result.length
    };
  },

  // 分页查询公开相册中的正常照片，不要求登录用户身份。
  async publicList(params: PhotoListBo): Promise<PageVo<PhotoVo>> {
    const size = params.size && params.size > 0 ? params.size : PHOTO_LIST_PAGE_SIZE;
    const orderColumn = photoTab.takenTime;
    const whereList = [
      eq(photoTab.status, PhotoStatusEnum.NORMAL),
      eq(albumTab.public, AlbumPublicEnum.ENABLE),
    ];

    if (params.albumId) {
      whereList.push(eq(albumPhotoTab.albumId, params.albumId));
    }

    if (params.cursorPhotoId && params.cursorTime) {
      const cursorWhere = or(
        lt(orderColumn, params.cursorTime),
        and(
          eq(orderColumn, params.cursorTime),
          lt(photoTab.photoId, params.cursorPhotoId),
        ),
      );

      if (cursorWhere) {
        whereList.push(cursorWhere);
      }
    }

    const list = await orm
      .selectDistinct(getTableColumns(photoTab))
      .from(photoTab)
      .innerJoin(albumPhotoTab, eq(photoTab.photoId, albumPhotoTab.photoId))
      .innerJoin(albumTab, eq(albumPhotoTab.albumId, albumTab.albumId))
      .where(and(...whereList))
      .orderBy(desc(orderColumn), desc(photoTab.photoId))
      .limit(size);

    const fileStorageList = await storageService.getStorageList();
    const photoIds = list.map((photo) => photo.photoId);
    const [exifMap, fileMap] = await Promise.all([
      exifService.listByPhotoIds(photoIds),
      fileService.listByPhotoIds(photoIds),
    ]);

    const result = list.map((photo) => {
      const fileStorage = fileStorageList.find((item) => item.storageId === photo.storageId);
      const domain = formatHttpUrl(fileStorage?.domain);

      const photoVo = this.toPhotoVo(
        photo,
        fileMap.get(photo.photoId) ?? [],
        fileStorage,
        domain,
        exifMap.get(photo.photoId) ?? null,
      );

      return {
        ...photoVo,
        storageId: null,
        storageName: null,
        storageTypeDesc: null,
      };
    });

    return { list: result, total: result.length };
  },

  // 按天统计当前用户未删除且有拍摄时间的照片。
  async takenDateList(params: PhotoTakenDateListBo, userId: string): Promise<PhotoTakenDateVo[]> {

    const whereList = [
      eq(photoTab.status, PhotoStatusEnum.NORMAL),
      eq(photoTab.userId, userId),
      isNotNull(photoTab.takenTime),
    ];

    if (params.favorite) {
      whereList.push(eq(photoTab.favorite, params.favorite));
    }

    if (params.videoOnly) {
      whereList.push(like(photoTab.type, 'video/%'));
    }

    const tzModifier = params.tzOffset >= 0 ? `+${params.tzOffset} minutes` : `${params.tzOffset} minutes`;
    // 按前端传入时区的自然日分组，与列表展示和筛选边界一致。
    const takenDate = sql<string>`date(${photoTab.takenTime}, ${tzModifier})`;
    const selectColumns = {
      date: takenDate,
      count: count(photoTab.photoId),
    };

    // 日期统计与默认相册照片列表使用相同的未关联条件。
    if (params.albumId === 'default') {
      whereList.push(notExists(orm.select({ id: albumPhotoTab.id }).from(albumPhotoTab)
        .where(eq(albumPhotoTab.photoId, photoTab.photoId))));
    }

    const list = params.albumId && params.albumId !== 'default'
      ? await orm
        .select(selectColumns)
        .from(photoTab)
        .innerJoin(albumPhotoTab, eq(photoTab.photoId, albumPhotoTab.photoId))
        .where(and(
          ...whereList,
          eq(albumPhotoTab.albumId, params.albumId)
        ))
        .groupBy(takenDate)
        .orderBy(asc(takenDate))
      : await orm
        .select(selectColumns)
        .from(photoTab)
        .where(and(...whereList))
        .groupBy(takenDate)
        .orderBy(asc(takenDate));

    return list.map((item) => ({
      date: item.date,
      count: Number(item.count),
    }));
  },

  // 根据原文件名生成存储 key，若 key 已存在则在扩展名前追加时间戳。
  async resolvePhotoKey(userId: string, name: string): Promise<string> {

    const trimmedName = name.trim();

    if (!trimmedName) {
      throw new BizError('photo.fileNameRequired');
    }

    if (!isValidPhotoFileName(trimmedName)) {
      throw new BizError('photo.uploadInvalid');
    }

    let key = buildPhotoKey(userId, trimmedName);
    const [existing] = await orm
      .select({ fileId: fileTab.fileId })
      .from(fileTab)
      .where(eq(fileTab.key, key))
      .limit(1);

    if (existing) {
      const { baseName, extName } = splitFileName(trimmedName);
      key = buildPhotoKey(userId, `${baseName}_${formatFileTimestamp()}${extName}`);
    }

    return key;
  },

  // 根据文件名和 SHA-1 判断当前用户是否已有相同文件，重复且带相册 id 时补一次关联。
  async exists(params: PhotoExistsBo, userId: string): Promise<PhotoExistsVo> {
    const checksum = params.checksum?.trim();
    const name = params.name?.trim();

    if (!checksum || !name) {
      return { duplicate: false, photoId: null };
    }

    const [duplicatePhoto] = await orm
      .select({ photoId: photoTab.photoId })
      .from(photoTab)
      .where(and(
        eq(photoTab.userId, userId),
        eq(photoTab.checksum, checksum),
        eq(photoTab.name, name)
      ))
      .limit(1);

    if (!duplicatePhoto) {
      return { duplicate: false, photoId: null };
    }

    const albumId = params.albumId?.trim();

    // 上传前发现重复文件时，只补相册关联，不返回新照片。
    if (albumId) {
      await albumService.addPhoto({
        albumIds: [albumId],
        photoIds: [duplicatePhoto.photoId],
      }, userId);
    }

    return { duplicate: true, photoId: duplicatePhoto.photoId };
  },

  // 上传照片或视频。有 buff 时用前端派生图，否则仅 Node 出图。
  async add(upload: PhotoUpload, userId: string): Promise<PhotoAddResultVo> {

    const { name, size, storageId, albumId, lastModified } = upload;

    if (!storageId) {
      throw new BizError('storage.configRequired');
    }

    const fileStorageList = await storageService.getStorageList();
    const fileStorage = fileStorageList.find((item) => item.storageId === storageId);

    if (!fileStorage) {
      throw new BizError('storage.notFound');
    }

    const direct = upload.direct;

    // Edge 和直传使用前端传入的 sha1，不再在后端计算。
    const checksum = direct || isEdgeRuntime() ? upload.sha1.trim() : fileChecksumFromBuffer(upload.body);

    if (direct && !checksum) {
      throw new BizError('photo.uploadInvalid');
    }

    const existed = await this.exists({ checksum, name }, userId);

    // 文件已存在时不再入库；带了相册 id 就补一次关联。
    if (existed.duplicate) {
      if (albumId && existed.photoId) {
        await albumService.addPhoto({
          albumIds: [albumId],
          photoIds: [existed.photoId],
        }, userId);
      }

      return { photo: null, duplicate: true };
    }

    const meta = await this.resolveUploadMeta(upload);
    const type = meta.type ?? upload.type;
    const typeDesc = meta.typeDesc ?? (type.split('/').pop() || type);
    const isVideo = type.startsWith('video/');
    // 统一将拍摄时间写成带毫秒的 ISO UTC，便于直接用索引筛选和排序。
    const exifTime = meta.takenTime ? parseUtcTime(meta.takenTime) : null;
    const takenTime = new Date(exifTime ?? (lastModified > 0 ? lastModified : Date.now())).toISOString();
    const duration = isVideo
      ? (meta.duration ?? (direct || isEdgeRuntime() ? null : await withOriginalFile(upload, (path) => readVideoDuration(path))))
      : null;

    let key: string;
    let photoId: string;
    let preview: string;
    let thumbnail: string;
    let width: number;
    let height: number;
    let thumbHash: string;
    let previewSize: number;
    let thumbnailSize: number;

    if (direct) {
      if (fileStorage.type !== StorageTypeEnum.S3) {
        throw new BizError('storage.uploadUnsupported');
      }

      this.assertDirectUpload(userId, direct);
      key = direct.key;
      photoId = direct.photoId;
      preview = direct.preview;
      thumbnail = direct.thumbnail;
      width = upload.width;
      height = upload.height;
      thumbHash = upload.hash1;
      previewSize = direct.previewSize;
      thumbnailSize = direct.thumbnailSize;
    } else {
      const images = await this.resolveDerivedImages(upload, type);
      key = await this.resolvePhotoKey(userId, name);
      photoId = createId();
      preview = buildPreviewKey(userId, photoId);
      thumbnail = buildThumbnailKey(userId, photoId);
      width = images.width;
      height = images.height;
      thumbHash = images.thumbHash;
      previewSize = images.previewBuffer.length;
      thumbnailSize = images.thumbnailBuffer.length;

      const cacheMetadata = [['Cache-Control', 'private, max-age=86400']];
      const uploads = [
        {
          key,
          body: upload.body,
          type,
          metadata: [
            ...cacheMetadata,
            ['Content-Disposition', buildContentDisposition(name)]
          ],
        },
        {
          key: preview,
          body: images.previewBuffer,
          type: 'image/jpeg',
          metadata: [
            ...cacheMetadata,
            ['Content-Disposition', buildContentDisposition(name, '_preview.jpg')]
          ],
        },
        {
          key: thumbnail,
          body: images.thumbnailBuffer,
          type: 'image/webp',
          metadata: [
            ...cacheMetadata,
            ['Content-Disposition', buildContentDisposition(name, '_thumb.webp')]
          ],
        },
      ];
      await storage.put(uploads, storageId);
    }

    const photoRow = {
      photoId,
      name,
      thumbHash,
      checksum,
      type,
      typeDesc,
      size,
      width,
      height,
      duration,
      takenTime,
      createTime: new Date().toISOString(),
      userId,
      status: PhotoStatusEnum.NORMAL,
      favorite: PhotoFavoriteEnum.NO,
      storageId
    };

    const fileRows = [
      { fileId: createId(), photoId, key, type: FileTypeEnum.ORIGINAL, fileType: type, size },
      { fileId: createId(), photoId, key: preview, type: FileTypeEnum.PREVIEW, fileType: 'image/jpeg', size: previewSize },
      { fileId: createId(), photoId, key: thumbnail, type: FileTypeEnum.THUMBNAIL, fileType: 'image/webp', size: thumbnailSize },
    ];

    const { exif, latitude, longitude, altitude } = meta;
    const exifRow = exif || latitude != null || longitude != null || altitude != null
      ? { photoId, exif, latitude, longitude, altitude }
      : null;

    const albumPhotoRow = albumId ? { id: createId(), photoId, albumId } : null;

    // 照片、文件、Exif 和相册关联一起提交，避免新照片短暂出现在默认相册。
    let photo: Photo;
    let files: PhotoFile[];

    if (isEdgeRuntime()) {

      const insertPhoto = writeOrm.insert(photoTab).values(photoRow).returning();
      const insertFiles = writeOrm.insert(fileTab).values(fileRows).returning();
      const [[savedPhoto], savedFiles] = await writeOrm.batch([
        insertPhoto,
        insertFiles,
        ...(exifRow ? [writeOrm.insert(exifTab).values(exifRow)] : []),
        ...(albumPhotoRow ? [writeOrm.insert(albumPhotoTab).values(albumPhotoRow)] : []),
      ]);

      photo = savedPhoto;
      files = savedFiles;

    } else {

      [photo, files] = orm.transaction((tx) => {
        const [savedPhoto] = tx.insert(photoTab).values(photoRow).returning().all();
        const savedFiles = tx.insert(fileTab).values(fileRows).returning().all();

        if (exifRow) {
          tx.insert(exifTab).values(exifRow).run();
        }

        if (albumPhotoRow) {
          tx.insert(albumPhotoTab).values(albumPhotoRow).run();
        }

        return [savedPhoto, savedFiles];
      });
    }

    if (direct) {
      await storageService.deleteTmp([key, preview, thumbnail], userId);
    }

    const domain = formatHttpUrl(fileStorage.domain);

    return {
      photo: this.toPhotoVo(photo, files, fileStorage, domain, exifRow),
      duplicate: false,
    };
  },

  // 校验直传键属于当前用户，且高清图、缩略图路径与照片 id 一致。
  assertDirectUpload(userId: string, direct: NonNullable<PhotoUpload['direct']>): void {
    const prefix = buildPhotoKey(userId, '');

    if (!direct.photoId || !direct.key.startsWith(prefix) || !isValidPhotoFileName(direct.key.slice(prefix.length))) {
      throw new BizError('photo.uploadInvalid');
    }

    if (direct.preview !== buildPreviewKey(userId, direct.photoId) || direct.thumbnail !== buildThumbnailKey(userId, direct.photoId)) {
      throw new BizError('photo.uploadInvalid');
    }
  },

  // 有 buff 时用前端 exif；否则仅 Node 落临时文件读取。Edge 缺少派生图时失败。
  async resolveUploadMeta(upload: PhotoUpload): Promise<UploadedExifMeta> {
    if (upload.buff) {
      return parseUploadedExif(upload.exif, upload.type);
    }

    return withOriginalFile(upload, (path) => readPhotoExif(path));
  },

  // 有 buff 时直接使用前端预览和缩图；否则仅 Node 落临时文件出图。
  async resolveDerivedImages(upload: PhotoUpload, type: string): Promise<{
    previewBuffer: Buffer;
    thumbnailBuffer: Buffer;
    width: number;
    height: number;
    thumbHash: string;
  }> {
    if (upload.buff && upload.previewBuffer && upload.thumbnailBuffer) {
      return {
        previewBuffer: upload.previewBuffer,
        thumbnailBuffer: upload.thumbnailBuffer,
        width: upload.width,
        height: upload.height,
        thumbHash: upload.hash1,
      };
    }

    return withOriginalFile(upload, async (path, directory) => {
      const coverPath = type.startsWith('video/')
        ? await readVideoFrame(path, join(directory, 'frame.png'))
        : path;
      return processPhotoImages(coverPath);
    });
  },

  // 把当前用户的指定照片移动到回收站，并记录回收时间。
  async recycle(params: PhotoRecycleBo, userId: string): Promise<void> {
    if (!params.photoIds?.length) {
      throw new BizError('photo.selectRequired');
    }

    await orm.update(photoTab)
      .set({
        status: PhotoStatusEnum.DELETE,
        recycleTime: new Date().toISOString()
      })
      .where(and(
        eq(photoTab.userId, userId),
        inArray(photoTab.photoId, params.photoIds)
      ));
  },

  // 设置当前用户指定照片的收藏状态。
  async favorite(params: PhotoFavoriteBo, userId: string): Promise<void> {
    if (!params.photoIds?.length) {
      throw new BizError('photo.selectRequired');
    }

    if (!params.favorite) {
      throw new BizError('photo.favoriteRequired');
    }

    await orm.update(photoTab)
      .set({
        favorite: params.favorite
      })
      .where(and(
        eq(photoTab.userId, userId),
        inArray(photoTab.photoId, params.photoIds)
      ));
  },

  // 恢复当前用户回收站中的指定照片。
  async restore(params: PhotoRestoreBo, userId: string): Promise<void> {
    if (!params.photoIds?.length) {
      throw new BizError('photo.selectRequired');
    }

    await orm.update(photoTab)
      .set({
        status: PhotoStatusEnum.NORMAL,
        recycleTime: null
      })
      .where(and(
        eq(photoTab.userId, userId),
        inArray(photoTab.photoId, params.photoIds)
      ));
  },

  // 彻底删除当前用户的指定照片文件和数据库记录。
  async delete(params: PhotoDeleteBo, userId: string): Promise<void> {
    if (!params.photoIds?.length) {
      throw new BizError('photo.selectRequired');
    }

    const fileStorageList = await storageService.getStorageList();

    const photos = await orm
      .select()
      .from(photoTab)
      .where(and(
        eq(photoTab.userId, userId),
        inArray(photoTab.photoId, params.photoIds)
      ));
    const photoIds = photos.map((photo) => photo.photoId);

    if (!photoIds.length) {
      return;
    }

    const fileMap = await fileService.listByPhotoIds(photoIds);

    for (const fileStorage of fileStorageList) {
      const keys = photos
        .filter((photo) => photo.storageId === fileStorage.storageId)
        .flatMap((photo) => (fileMap.get(photo.photoId) ?? []).map((item) => item.key));

      await storage.delete(keys, fileStorage.storageId);
    }

    // 将相册关联、文件记录和照片一起删除，任一语句失败时整批回滚。
    const albumFilter = inArray(albumPhotoTab.photoId, photoIds);
    const fileFilter = inArray(fileTab.photoId, photoIds);
    const photoFilter = and(eq(photoTab.userId, userId), inArray(photoTab.photoId, photoIds));

    if (isEdgeRuntime()) {
      await writeOrm.batch([
        writeOrm.delete(albumPhotoTab).where(albumFilter),
        writeOrm.delete(fileTab).where(fileFilter),
        writeOrm.delete(photoTab).where(photoFilter),
      ]);
    } else {
      orm.transaction((tx) => {
        tx.delete(albumPhotoTab).where(albumFilter).run();
        tx.delete(fileTab).where(fileFilter).run();
        tx.delete(photoTab).where(photoFilter).run();
      });
    }
  },

  // 按用户 id 或存储 id 分批删除关联照片，并按系统设置决定是否删除远端文件。
  async deleteByUserOrStorage(userId?: string, storageId?: string): Promise<void> {
    if (!userId && !storageId) {
      return;
    }

    const setting = await settingService.get();
    const syncDelete = setting.syncDelete === SettingSyncDeleteEnum.ENABLE;
    const fileStorageList = syncDelete ? await storageService.getStorageList() : null;

    while (true) {
      const whereList = [];

      if (userId) {
        whereList.push(eq(photoTab.userId, userId));
      }

      if (storageId) {
        whereList.push(eq(photoTab.storageId, storageId));
      }

      // 每次只取 95 条，避免一次删除过多照片导致存储请求或 SQL 参数过大。
      const photos = await orm
        .select()
        .from(photoTab)
        .where(and(...whereList))
        .limit(95);

      if (!photos.length) {
        return;
      }

      const photoIds = photos.map((photo) => photo.photoId);
      const fileMap = await fileService.listByPhotoIds(photoIds);

      if (fileStorageList) {
        for (const fileStorage of fileStorageList) {
          const keys = photos
            .filter((photo) => photo.storageId === fileStorage.storageId)
            .flatMap((photo) => (fileMap.get(photo.photoId) ?? []).map((item) => item.key));

          await storage.delete(keys, fileStorage.storageId);
        }
      }

      await orm.delete(albumPhotoTab)
        .where(inArray(albumPhotoTab.photoId, photoIds));

      await fileService.deleteByPhotoIds(photoIds);

      await orm.delete(photoTab)
        .where(and(
          ...whereList,
          inArray(photoTab.photoId, photoIds)
        ));
    }
  },

  // 清理当前用户回收站中的照片文件和数据库记录。
  async clear(userId: string): Promise<void> {

    const setting = await settingService.get();
    const syncDelete = setting.syncDelete === SettingSyncDeleteEnum.ENABLE;
    const now = new Date().toISOString();

    await this.clearDeletedPhotos({
      userId,
      recycleTime: now,
      syncDelete
    });
  },

  // 定时清理超过设置保留天数的回收站照片文件和数据库记录。
  async clearExpired(): Promise<void> {

    const setting = await settingService.get();

    const syncDelete = setting.syncDelete === SettingSyncDeleteEnum.ENABLE;
    const expireTime = new Date(Date.now() - setting.clearLast * 24 * 60 * 60 * 1000).toISOString();

    await this.clearDeletedPhotos({
      recycleTime: expireTime,
      syncDelete
    });
  },

  // 按传入值循环清理回收站照片文件和数据库记录。
  async clearDeletedPhotos(params: { userId?: string, recycleTime: string, syncDelete: boolean }): Promise<void> {
    const fileStorageList = params.syncDelete ? await storageService.getStorageList() : null;

    while (true) {
      const whereList = [
        lte(photoTab.recycleTime, params.recycleTime),
        eq(photoTab.status, PhotoStatusEnum.DELETE)
      ];

      if (params.userId) {
        whereList.push(eq(photoTab.userId, params.userId));
      }

      // 每次只取 95 条，避免一次清理太多照片导致存储删除请求过大。
      const photos = await orm
        .select()
        .from(photoTab)
        .where(and(...whereList))
        .limit(95);

      if (!photos.length) {
        return;
      }

      const photoIds = photos.map((photo) => photo.photoId);
      const fileMap = await fileService.listByPhotoIds(photoIds);

      if (fileStorageList) {
        for (const fileStorage of fileStorageList) {

          const keys = photos
            .filter((photo) => photo.storageId === fileStorage.storageId)
            .flatMap((photo) => (fileMap.get(photo.photoId) ?? []).map((item) => item.key));
          await storage.delete(keys, fileStorage.storageId);

        }
      }

      await orm.delete(albumPhotoTab)
        .where(inArray(albumPhotoTab.photoId, photoIds));

      await fileService.deleteByPhotoIds(photoIds);

      await orm.delete(photoTab)
        .where(and(
          ...whereList,
          inArray(photoTab.photoId, photoIds)
        ));
    }
  },

  // 从文件列表取指定类型的存储 key。
  getFileKey(files: PhotoFile[], type: number): string | null {
    return files.find((file) => file.type === type)?.key ?? null;
  },

  // 把存储信息和文件 key 合并进照片返回对象。
  toPhotoVo(photo: Photo, files: PhotoFile[], fileStorage?: Storage, domain?: string, exifRow: Exif | null = null): PhotoVo {
    const key = this.getFileKey(files, FileTypeEnum.ORIGINAL) ?? '';
    const preview = this.getFileKey(files, FileTypeEnum.PREVIEW) ?? '';
    const thumbnail = this.getFileKey(files, FileTypeEnum.THUMBNAIL) ?? '';

    return {
      ...photo,
      exif: exifRow?.exif ?? null,
      latitude: exifRow?.latitude ?? null,
      longitude: exifRow?.longitude ?? null,
      altitude: exifRow?.altitude ?? null,
      key: toMediaUrl(key, domain) ?? null,
      downloadUrl: key ? `${toMediaUrl(key)}?download=1` : null,
      preview: toMediaUrl(preview, domain) ?? null,
      thumbnail: toMediaUrl(thumbnail, domain) ?? null,
      storageName: fileStorage?.name ?? null,
      storageTypeDesc: fileStorage
        ? StorageTypeOptions.find((item) => item.value === fileStorage.type)?.label ?? null
        : null
    };
  },
}

export { photoService }
