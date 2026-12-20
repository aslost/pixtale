import { PhotoGallery } from "@/components/photo/photo-gallery"
import { PHOTO_LIST_PAGE_SIZE } from "@/server/const/global"
import { getProxyUser } from "@/server/lib/proxy-user"
import { photoService } from "@/server/service/photo-service"

// 使用照片接口预取当前用户的视频，后续查询沿用视频筛选条件。
export default async function VideosPage() {
  const proxyUser = await getProxyUser()

  if (!proxyUser) {
    return null
  }

  const data = await photoService.list({ size: PHOTO_LIST_PAGE_SIZE, videoOnly: true }, proxyUser.userId)

  return <PhotoGallery initialPhotos={data.list} view="videos" />
}
