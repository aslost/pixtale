import { rgbaToThumbHash } from "thumbhash";
import { getMediaType } from "./media";
import { isHeicFile, readUploadExif } from "./upload-exif";
import type { UploadDerived, UploadDerivedResult } from "./upload-derived";
import vipsScript from "./vips-es6.js?raw";

// 这个模块用 wasm-vips 生成预览图、缩略图和 ThumbHash。HEIC 先用 heic-to 转成 JPEG，视频先用 mediabunny 抽首帧。

interface VipsImage {
  width: number;
  height: number;
  bands: number;
  resize: (scale: number) => VipsImage;
  autorot: () => VipsImage;
  extractBand: (band: number, options: { n: number }) => VipsImage;
  copy: (options: { interpretation: "srgb" }) => VipsImage;
  addalpha: () => VipsImage;
  bandjoin: (bands: VipsImage[]) => VipsImage;
  writeToMemory: () => ArrayBufferLike;
  jpegsaveBuffer: (options: { Q: number }) => Uint8Array;
  webpsaveBuffer: (options: { Q: number }) => Uint8Array;
  delete: () => void;
}

interface VipsApi {
  Cache: { max: number };
  Image: {
    newFromBuffer: (input: Uint8Array) => VipsImage;
    newFromMemory: (input: Uint8Array, width: number, height: number, bands: number, format: "uchar") => VipsImage;
  };
}

type VipsFactory = (options: {
  locateFile: (file: string) => string;
  dynamicLibraries: string[];
  mainScriptUrlOrBlob: string;
}) => Promise<VipsApi>;

let vipsPromise: Promise<VipsApi> | undefined;

/** 加载 wasm-vips 并用 Blob URL 启动其子 Worker。 */
async function initVips() {
  // WebView2 在 Tauri 发布版里加载嵌套 Worker 的本地脚本可能挂起（tauri#15755）。
  const scriptUrl = URL.createObjectURL(new Blob([vipsScript], { type: "text/javascript" }));
  try {
    const { default: Vips } = await import(/* @vite-ignore */ scriptUrl) as { default: VipsFactory };
    const vips = await Vips({
      // Blob URL 无法作为 WASM 文件的基准路径，继续从应用资源目录读取。
      locateFile: (file: string) => `/wasm/${file}`,
      dynamicLibraries: [],
      mainScriptUrlOrBlob: scriptUrl,
    });
    // 文件之间没有可复用的出图操作，关闭缓存以释放对上一张图的引用。
    vips.Cache.max = 0;
    return vips;
  } catch (error) {
    URL.revokeObjectURL(scriptUrl);
    throw error;
  }
}

/** 按 sharp fit:outside + withoutEnlargement 缩放。 */
function resizeOutside(image: VipsImage, max: number) {
  const scale = Math.max(max / image.width, max / image.height);
  return scale >= 1 ? image : image.resize(scale);
}

/** 按 sharp fit:inside 缩放。 */
function resizeInside(image: VipsImage, max: number) {
  const scale = Math.min(max / image.width, max / image.height, 1);
  return scale >= 1 ? image : image.resize(scale);
}

/** 把图像转成 RGBA，供 ThumbHash 使用。 */
function toRgba(image: VipsImage, handles: Set<VipsImage>) {
  if (image.bands === 4) {
    return image;
  }

  if (image.bands === 1) {
    image = image.bandjoin([image, image, image]);
    handles.add(image);
  }

  const rgba = image.addalpha();
  handles.add(rgba);
  return rgba;
}

/** 从缩小后的像素生成 ThumbHash hex。 */
function createHash1(image: VipsImage, handles: Set<VipsImage>) {
  const sized = resizeInside(image, 100);
  handles.add(sized);
  const rgba = toRgba(sized, handles);
  const raw = rgba.writeToMemory();
  const bytes = rgbaToThumbHash(rgba.width, rgba.height, new Uint8Array(raw));
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** 把 wasm 内存拷贝成 Blob，避免底层缓冲被复用。 */
function toBlob(bytes: Uint8Array, type: string) {
  return new Blob([bytes.slice()], { type });
}

/** 读取首帧的 RGBA 像素，交给 wasm-vips 处理。 */
function readFramePixels(canvas: HTMLCanvasElement | OffscreenCanvas) {
  const context = canvas instanceof OffscreenCanvas
    ? canvas.getContext("2d")
    : canvas.getContext("2d");
  if (!context) {
    throw new Error("canvas");
  }

  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/** 导入不透明视频帧，保留 RGB 通道并标记 Canvas 的 sRGB 色彩空间。 */
function createVideoImage(vips: VipsApi, { data, width, height }: ImageData, handles: Set<VipsImage>) {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const rgba = vips.Image.newFromMemory(bytes, width, height, 4, "uchar");
  handles.add(rgba);
  const rgb = rgba.extractBand(0, { n: 3 });
  handles.add(rgb);
  return rgb.copy({ interpretation: "srgb" });
}

/** 把时长写入 EXIF JSON，供后端跳过 FFmpeg 读时长。 */
function withDuration(exif: string | null, duration: number | null) {
  if (duration == null) {
    return exif;
  }

  const data = exif ? JSON.parse(exif) as Record<string, unknown> : {};
  if (data.Duration == null) {
    data.Duration = duration;
  }

  return JSON.stringify(data);
}

/** 用 mediabunny 读取视频首帧像素和时长。 */
async function readVideoCover(file: File) {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await import("mediabunny");
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });

  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) {
      throw new Error("video");
    }

    const [timestamp, duration] = await Promise.all([
      track.getFirstTimestamp(),
      track.computeDurationOrNull(),
    ]);
    const frame = await new CanvasSink(track, { alpha: false }).getCanvas(timestamp);
    if (!frame) {
      throw new Error("frame");
    }

    return {
      pixels: readFramePixels(frame.canvas),
      duration: duration != null && Number.isFinite(duration) ? Math.round(duration) : null,
    };
  } finally {
    input.dispose();
  }
}

/** HEIC 先转 JPEG，视频先抽首帧，再交给 wasm-vips。 */
async function toVipsInput(file: File) {
  if (getMediaType(file).startsWith("video/")) {
    return readVideoCover(file);
  }

  if (isHeicFile(file)) {
    const { heicTo } = await import("heic-to/next");
    const jpeg = await heicTo({
      blob: file,
      type: "image/jpeg",
      quality: 0.95,
    });
    return {
      bytes: new Uint8Array(await jpeg.arrayBuffer()),
      duration: null,
    };
  }

  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    duration: null,
  };
}

/** 生成与网页端相同的预览图、缩略图、ThumbHash 和 EXIF。 */
async function createUploadDerived(file: File): Promise<UploadDerived> {
  const handles = new Set<VipsImage>();

  try {
    const [exif, source] = await Promise.all([
      readUploadExif(file),
      toVipsInput(file),
    ]);
    const vips = await (vipsPromise ??= initVips());
    const image = "pixels" in source
      ? createVideoImage(vips, source.pixels, handles)
      : vips.Image.newFromBuffer(source.bytes);
    handles.add(image);
    const rotated = image.autorot();
    handles.add(rotated);
    const preview = resizeOutside(rotated, 1440);
    handles.add(preview);
    const thumbnail = resizeOutside(preview, 300);
    handles.add(thumbnail);

    return {
      preview: toBlob(preview.jpegsaveBuffer({ Q: 80 }), "image/jpeg"),
      thumbnail: toBlob(thumbnail.webpsaveBuffer({ Q: 90 }), "image/webp"),
      hash1: createHash1(preview, handles),
      exif: withDuration(exif, source.duration),
      width: rotated.width,
      height: rotated.height,
    };
  } finally {
    for (const handle of handles) {
      handle.delete();
    }
  }
}

/** 处理一张原图并把派生数据或失败原因传回页面。 */
globalThis.onmessage = async (event: MessageEvent<File>) => {
  let result: UploadDerivedResult;
  try {
    result = await createUploadDerived(event.data);
  } catch (error) {
    result = { error: error instanceof Error ? error.message : String(error) };
  }
  globalThis.postMessage(result);
};
