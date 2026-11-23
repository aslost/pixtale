import { isEdgeRuntime } from "@/server/const/runtime"

// 这个模块按运行时选择派生图实现：Edge 用 wasm-vips，Node 用 sharp。

// 从图片文件路径生成派生图和宽高。
export async function processPhotoImages(filePath: string) {
  if (isEdgeRuntime()) {
    const { processPhotoImagesWithVips } = await import("@/server/lib/photo-process-vips")
    return processPhotoImagesWithVips(filePath)
  }

  const { processPhotoImagesWithSharp } = await import("@/server/lib/photo-process-sharp")
  return processPhotoImagesWithSharp(filePath)
}
