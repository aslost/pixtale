"use client"

import { type ReactElement, type SyntheticEvent, useState } from "react"
import { useTranslations } from "next-intl"
import { useController } from "yet-another-react-lightbox"

import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu"
import { useIsMobile } from "@/hooks/use-mobile"
import { type PhotoVo } from "@/server/entity/vo/photo"
import { usePhotoStore } from "@/store/photo-store"

type PhotoContextMenuProps = Pick<PhotoVo, "photoId" | "downloadUrl"> & {
  children: ReactElement
  video?: boolean
  originalSrc?: string
  onViewOriginal?: () => void
  onOpen?: () => void
}

// 为查看器中当前的图片或视频提供右键和长按菜单。
export function PhotoContextMenu({
  children,
  photoId,
  downloadUrl,
  video,
  originalSrc,
  onViewOriginal,
  onOpen,
}: PhotoContextMenuProps) {
  const t = useTranslations("photos.viewer")
  const isMobile = useIsMobile() // 移动端优先在触点左侧定位。
  // 菜单挂到查看器内部，全屏时仍然可见。
  const { containerRef } = useController()
  // container 保存打开菜单时的查看器挂载节点。
  const [container, setContainer] = useState<HTMLElement | null>(null)
  // 原图已经显示时禁用重复加载。
  const originalLoaded = usePhotoStore((state) => !!originalSrc && state.photoCache.get(photoId) === originalSrc)

  // 打开菜单时读取挂载容器，并结束图片区域的点击手势。
  function handleOpenChange(open: boolean) {
    if (open) {
      setContainer(containerRef.current)
      onOpen?.()
    }
  }

  // 菜单内的手势和按键不交给轮播查看器。
  function stopViewerEvent(event: SyntheticEvent) {
    event.stopPropagation()
  }

  // 交给浏览器管理原文件下载，保留媒体接口返回的文件名。
  function download() {
    if (!downloadUrl) {
      return
    }

    const link = document.createElement("a")
    link.href = downloadUrl
    link.download = ""
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  return (
    <ContextMenu onOpenChange={handleOpenChange}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        container={container}
        side={isMobile ? "left" : "right"}
        onKeyDown={stopViewerEvent}
        onPointerDown={stopViewerEvent}
        onPointerUp={stopViewerEvent}
        onPointerMove={stopViewerEvent}
      >
        {!video && (
          <ContextMenuItem disabled={originalLoaded || !onViewOriginal} onSelect={onViewOriginal}>
            {t("viewOriginal")}
          </ContextMenuItem>
        )}
        <ContextMenuItem disabled={!downloadUrl} onSelect={download}>
          {t(video ? "downloadVideo" : "downloadImage")}
        </ContextMenuItem>
        {!video && originalSrc && (
          <ContextMenuItem asChild>
            <a href={originalSrc} target="_blank" rel="noopener noreferrer">
              {t("newTab")}
            </a>
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}
