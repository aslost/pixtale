"use client"

import { PhotoGallery } from "@/components/photo/photo-gallery"
import { usePhotoContext } from "./provider"

// 使用服务端预取的照片初始化图库。
export default function Page() {
  const { initialPhotos } = usePhotoContext()

  return <PhotoGallery initialPhotos={initialPhotos} />
}
