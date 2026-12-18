import { cookies } from "next/headers"
import { ALBUM_SORT_COOKIE, parseAlbumSort } from "@/server/enums/album-enum"
import { AlbumProvider } from "./provider"
import { getProxyUser } from "@/server/lib/proxy-user"
import { albumService } from "@/server/service/album-service"

interface AlbumLayoutProps {
  children: React.ReactNode
}

// 服务端查询全部相册，并提供给 /album 页面初始化列表。
export default async function AlbumLayout({ children }: AlbumLayoutProps) {
  const proxyUser = await getProxyUser()

  if (!proxyUser) {
    return null
  }

  const sort = parseAlbumSort((await cookies()).get(ALBUM_SORT_COOKIE)?.value)
  const data = await albumService.list(sort, proxyUser.userId)

  return (
    <AlbumProvider initialAlbums={data} sort={sort}>
      {children}
    </AlbumProvider>
  )
}
