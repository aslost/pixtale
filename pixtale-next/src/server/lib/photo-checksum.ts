import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

// 这个模块计算上传文件的 SHA-1 校验和，仅 Node 上传路径使用。

// 按文件路径流式计算 SHA-1 校验和。
export async function fileChecksumFromPath(filePath: string) {
  const hash = createHash('sha1');

  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }

  return hash.digest('hex');
}

// 按内存 Buffer 计算 SHA-1 校验和。
export function fileChecksumFromBuffer(data: Uint8Array) {
  return createHash('sha1').update(data).digest('hex');
}
