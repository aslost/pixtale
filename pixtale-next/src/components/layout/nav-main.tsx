"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect } from "react"
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { usePhotoStore } from "@/store/photo-store"

export function NavMain({
  items,
  label,
  pendingUrl,
  onSelect,
}: {
  items: {
    title: string
    url: string
    icon?: React.ReactNode
    isActive?: boolean
  }[]
  label?: string
  pendingUrl: string | null
  onSelect: (url: string) => void
}) {
  const pathname = usePathname()
  const setPageLoading = usePhotoStore((state) => state.setPageLoading)
  const { isMobile, setOpenMobile } = useSidebar() // isMobile 为真时，点击菜单立刻收起侧栏。
  // activePath 在路由完成前使用刚点击的地址，让菜单先呈现选中。
  const activePath = pendingUrl ?? pathname

  useEffect(() => {
    // 菜单路由切换完成后恢复照片图片加载。
    setPageLoading(false)
  }, [pathname, setPageLoading])

  // 判断当前高亮路径是否命中菜单 URL。
  function isUrlMatched(url: string) {
    return activePath === url || activePath.startsWith(`${url}/`)
  }

  return (
    <SidebarGroup>
      {label && <SidebarGroupLabel className="pointer-events-none">{label}</SidebarGroupLabel>}
      <SidebarMenu>
        {items.map((item) => (
          <SidebarMenuItem key={item.title} className="mb-1">
            <SidebarMenuButton asChild isActive={isUrlMatched(item.url)} tooltip={item.title}>
              <Link
                href={item.url}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
                    return
                  }
                  event.preventDefault()
                  if (isMobile) {
                    setOpenMobile(false)
                  }
                  // 路由仍在切换时允许点击当前旧页面，取消待处理的切换。
                  if (pathname === item.url && !pendingUrl) {
                    return
                  }
                  // 先记下选中项并暂停旧页面的图片请求，路由请求在选中绘制后发出。
                  onSelect(item.url)
                  setPageLoading(true)
                }}
              >
                {item.icon}
                <span >{item.title}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  )
}
