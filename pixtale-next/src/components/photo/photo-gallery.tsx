'use client';
import dynamic from "next/dynamic"
import { AppSidebar } from "@/components/layout/app-sidebar"
import { Button } from "@/components/ui/button"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import {
  SidebarProvider,
  SidebarInset,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { usePhotoList } from "@/hooks/use-photo-list"

import { useCallback, useEffect, useState } from 'react'
import { PhotoMasonry } from "@/components/photo/photo-masonry"
import { PhotoMonthTarget } from "@/components/photo/photo-month-range"
import { PHOTO_LIST_PAGE_SIZE } from "@/server/const/global"
import { PhotoFavoriteEnum } from "@/server/enums/photo-enum"
import { photoFavorite, photoRecycle } from "@/request/photo"
import { albumAddPhoto } from "@/request/album"
import { usePhotoStore } from "@/store/photo-store"
import { Plus } from "lucide-react"
import { PhotoDateDrawer } from "@/components/photo/photo-date-drawer"
import { PhotoMasonrySkeleton } from "@/components/photo/photo-masonry-skeleton"
import { PhotoSearch } from "@/components/photo/photo-search"
import { type PhotoVo } from "@/server/entity/vo/photo"
import { useApp } from "@/app/(main)/provider"
import { useTranslations } from "next-intl"

const AlbumSelectDialog = dynamic(
  () => import("@/components/album/album-select-dialog").then((mod) => mod.AlbumSelectDialog),
  { ssr: false }
)

const PhotoViewer = dynamic(
  () => import("@/components/photo/photo-viewer").then((mod) => mod.PhotoViewer),
  { ssr: false }
)

interface PhotoGalleryProps {
  initialPhotos: PhotoVo[]
  view?: "photos" | "videos" | "favorites"
}

// 照片、视频和收藏共用图库，分页与日期统计沿用当前页面的筛选条件。
export function PhotoGallery({ initialPhotos, view = "photos" }: PhotoGalleryProps) {
  const navigation = useTranslations("layout.navigation")
  const videoOnly = view === "videos"
  const isFavorites = view === "favorites"
  const favoriteFilter = isFavorites ? PhotoFavoriteEnum.YES : undefined
  const { sidebarOpen, setSidebarOpen, refreshAlbums, listStyle } = useApp()
  const {
    photos,
    masonryKey,
    loadMorePhotos,
    refreshPhotoList,
    prependPhotos,
    removePhotos,
  } = usePhotoList({ videoOnly, favorite: favoriteFilter }, PHOTO_LIST_PAGE_SIZE, initialPhotos)
  // 顶部栏挂载后启用虚拟列表，滚动时只更新月份组件。
  const [monthTarget, setMonthTarget] = useState<HTMLDivElement | null>(null)
  const [modelPhotoIndex, setModelPhotoIndex] = useState(0)
  const [showPhotoViewer, setShowPhotoViewer] = useState(false)
  // albumDialogOpen 控制加入相册弹框的打开状态。
  const [albumDialogOpen, setAlbumDialogOpen] = useState(false)
  // albumPhotoIds 保存本次要加入相册的照片 id。
  const [albumPhotoIds, setAlbumPhotoIds] = useState<string[]>([])
  const openUpload = usePhotoStore((state) => state.openUpload)
  const uploadedPhotos = usePhotoStore((state) => state.uploadedPhotos)

  useEffect(() => {
    // 刷新最近页时禁用浏览器滚动恢复，并回到照片列表顶部。
    const previousScrollRestoration = window.history.scrollRestoration

    window.history.scrollRestoration = 'manual'
    window.scrollTo(0, 0)

    return () => {
      window.history.scrollRestoration = previousScrollRestoration
    }
  }, [])

  useEffect(() => {
    // 收藏页只显示已收藏的内容，上传队列留给其他图库页面处理。
    if (isFavorites || !uploadedPhotos.length) {
      return
    }

    const uploaded = usePhotoStore.getState().takeUploadedPhotos()
    const photosToAdd = videoOnly ? uploaded.filter((photo) => photo.type?.toLowerCase().startsWith("video/")) : uploaded

    if (!photosToAdd.length) {
      return
    }

    queueMicrotask(() => {
      prependPhotos(photosToAdd)
    })
  }, [isFavorites, prependPhotos, uploadedPhotos, videoOnly])

  // 打开照片详情 model。
  const openPhoto = useCallback((index: number) => {
    setModelPhotoIndex(index)
    setShowPhotoViewer(true)
  }, [])

  // 关闭照片详情 model。
  function closePhoto() {
    setShowPhotoViewer(false)
  }

  // 根据照片下标切换单张照片收藏状态。
  const changePhotoFavorite = useCallback((index: number, setFavorite: (favorite: boolean) => void) => {
    const photo = photos[index]
    const favorite = photo.favorite === PhotoFavoriteEnum.YES
      ? PhotoFavoriteEnum.NO
      : PhotoFavoriteEnum.YES

    photoFavorite({ photoIds: [photo.photoId], favorite }).then(() => {
      setFavorite(favorite === PhotoFavoriteEnum.YES)
      photo.favorite = favorite
    })
  }, [photos])

  // 批量回收选中的照片。
  const recyclePhotos = useCallback((photoIds: string[]) => {
    photoRecycle({ photoIds }).then(() => {
      removePhotos(photoIds)
    })
  }, [removePhotos])

  // 打开批量加入相册弹框。
  const openAlbumDialog = useCallback((photoIds: string[]) => {
    setAlbumPhotoIds(photoIds)
    setAlbumDialogOpen(true)
  }, [])

  // 选中相册后把照片加入相册。
  function changePhotoAlbum(albumIds: string[]) {
    albumAddPhoto({ albumIds, photoIds: albumPhotoIds }).then(() => {
      void refreshAlbums()
    })
  }

  // 保存当前选择的照片时间范围，并触发列表按拍摄时间筛选。
  function changePhotoTime(range: { startDate: Date, endDate: Date }) {
    refreshPhotoList({
      startTakenTime: range.startDate.toISOString(),
      endTakenTime: range.endDate.toISOString(),
    })
  }

  // 按照片名称或存储名称刷新照片列表。
  function searchPhotos(keyword: string, searchType: "photo" | "storage") {
    refreshPhotoList({
      keyword,
      searchType,
    })
  }

  return (
    <>
      <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen}>
        <AppSidebar />
        <SidebarInset>
          <header
            data-gallery-page-header
            className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between gap-2 bg-background transition-[width,height] ease-linear">
            <div className="flex min-w-0 items-center gap-2 px-4">
              <SidebarTrigger className="-ml-1" />
              <Separator
                orientation="vertical"
                className="mr-2 data-vertical:h-4 data-vertical:self-auto"
              />
              <Breadcrumb>
                <BreadcrumbList>
                  <BreadcrumbItem>
                    <BreadcrumbPage className="flex items-center gap-2">
                      <span>{navigation(view)}</span>
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            </div>
            <div className="fixed right-0 top-0 flex h-12 items-center gap-1 px-3">
              <PhotoMonthTarget ref={setMonthTarget} />
              {!isFavorites && <PhotoSearch videoOnly={videoOnly} onSearch={searchPhotos} />}
              <PhotoDateDrawer favorite={favoriteFilter} videoOnly={videoOnly} onRangeChange={changePhotoTime} />
              {view === "photos" && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={() => openUpload(null)}
                >
                  <Plus />
                </Button>
              )}
            </div>
          </header>
          <div className="px-1">
            {monthTarget ? (
              <PhotoMasonry
                photos={photos}
                monthTarget={monthTarget}
                resetKey={masonryKey}
                sidebarOpen={sidebarOpen}
                listStyle={listStyle}
                onReachBottom={loadMorePhotos}
                onPhotoOpen={openPhoto}
                onPhotoFavorite={changePhotoFavorite}
                onPhotoDelete={recyclePhotos}
                onAlbumOpen={openAlbumDialog}
              />
            ) : (
              <PhotoMasonrySkeleton photos={initialPhotos} listStyle={listStyle} />
            )}
          </div>
        </SidebarInset>
      </SidebarProvider>
      <PhotoViewer
        open={showPhotoViewer}
        index={modelPhotoIndex}
        photos={photos}
        onBack={closePhoto}
        onBrowserBack={closePhoto}
      />
      <AlbumSelectDialog
        open={albumDialogOpen}
        onOpenChange={setAlbumDialogOpen}
        onAlbumSelect={changePhotoAlbum}
      />
    </>
  )
}
