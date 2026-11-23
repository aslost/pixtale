import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import Busboy from 'busboy';
import { getMediaType } from '@/lib/media';
import { isEdgeRuntime } from '@/server/const/runtime';
import { type PhotoDirectAddBo } from '@/server/entity/bo/photo';
import BizError from '@/server/error/biz-error';

// 这个模块把 multipart 上传读进内存 Buffer。临时目录只给 Node 出图使用，Edge 不写盘。

interface SavedUploadFile {
  chunks: Buffer[];
  name: string;
  type: string;
}

interface PhotoUpload {
  name: string;
  size: number;
  type: string;
  lock: string;
  storageId: string;
  albumId: string;
  lastModified: number;
  // buff 为 true 时表示前端已传入预览和缩图，跳过服务端出图。
  buff: boolean;
  exif: string;
  hash1: string;
  // sha1 为 Edge 前端计算的原图 SHA-1。
  sha1: string;
  width: number;
  height: number;
  body: Buffer;
  previewBuffer: Buffer | null;
  thumbnailBuffer: Buffer | null;
  // 直传完成后只带已上传的键，不再包含文件内容。
  direct?: {
    photoId: string;
    key: string;
    preview: string;
    thumbnail: string;
    previewSize: number;
    thumbnailSize: number;
  } | null;
}

const UPLOAD_FILE_FIELDS = new Set(['file', 'preview', 'thumbnail']);

// 从文件名取出安全扩展名，临时文件不使用用户提供的路径。
function safeExtension(filename: string) {
  return filename.match(/(\.[a-z0-9]{1,8})$/i)?.[1]?.toLowerCase() ?? '';
}

// 把分块拼成一份 Buffer，单块时避免再拷一次。
function concatChunks(chunks: Buffer[]) {
  if (chunks.length === 0) {
    return Buffer.alloc(0);
  }

  return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
}

// 把表单数字字段解析成有限数字，非法值回落为 0。
function readNumberField(fields: Map<string, string>, name: string) {
  const value = Number(fields.get(name) ?? 0);
  return Number.isFinite(value) ? value : 0;
}

// 解析上传请求，文件字段收集到内存，文本字段单独收集。
async function readPhotoUploadRequest(request: Request): Promise<PhotoUpload> {
  const contentType = request.headers.get('content-type');
  const body = request.body;

  if (!contentType?.toLowerCase().includes('multipart/form-data') || !body) {
    throw new BizError('photo.selectRequired');
  }

  const fields = new Map<string, string>();
  const saved = new Map<string, SavedUploadFile>();

  await new Promise<void>((resolve, reject) => {
    const busboy = Busboy({
      headers: { 'content-type': contentType },
      defParamCharset: 'utf8',
    });
    const source = Readable.fromWeb(body as NodeWebReadableStream<Uint8Array>);
    let pendingWrites = 0;
    let ended = false;
    let failed = false;

    const fail = (error: unknown) => {
      if (failed) {
        return;
      }

      failed = true;
      source.destroy();
      busboy.destroy();
      reject(error);
    };

    const finish = () => {
      if (!failed && ended && pendingWrites === 0) {
        resolve();
      }
    };

    busboy.on('field', (name, value) => {
      if (!fields.has(name)) {
        fields.set(name, value);
      }
    });

    busboy.on('file', (name, stream, info) => {
      if (!UPLOAD_FILE_FIELDS.has(name) || saved.has(name)) {
        stream.resume();
        return;
      }

      const filename = info.filename?.trim() || name;
      const file: SavedUploadFile = {
        chunks: [],
        name: filename,
        type: getMediaType({
          name: filename,
          type: info.mimeType || 'application/octet-stream',
        }),
      };
      saved.set(name, file);
      pendingWrites += 1;

      stream.on('data', (chunk: Buffer) => {
        file.chunks.push(chunk);
      });
      stream.on('error', fail);
      stream.on('end', () => {
        pendingWrites -= 1;
        finish();
      });
    });

    busboy.on('error', fail);
    busboy.on('close', () => {
      ended = true;
      finish();
    });
    source.on('error', fail);
    source.pipe(busboy);
  });

  const original = saved.get('file');

  if (!original) {
    throw new BizError('photo.selectRequired');
  }

  const lastModified = Number(fields.get('lastModified') ?? 0);
  const originalBody = concatChunks(original.chunks);
  const previewBuffer = saved.has('preview') ? concatChunks(saved.get('preview')!.chunks) : null;
  const thumbnailBuffer = saved.has('thumbnail') ? concatChunks(saved.get('thumbnail')!.chunks) : null;
  const { name, type } = original;

  return {
    name,
    size: originalBody.byteLength,
    type,
    lock: (fields.get('lock') ?? '').trim(),
    storageId: (fields.get('storageId') ?? '').trim(),
    albumId: (fields.get('albumId') ?? '').trim(),
    lastModified: Number.isFinite(lastModified) ? lastModified : 0,
    buff: Boolean(previewBuffer?.byteLength && thumbnailBuffer?.byteLength),
    exif: (fields.get('exif') ?? '').trim(),
    hash1: (fields.get('hash1') ?? '').trim(),
    sha1: (fields.get('sha1') ?? '').trim(),
    width: Math.max(0, Math.round(readNumberField(fields, 'width'))),
    height: Math.max(0, Math.round(readNumberField(fields, 'height'))),
    body: originalBody,
    previewBuffer,
    thumbnailBuffer,
  };
}

// 把直传完成后的 JSON 收成照片上传对象，文件内容留空。
function readPhotoDirectAdd(body: PhotoDirectAddBo): PhotoUpload {
  const lastModified = Number(body.lastModified ?? 0);
  const width = Number(body.width ?? 0);
  const height = Number(body.height ?? 0);

  return {
    name: body.name?.trim() ?? '',
    size: Number(body.size ?? 0),
    type: body.type?.trim() || 'application/octet-stream',
    lock: body.lock?.trim() ?? '',
    storageId: body.storageId?.trim() ?? '',
    albumId: body.albumId?.trim() ?? '',
    lastModified: Number.isFinite(lastModified) ? lastModified : 0,
    buff: true,
    exif: body.exif?.trim() ?? '',
    hash1: body.hash1?.trim() ?? '',
    sha1: body.sha1?.trim() ?? '',
    width: Number.isFinite(width) ? Math.max(0, Math.round(width)) : 0,
    height: Number.isFinite(height) ? Math.max(0, Math.round(height)) : 0,
    body: Buffer.alloc(0),
    previewBuffer: null,
    thumbnailBuffer: null,
    direct: {
      photoId: body.photoId?.trim() ?? '',
      key: body.key?.trim() ?? '',
      preview: body.preview?.trim() ?? '',
      thumbnail: body.thumbnail?.trim() ?? '',
      previewSize: Number(body.previewSize ?? 0),
      thumbnailSize: Number(body.thumbnailSize ?? 0),
    },
  };
}

// 把内存中的原图落到临时文件，仅 Node 出图、Exif 和视频处理使用。Edge 禁止写盘。
async function withOriginalFile<T>(
  upload: PhotoUpload,
  work: (path: string, directory: string) => Promise<T>,
): Promise<T> {
  if (isEdgeRuntime()) {
    throw new BizError('photo.derivedRequired');
  }

  const directory = await mkdtemp(join(tmpdir(), 'pixtale-upload-'));
  const path = join(directory, `file${safeExtension(upload.name)}`);

  try {
    await writeFile(path, upload.body);
    return await work(path, directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export type { PhotoUpload };
export { readPhotoDirectAdd, readPhotoUploadRequest, withOriginalFile };
