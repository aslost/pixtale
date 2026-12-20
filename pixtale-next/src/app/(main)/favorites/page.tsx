"use client"

import { PhotoGallery } from "@/components/photo/photo-gallery"
import { useFavoriteContext } from "./provider"

// 使用收藏页预取的数据初始化图库，分页和日期统计只查询收藏内容。
export default function Page() {
  const { initialPhotos } = useFavoriteContext()

  return <PhotoGallery initialPhotos={initialPhotos} view="favorites" />
}
