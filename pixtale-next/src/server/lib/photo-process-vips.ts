import { rgbaToThumbHash } from "thumbhash"

// 这个模块在 Edge 运行时用 wasm-vips 生成派生图。

type VipsFactory = typeof import("wasm-vips")
type VipsApi = Awaited<ReturnType<VipsFactory>>
type VipsImage = InstanceType<VipsApi["Image"]>

let vipsPromise: Promise<VipsApi> | null = null

// 解析 wasm-vips 的 CJS/ESM 导出。
function resolveVipsFactory(mod: { default?: VipsFactory } | VipsFactory) {
  return "default" in mod && mod.default ? mod.default : mod as VipsFactory
}

// 懒加载 wasm-vips，避免 Node 路径打进 wasm。
async function getVips() {
  if (!vipsPromise) {
    vipsPromise = resolveVipsFactory(await import("wasm-vips"))()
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

// 把 ThumbHash 字节转成 hex。
function toThumbHash(image: VipsImage) {
  const rgba = toRgba(resizeInside(image, 100))
  const raw = rgba.writeToMemory()
  const bytes = rgbaToThumbHash(rgba.width, rgba.height, new Uint8Array(raw))
  rgba.delete()
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

// 从 wasm-vips 图像生成派生图。
function encodeDerived(image: VipsImage) {
  const rotated = image.autorot()
  const preview = resizeOutside(rotated, 1440)
  const thumbnail = resizeOutside(preview, 300)
  const previewBuffer = Buffer.from(preview.jpegsaveBuffer({ Q: 80 }))
  const thumbnailBuffer = Buffer.from(thumbnail.webpsaveBuffer({ Q: 90 }))
  const thumbHash = toThumbHash(preview)
  const width = rotated.width
  const height = rotated.height

  if (thumbnail !== preview) {
    thumbnail.delete()
  }
  if (preview !== rotated) {
    preview.delete()
  }
  if (rotated !== image) {
    rotated.delete()
  }

  return {
    previewBuffer,
    thumbnailBuffer,
    width,
    height,
    thumbHash,
  }
}

// 从文件路径用 wasm-vips 生成派生图。
export async function processPhotoImagesWithVips(filePath: string) {
  const vips = await getVips()
  const image = vips.Image.newFromFile(filePath)

  try {
    return encodeDerived(image)
  } finally {
    image.delete()
  }
}
