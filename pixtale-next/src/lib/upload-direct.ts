import { photoAddDirect } from "@/request/photo"
import { UPLOAD_TIMEOUT_MS } from "@/request/request"
import { storageGetUploadUrl } from "@/request/storage"
import { type PhotoDirectAddBo } from "@/server/entity/bo/photo"
import { type PhotoAddResultVo } from "@/server/entity/vo/photo"
import { type StorageUploadUrlFileVo } from "@/server/entity/vo/storage"

// 这个模块把 Edge 上的 S3 直传从上传组件里拆出来：先取三个临时地址，再上传原图、高清图和缩略图，最后保存记录。

interface UploadDirectInput {
  file: File
  preview: Blob
  thumbnail: Blob
  storageId: string
  type: string
  checksum: string
  lock: string
  albumId: string | null
  lastModified: number
  exif: string | null
  hash1: string
  width: number
  height: number
  onProgress?: (progress: number) => void
  registerAbort?: (abort: () => void) => void
}

// 从对象存储的错误响应里取出提示，XML 优先读取 Message。
function getPutErrorText(text: string) {
  const value = text.trim()

  if (!value.startsWith("<") || !value.endsWith(">")) {
    return value || "Upload failed"
  }

  const xml = new DOMParser().parseFromString(value, "text/xml")
  return xml.querySelector("Message")?.textContent?.trim() || value
}

// 按签名头把一个文件 PUT 到临时地址。
function putObject(
  target: StorageUploadUrlFileVo,
  body: Blob,
  onProgress: (loaded: number) => void,
  requests: XMLHttpRequest[],
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest()
    requests.push(request)
    request.open("PUT", target.url)
    request.timeout = UPLOAD_TIMEOUT_MS

    for (const [name, value] of Object.entries(target.headers)) {
      request.setRequestHeader(name, value)
    }

    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded)
      }
    }
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress(body.size)
        resolve()
        return
      }

      reject(new Error(getPutErrorText(request.responseText)))
    }
    request.onerror = () => reject(new Error("Upload failed"))
    request.ontimeout = () => reject(new DOMException("Upload timed out", "TimeoutError"))
    request.onabort = () => reject(new DOMException("Upload aborted", "AbortError"))
    request.send(body)
  })
}

// 直传原图、高清图和缩略图，完成后请求添加接口保存信息。
export async function uploadPhotoDirect(input: UploadDirectInput): Promise<PhotoAddResultVo> {
  const controller = new AbortController()
  const requests: XMLHttpRequest[] = []

  input.registerAbort?.(() => {
    requests.forEach((request) => request.abort())
    controller.abort()
  })

  const urls = await storageGetUploadUrl({
    storageId: input.storageId,
    name: input.file.name,
    type: input.type,
  }, { showErrorToast: false, signal: controller.signal })

  const parts = [
    { target: urls.original, body: input.file },
    { target: urls.preview, body: input.preview },
    { target: urls.thumbnail, body: input.thumbnail },
  ]
  const total = parts.reduce((sum, part) => sum + part.body.size, 0) || 1
  const loaded = new Map<string, number>()

  const report = () => {
    const uploaded = [...loaded.values()].reduce((sum, value) => sum + value, 0)
    input.onProgress?.(Math.min(95, Math.round((uploaded / total) * 100)))
  }

  try {
    await Promise.all(parts.map((part) => putObject(part.target, part.body, (value) => {
      loaded.set(part.target.key, value)
      report()
    }, requests)))
  } catch (error) {
    requests.forEach((request) => request.abort())
    throw error
  }

  const result = await photoAddDirect({
    lock: input.lock,
    storageId: input.storageId,
    albumId: input.albumId,
    lastModified: input.lastModified,
    exif: input.exif,
    hash1: input.hash1,
    sha1: input.checksum,
    width: input.width,
    height: input.height,
    name: input.file.name,
    type: input.type,
    size: input.file.size,
    photoId: urls.photoId,
    key: urls.original.key,
    preview: urls.preview.key,
    thumbnail: urls.thumbnail.key,
    previewSize: input.preview.size,
    thumbnailSize: input.thumbnail.size,
  } satisfies PhotoDirectAddBo, { showErrorToast: false, signal: controller.signal })

  input.onProgress?.(100)
  return result
}
