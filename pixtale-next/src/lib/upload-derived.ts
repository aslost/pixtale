// 串行生成派生图，定期回收 Worker 的 WASM 内存。

export interface UploadDerived {
  preview: Blob
  thumbnail: Blob
  hash1: string
  exif: string | null
  width: number
  height: number
}

export type UploadDerivedResult = UploadDerived | { error: string }

const imageLimit = 8
const idleTimeout = 1500
let queue = Promise.resolve()
let worker: Worker | undefined
let idleTimer: number | undefined
let imageCount = 0

// 等待前一张出图结束，取消的任务在读取文件前退出。
export function createUploadDerived(file: File, signal: AbortSignal): Promise<UploadDerived> {
  const result = queue.then(() => processFile(file, signal))
  queue = result.then(() => undefined, () => undefined)
  return result
}

// 发送单张图片，完成后根据处理数量和空闲时间回收 Worker。
async function processFile(file: File, signal: AbortSignal): Promise<UploadDerived> {
  signal.throwIfAborted()
  window.clearTimeout(idleTimer)
  const current = worker ??= new Worker(new URL("./upload-derived.worker.ts", import.meta.url), { type: "module" })
  const listeners = new AbortController()

  try {
    const result = await new Promise<UploadDerived>((resolve, reject) => {
      // 出图错误会关闭当前 Worker，由下一张图片重新初始化。
      current.onmessage = ({ data }: MessageEvent<UploadDerivedResult>) => {
        if ("error" in data) {
          reject(new Error(data.error))
        } else {
          resolve(data)
        }
      }
      current.onerror = (event) => reject(new Error(event.message || "Could not generate upload previews"))
      current.onmessageerror = () => reject(new Error("Could not read upload previews"))
      signal.addEventListener("abort", () => reject(signal.reason), { signal: listeners.signal })
      current.postMessage(file)
    })

    imageCount += 1
    if (imageCount >= imageLimit) {
      closeWorker()
    } else {
      idleTimer = window.setTimeout(closeWorker, idleTimeout)
    }
    return result
  } catch (error) {
    closeWorker()
    throw error
  } finally {
    listeners.abort()
    current.onmessage = null
    current.onerror = null
    current.onmessageerror = null
  }
}

// 关闭当前 Worker 并重置批次计数。
function closeWorker() {
  worker?.terminate()
  worker = undefined
  imageCount = 0
}
