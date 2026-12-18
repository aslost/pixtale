import { cookies } from "next/headers"
import { ALBUM_SORT_COOKIE, parseAlbumSort } from "@/server/enums/album-enum"
import { albumService } from "@/server/service/album-service"
import { PublicAlbumProvider } from "./provider"

interface PublicAlbumLayoutProps {
  // children 是公开相册页面内容。
  children: React.ReactNode
}

// 服务端查询公开相册，并提供给公开相册页面初始化列表。
export default async function PublicAlbumLayout({ children }: PublicAlbumLayoutProps) {
  const sort = parseAlbumSort((await cookies()).get(ALBUM_SORT_COOKIE)?.value)
  const albums = await albumService.publicList(sort)

  return (
    <PublicAlbumProvider initialAlbums={albums}>
      {children}
    </PublicAlbumProvider>
  )
}
