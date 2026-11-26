// 在独立 Worker 中出图，定期关闭 Worker 来回收 WASM 内存。

export interface UploadDerived {
  preview: Blob;
  thumbnail: Blob;
  hash1: string;
  exif: string | null;
  width: number;
  height: number;
}

export type UploadDerivedResult = UploadDerived | { error: string };

const workerImageLimit = 8;
const workerIdleTimeout = 1500;
let worker: Worker | undefined;
let idleTimer: number | undefined;
let imageCount = 0;

/** 按同步队列逐张出图，失败或取消时关闭当前 Worker。 */
export async function createUploadDerived(file: File, signal: AbortSignal): Promise<UploadDerived> {
  signal.throwIfAborted();
  window.clearTimeout(idleTimer);
  const current = worker ??= new Worker(new URL("./upload-derived.worker.ts", import.meta.url), { type: "module" });
  const listeners = new AbortController();

  try {
    const result = await new Promise<UploadDerived>((resolve, reject) => {
      /** 接收当前图片的结果，解码失败时拒绝请求。 */
      current.onmessage = ({ data }: MessageEvent<UploadDerivedResult>) => {
        if ("error" in data) {
          reject(new Error(data.error));
        } else {
          resolve(data);
        }
      };
      current.onerror = (event) => reject(new Error(event.message || "出图失败"));
      current.onmessageerror = () => reject(new Error("无法读取出图结果"));
      signal.addEventListener("abort", () => reject(signal.reason), { signal: listeners.signal });
      current.postMessage(file);
    });
    imageCount += 1;
    if (imageCount >= workerImageLimit) {
      closeWorker();
    } else {
      idleTimer = window.setTimeout(closeWorker, workerIdleTimeout);
    }
    return result;
  } catch (error) {
    closeWorker();
    throw error;
  } finally {
    listeners.abort();
    current.onmessage = null;
    current.onerror = null;
    current.onmessageerror = null;
  }
}

/** 关闭 Worker，释放该批图片使用的 WASM 内存。 */
function closeWorker() {
  worker?.terminate();
  worker = undefined;
  imageCount = 0;
}
