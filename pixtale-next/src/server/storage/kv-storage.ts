import { type StorageObject, type StorageRange, type StorageStrategy, type StorageUploadObject, type StorageUploadUrl } from '@/server/storage/storage-types';
import { registerStorageStrategy } from '@/server/storage/storage-registry';
import { type Storage } from '@/server/entity/storage';
import { StorageTypeEnum } from '@/server/enums/storage-enum';
import BizError from '@/server/error/biz-error';

// 这个模块实现 Cloudflare KV 存储策略。

type KvNamespace = {
  get(key: string, options: { type: 'arrayBuffer' }): Promise<ArrayBuffer | null>
  put(key: string, value: ArrayBuffer | ArrayBufferView | string): Promise<void>
  delete(key: string): Promise<void>
}

class KvStorageStrategy implements StorageStrategy {

  // 读取 Cloudflare Workers 上的 KV 绑定。
  private async getKv(): Promise<KvNamespace> {
    const { env } = await import('cloudflare:workers');
    const kv = env.KV;

    if (!kv) {
      throw new BizError('kv.notBound');
    }

    return kv;
  }

  // 打开上传内容。
  private async openBody(file: StorageUploadObject): Promise<ArrayBufferView> {
    if (file.body) {
      return file.body;
    }

    if (file.path) {
      const { readFile } = await import('node:fs/promises');
      return await readFile(file.path);
    }

    throw new Error('上传内容为空');
  }

  // 保存多个文件到 KV。
  async put(files: StorageUploadObject[], storage: Storage): Promise<void> {
    void storage;
    const kv = await this.getKv();

    for (const file of files) {
      await kv.put(file.key, await this.openBody(file));
    }
  }

  // 从 KV 读取完整文件或指定字节范围。
  async get(key: string, storage: Storage, range?: StorageRange): Promise<StorageObject> {
    void storage;
    const kv = await this.getKv();
    const data = await kv.get(key, { type: 'arrayBuffer' });

    if (!data) {
      throw new BizError('kv.readFailed');
    }

    const bytes = new Uint8Array(data);
    const body = range ? bytes.subarray(range.start, range.end + 1) : bytes;

    return {
      body,
      size: body.byteLength,
      type: '',
      contentRange: range ? `bytes ${range.start}-${range.end}/${bytes.byteLength}` : undefined,
      acceptRanges: true,
    };
  }

  // KV 暂不生成临时上传地址。
  async getUploadUrl(files: StorageUploadObject[], storage: Storage): Promise<StorageUploadUrl[]> {
    void files;
    void storage;
    return [];
  }

  // 从 KV 删除一个或多个文件。
  async delete(key: string | string[], storage: Storage): Promise<void> {
    void storage;
    const keys = Array.isArray(key) ? key : [key];
    const kv = await this.getKv();

    for (const item of keys) {
      await kv.delete(item);
    }
  }
}

registerStorageStrategy(StorageTypeEnum.KV, () => new KvStorageStrategy());

export { KvStorageStrategy };
