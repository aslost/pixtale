import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, type PutObjectCommandInput, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { type ReadBody, type StorageObject, type StorageRange, type StorageStrategy, type StorageUploadObject, type StorageUploadUrl } from '@/server/storage/storage-types';
import { registerStorageStrategy } from '@/server/storage/storage-registry';
import { type Storage } from '@/server/entity/storage';
import { StorageTypeEnum } from '@/server/enums/storage-enum';
import BizError from '@/server/error/biz-error';
import { formatHttpUrl } from '@/lib/url';

// 这个模块实现 S3 存储策略。

const UPLOAD_URL_EXPIRES = 60 * 60;

class S3StorageStrategy implements StorageStrategy {

  // 根据存储配置创建 S3 客户端。直传签名关闭默认校验和，避免浏览器 PUT 对不上签名。
  private createClient(storage: Storage, presign = false) {
    const region = storage.region?.trim() || 'auto';
    const endpoint = formatHttpUrl(storage.endpoint);
    const accessKeyId = storage.accessKey?.trim();
    const secretAccessKey = storage.secretKey?.trim();

    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new BizError('s3.configIncomplete');
    }

    return new S3Client({
      region,
      endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId,
        secretAccessKey
      },
      ...(presign ? {
        requestChecksumCalculation: 'WHEN_REQUIRED' as const,
        responseChecksumValidation: 'WHEN_REQUIRED' as const,
      } : {}),
    });
  }

  // 把自定义元数据项转成 S3 PutObject 参数。
  private buildPutOptions(metadata: string[][]) {
    const options: Partial<PutObjectCommandInput> = {};

    for (const [name, value] of metadata) {
      if (name === 'Cache-Control') {
        options.CacheControl = value;
        continue;
      }

      if (name === 'Content-Type') {
        options.ContentType = value;
        continue;
      }

      if (name === 'Content-Disposition') {
        options.ContentDisposition = value;
        continue;
      }

      options.Metadata = {
        ...options.Metadata,
        [name]: value,
      };
    }

    return options;
  }

  // 保存多个文件到 S3。
  async put(files: StorageUploadObject[], storage: Storage): Promise<void> {
    const client = this.createClient(storage);
    const bucket = storage.bucket?.trim();

    if (!bucket) {
      throw new BizError('s3.bucketRequired');
    }

    for (const file of files) {
      const putOptions = file.metadata ? this.buildPutOptions(file.metadata) : {};
      const upload = await this.openBody(file);

      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: file.key,
        Body: upload.body,
        ContentLength: upload.contentLength,
        ...putOptions,
        ...(file.type ? { ContentType: file.type } : {}),
      }));
    }
  }

  // 打开上传内容。路径按文件流读取，避免把原文件载入内存。
  private async openBody(file: StorageUploadObject): Promise<{ body: PutObjectCommandInput['Body']; contentLength: number }> {
    if (file.path) {
      return {
        body: createReadStream(file.path),
        contentLength: (await stat(file.path)).size,
      };
    }

    if (file.body) {
      return {
        body: file.body,
        contentLength: file.body.byteLength,
      };
    }

    throw new Error('上传内容为空');
  }

  // 从 S3 读取完整文件或指定字节范围，并转成响应 body。
  async get(key: string, storage: Storage, range?: StorageRange): Promise<StorageObject> {
    const client = this.createClient(storage);
    const bucket = storage.bucket?.trim();

    if (!bucket) {
      throw new BizError('s3.bucketRequired');
    }

    const res = await client.send(new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      Range: range ? `bytes=${range.start}-${range.end}` : undefined,
    }));

    if (!res.Body) {
      throw new BizError('s3.readFailed');
    }

    return {
      body: res.Body as ReadBody,
      size: res.ContentLength ?? 0,
      type: res.ContentType ?? '',
      contentRange: res.ContentRange,
      acceptRanges: res.AcceptRanges === 'bytes' || Boolean(res.ContentRange),
    };
  }

  // 收集已写入签名的请求头，浏览器 PUT 时必须原样带上。
  private signedHeaders(file: StorageUploadObject, options: Partial<PutObjectCommandInput>) {
    const headers: Record<string, string> = {};
    const contentType = file.type || options.ContentType;

    if (contentType) {
      headers['Content-Type'] = contentType;
    }

    if (options.CacheControl) {
      headers['Cache-Control'] = options.CacheControl;
    }

    if (options.ContentDisposition) {
      headers['Content-Disposition'] = options.ContentDisposition;
    }

    return headers;
  }

  // 为多个对象生成临时 PUT 地址。
  async getUploadUrl(files: StorageUploadObject[], storage: Storage): Promise<StorageUploadUrl[]> {
    const client = this.createClient(storage, true);
    const bucket = storage.bucket?.trim();

    if (!bucket) {
      throw new BizError('s3.bucketRequired');
    }

    const urls: StorageUploadUrl[] = [];

    for (const file of files) {
      const putOptions = file.metadata ? this.buildPutOptions(file.metadata) : {};
      const input: PutObjectCommandInput = {
        Bucket: bucket,
        Key: file.key,
        ...putOptions,
        ...(file.type ? { ContentType: file.type } : {}),
      };

      urls.push({
        key: file.key,
        url: await getSignedUrl(client, new PutObjectCommand(input), { expiresIn: UPLOAD_URL_EXPIRES }),
        headers: this.signedHeaders(file, input),
      });
    }

    return urls;
  }

  // 从 S3 删除一个或多个文件。
  async delete(key: string | string[], storage: Storage): Promise<void> {
    const keys = Array.isArray(key) ? key : [key];

    if (!keys.length) {
      return;
    }

    const client = this.createClient(storage);
    const bucket = storage.bucket?.trim();

    if (!bucket) {
      throw new BizError('s3.bucketRequired');
    }

    await client.send(new DeleteObjectsCommand({
      Bucket: bucket,
      Delete: {
        Objects: keys.map((item) => ({
          Key: item
        })),
        Quiet: true
      }
    }));
  }
}

registerStorageStrategy(StorageTypeEnum.S3, () => new S3StorageStrategy());

export { S3StorageStrategy };
