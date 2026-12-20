// 这个模块定义照片业务入参对象。

interface PhotoTakenDateListBo {
  videoOnly?: boolean;
  favorite?: number | null;
  albumId?: string | null;
  // tzOffset 为相对 UTC 的偏移分钟数，东八区为 480。
  tzOffset: number;

}

interface PhotoListBo {
  videoOnly?: boolean;
  size: number;
  cursorPhotoId?: string | null;
  cursorTime?: string | null;
  keyword?: string | null;
  searchType?: "photo" | "storage" | null;
  startTakenTime?: string | null;
  endTakenTime?: string | null;
  favorite?: number | null;
  status?: number | null;
  albumId?: string | null;

}

interface PhotoExistsBo {
  checksum: string;
  name: string;
  albumId?: string | null;
}

// 上传文本字段。multipart 另含 file、preview、thumbnail。
interface PhotoAddBo {
  lock: string;
  storageId: string;
  lastModified?: number | null;
  albumId?: string | null;
  // exif 为前端解析后的 JSON 字符串。
  exif?: string | null;
  // hash1 为前端生成的 ThumbHash hex。
  hash1?: string | null;
  // sha1 为 Edge 前端计算的原图 SHA-1，后端不再计算。
  sha1?: string | null;
  width?: number | null;
  height?: number | null;
}

// 对象已直传到存储后，只提交键和元信息。
interface PhotoDirectAddBo extends PhotoAddBo {
  name: string;
  type: string;
  size: number;
  photoId: string;
  key: string;
  preview: string;
  thumbnail: string;
  previewSize: number;
  thumbnailSize: number;
}

interface PhotoRecycleBo {
  photoIds: string[];
}

interface PhotoFavoriteBo {
  photoIds: string[];
  favorite: number;
}

interface PhotoRestoreBo {
  photoIds: string[];

}

interface PhotoDeleteBo {
  photoIds: string[];
}



export type { PhotoAddBo, PhotoDeleteBo, PhotoDirectAddBo, PhotoExistsBo, PhotoFavoriteBo, PhotoListBo, PhotoRecycleBo, PhotoRestoreBo, PhotoTakenDateListBo };

