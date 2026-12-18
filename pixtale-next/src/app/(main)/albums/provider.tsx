"use client"

import { createContext, useContext } from "react"

import type { AlbumSort } from "@/server/enums/album-enum"
import { type AlbumVo } from "@/server/entity/vo/album"

interface AlbumContextValue {
  // sort 对应服务端本次查询使用的排序方式。
  sort: AlbumSort
  // initialAlbums 保存服务端查询到的全部相册。
  initialAlbums: AlbumVo[]
}

interface AlbumProviderProps extends AlbumContextValue {
  // children 是 /album 路由下的页面内容。
  children: React.ReactNode
}

const AlbumContext = createContext<AlbumContextValue | null>(null)

// 读取相册路由下服务端预取的相册数据。
function useAlbumContext() {
  const context = useContext(AlbumContext)

  if (!context) {
    throw new Error("useAlbumContext must be used within AlbumProvider.")
  }

  return context
}

// 给相册路由下的客户端组件提供服务端预取相册。
function AlbumProvider({ children, initialAlbums, sort }: AlbumProviderProps) {
  return (
    <AlbumContext.Provider value={{ initialAlbums, sort }}>
      {children}
    </AlbumContext.Provider>
  )
}

export { AlbumProvider, useAlbumContext }
