import { getMediaType } from "@/lib/media"
import { isEdgeRuntime } from "@/server/const/runtime"
import { isHeicFile, readUploadExif } from "@/lib/upload-exif"
import { rgbaToThumbHash } from "thumbhash"

// 这个模块仅在 Edge 于单张开始上传时出派生图：HEIC 用 heic-to，视频用 mediabunny 抽帧，EXIF 用 exifr。

interface UploadDerived {
  preview: Blob
  thumbnail: Blob
  hash1: string
  exif: string | null
  width: number
  height: number
}

interface VipsImage {
  width: number
  height: number
  bands: number
  resize: (scale: number) => VipsImage
  autorot: () => VipsImage
  addalpha: () => VipsImage
  bandjoin: (bands: VipsImage[]) => VipsImage
  writeToMemory: () => ArrayBufferLike
  jpegsaveBuffer: (options: { Q: number }) => Uint8Array
  webpsaveBuffer: (options: { Q: number }) => Uint8Array
  delete: () => void
}

interface VipsApi {
  Image: {
    newFromBuffer: (input: Uint8Array) => VipsImage
  }
}

type VipsFactory = (options: { locateFile: (file: string) => string }) => Promise<VipsApi>

let vipsPromise: Promise<VipsApi> | null = null

// 解析 wasm-vips 的 default 导出。
function resolveVipsFactory(mod: { default?: VipsFactory } | VipsFactory) {
  return "default" in mod && mod.default ? mod.default : mod as VipsFactory
}

// 运行时加载 public/wasm，避免 Turbopack 把 ESM 的 vips-es6.js 当成 CJS 打包。
async function loadVipsFactory() {
  const href = new URL("/wasm/vips-es6.js", globalThis.location.origin).href
  const load = new Function("url", "return import(url)") as (url: string) => Promise<{ default?: VipsFactory } | VipsFactory>
  return resolveVipsFactory(await load(href))
}

// 懒加载 wasm-vips，只在第一张需要出图的照片开始上传时初始化。
async function getVips() {
  if (!vipsPromise) {
    const Vips = await loadVipsFactory()
    vipsPromise = Vips({
      locateFile: (file: string) => `/wasm/${file}`,
    })
  }

  return vipsPromise
}

// 按 sharp fit:outside + withoutEnlargement 缩放。
function resizeOutside(image: VipsImage, max: number) {
  const scale = Math.max(max / image.width, max / image.height)
  return scale >= 1 ? image : image.resize(scale)
}

// 按 sharp fit:inside 缩放。
function resizeInside(image: VipsImage, max: number) {
  const scale = Math.min(max / image.width, max / image.height, 1)
  return scale >= 1 ? image : image.resize(scale)
}

// 把图像转成 RGBA，供 ThumbHash 使用。
function toRgba(image: VipsImage) {
  if (image.bands === 4) {
    return image
  }

  if (image.bands === 3) {
    return image.addalpha()
  }

  if (image.bands === 1) {
    return image.bandjoin([image, image, image]).addalpha()
  }

  return image.addalpha()
}

// 从缩小后的像素生成 ThumbHash hex。
function createHash1(image: VipsImage) {
  const sized = resizeInside(image, 100)
  const rgba = toRgba(sized)
  const raw = rgba.writeToMemory()
  const bytes = rgbaToThumbHash(rgba.width, rgba.height, new Uint8Array(raw))
  if (rgba !== sized) {
    rgba.delete()
  }
  if (sized !== image) {
    sized.delete()
  }
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

// 把 wasm 内存拷贝成 Blob，避免底层缓冲被复用。
function toBlob(bytes: Uint8Array, type: string) {
  return new Blob([bytes.slice()], { type })
}

// 把首帧 canvas 转成 JPEG Blob。
async function canvasToJpeg(canvas: HTMLCanvasElement | OffscreenCanvas) {
  if (canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 })
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob)
        return
      }
      reject(new Error("blob"))
    }, "image/jpeg", 0.95)
  })
}

// 把时长写入 EXIF JSON，供后端跳过 FFmpeg 读时长。
function withDuration(exif: string | null, duration: number | null) {
  if (duration == null) {
    return exif
  }

  const data = exif ? JSON.parse(exif) as Record<string, unknown> : {}
  if (data.Duration == null) {
    data.Duration = duration
  }

  return JSON.stringify(data)
}

// 用 mediabunny 抽出视频首帧 JPEG，并读取时长。
async function readVideoCover(file: File) {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny")
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  })

  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) {
      throw new Error("video")
    }

    const [timestamp, duration] = await Promise.all([
      track.getFirstTimestamp(),
      track.computeDurationOrNull(),
    ])
    const frame = await new CanvasSink(track).getCanvas(timestamp)
    if (!frame) {
      throw new Error("frame")
    }

    const blob = await canvasToJpeg(frame.canvas)
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      duration: duration != null && Number.isFinite(duration) ? Math.round(duration) : null,
    }
  } finally {
    input.dispose()
  }
}

// HEIC 先转 JPEG，视频先抽首帧，再交给 wasm-vips。
async function toVipsInput(file: File) {
  if (getMediaType(file).startsWith("video/")) {
    return readVideoCover(file)
  }

  if (isHeicFile(file)) {
    const { heicTo } = await import("heic-to")
    const jpeg = await heicTo({
      blob: file,
      type: "image/jpeg",
      quality: 0.95,
    })
    return {
      bytes: new Uint8Array(await jpeg.arrayBuffer()),
      duration: null,
    }
  }

  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    duration: null,
  }
}

// 仅 Edge 时，在这张文件开始上传时并行读 EXIF 并生成派生图。
export async function createUploadDerived(file: File): Promise<UploadDerived | null> {
  if (!isEdgeRuntime()) {
    return null
  }

  const handles = new Set<VipsImage>()

  try {
    const [exif, source] = await Promise.all([
      readUploadExif(file),
      toVipsInput(file),
    ])
    const vips = await getVips()
    const image = vips.Image.newFromBuffer(source.bytes)
    handles.add(image)
    const rotated = image.autorot()
    handles.add(rotated)
    const preview = resizeOutside(rotated, 1440)
    handles.add(preview)
    const thumbnail = resizeOutside(preview, 300)
    handles.add(thumbnail)

    const previewBlob = toBlob(preview.jpegsaveBuffer({ Q: 80 }), "image/jpeg")
    const thumbnailBlob = toBlob(thumbnail.webpsaveBuffer({ Q: 90 }), "image/webp")
    const hash1 = createHash1(preview)

    return {
      preview: previewBlob,
      thumbnail: thumbnailBlob,
      hash1,
      exif: withDuration(exif, source.duration),
      width: rotated.width,
      height: rotated.height,
    }
  } catch (error) {
    console.error(error)
    throw error
  } finally {
    for (const handle of handles) {
      try {
        handle.delete()
      } catch {
        // 重复释放时忽略。
      }
    }
  }
}

export type { UploadDerived }
