import { getMediaType } from "@/lib/media"
import { isHeicFile, readUploadExif } from "@/lib/upload-exif"
import { rgbaToThumbHash } from "thumbhash"
import type { UploadDerived, UploadDerivedResult } from "./upload-derived"

// 这个模块仅在 Edge 于单张开始上传时出派生图：HEIC 用 heic-to，视频用 mediabunny 抽帧，EXIF 用 exifr。

interface VipsImage {
  width: number
  height: number
  bands: number
  resize: (scale: number) => VipsImage
  autorot: () => VipsImage
  extractBand: (band: number, options: { n: number }) => VipsImage
  copy: (options: { interpretation: "srgb" }) => VipsImage
  addalpha: () => VipsImage
  bandjoin: (bands: VipsImage[]) => VipsImage
  writeToMemory: () => ArrayBufferLike
  jpegsaveBuffer: (options: { Q: number }) => Uint8Array
  webpsaveBuffer: (options: { Q: number }) => Uint8Array
  delete: () => void
}

interface VipsApi {
  Cache: { max: number }
  Image: {
    newFromBuffer: (input: Uint8Array) => VipsImage
    newFromMemory: (input: Uint8Array, width: number, height: number, bands: number, format: "uchar") => VipsImage
  }
}

type VipsFactory = (options: {
  locateFile: (file: string) => string
  dynamicLibraries: string[]
}) => Promise<VipsApi>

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
      dynamicLibraries: [],
    }).then((vips) => {
      // 各张图的出图操作无需跨文件缓存。
      vips.Cache.max = 0
      return vips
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
function toRgba(image: VipsImage, handles: Set<VipsImage>) {
  if (image.bands === 4) {
    return image
  }

  if (image.bands === 1) {
    image = image.bandjoin([image, image, image])
    handles.add(image)
  }

  const rgba = image.addalpha()
  handles.add(rgba)
  return rgba
}

// 从缩小后的像素生成 ThumbHash hex。
function createHash1(image: VipsImage, handles: Set<VipsImage>) {
  const sized = resizeInside(image, 100)
  handles.add(sized)
  const rgba = toRgba(sized, handles)
  const raw = rgba.writeToMemory()
  const bytes = rgbaToThumbHash(rgba.width, rgba.height, new Uint8Array(raw))
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

// 把 wasm 内存拷贝成 Blob，避免底层缓冲被复用。
function toBlob(bytes: Uint8Array, type: string) {
  return new Blob([bytes.slice()], { type })
}

// 读取首帧的 RGBA 像素，交给 wasm-vips 处理。
function readFramePixels(canvas: HTMLCanvasElement | OffscreenCanvas) {
  const context = canvas.getContext("2d")
  if (!context) {
    throw new Error("canvas")
  }

  return context.getImageData(0, 0, canvas.width, canvas.height)
}

// 导入不透明视频帧，保留 RGB 通道并标记 Canvas 的 sRGB 色彩空间。
function createVideoImage(vips: VipsApi, { data, width, height }: ImageData, handles: Set<VipsImage>) {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  const rgba = vips.Image.newFromMemory(bytes, width, height, 4, "uchar")
  handles.add(rgba)
  const rgb = rgba.extractBand(0, { n: 3 })
  handles.add(rgb)
  return rgb.copy({ interpretation: "srgb" })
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

// 用 mediabunny 读取视频首帧像素和时长。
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
    const frame = await new CanvasSink(track, { alpha: false }).getCanvas(timestamp)
    if (!frame) {
      throw new Error("frame")
    }

    return {
      pixels: readFramePixels(frame.canvas),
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
    const { heicTo } = await import("heic-to/next")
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
async function createUploadDerived(file: File): Promise<UploadDerived> {
  const handles = new Set<VipsImage>()

  try {
    const [exif, source] = await Promise.all([
      readUploadExif(file),
      toVipsInput(file),
    ])
    const vips = await getVips()
    const image = "pixels" in source
      ? createVideoImage(vips, source.pixels, handles)
      : vips.Image.newFromBuffer(source.bytes)
    handles.add(image)
    const rotated = image.autorot()
    handles.add(rotated)
    const preview = resizeOutside(rotated, 1440)
    handles.add(preview)
    const thumbnail = resizeOutside(preview, 300)
    handles.add(thumbnail)

    const previewBlob = toBlob(preview.jpegsaveBuffer({ Q: 80 }), "image/jpeg")
    const thumbnailBlob = toBlob(thumbnail.webpsaveBuffer({ Q: 90 }), "image/webp")
    const hash1 = createHash1(preview, handles)

    return {
      preview: previewBlob,
      thumbnail: thumbnailBlob,
      hash1,
      exif: withDuration(exif, source.duration),
      width: rotated.width,
      height: rotated.height,
    }
  } finally {
    for (const handle of handles) {
      handle.delete()
    }
  }
}

// 返回派生图或解码错误，由页面管理 Worker 的生命周期。
globalThis.onmessage = async ({ data }: MessageEvent<File>) => {
  let result: UploadDerivedResult
  try {
    result = await createUploadDerived(data)
  } catch (error) {
    result = { error: error instanceof Error ? error.message : String(error) }
  }
  globalThis.postMessage(result)
}
