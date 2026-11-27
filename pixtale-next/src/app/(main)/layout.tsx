import { cookies } from "next/headers"
import { NextIntlClientProvider } from "next-intl"
import { getMessages } from "next-intl/server"

import { Provider } from "@/app/(main)/provider"
import { isEdgeRuntime } from "@/server/const/runtime"
import { getProxyUser } from "@/server/lib/proxy-user"
import { userService } from "@/server/service/user-service"
import { settingService } from "@/server/service/setting-service"

const SIDEBAR_COOKIE_NAME = "sidebar_state"

interface MainLayoutProps {
  children: React.ReactNode
}

// 主体布局：注入全部文案与业务 Provider。
export default async function MainLayout({ children }: MainLayoutProps) {
  // 读取缓存版本，必要时先完成 D1 初始化。
  let setting = await settingService.getCache()
  if (isEdgeRuntime()) {
    const { initService } = await import("@/server/service/init-service")
    setting = (await initService.initEdge(setting?.schema_version)) ?? setting
  }
  const { title, listStyle } = setting ?? await settingService.get()

  const cookieStore = await cookies()
  const defaultSidebarOpen = cookieStore.get(SIDEBAR_COOKIE_NAME)?.value !== "false"
  const proxyUser = await getProxyUser()
  const userInfo = proxyUser ? await userService.getById(proxyUser.userId) : null
  const messages = await getMessages()

  return (
    <NextIntlClientProvider messages={messages}>
      <Provider
        defaultSidebarOpen={defaultSidebarOpen}
        initialUserInfo={userInfo}
        title={title}
        listStyle={listStyle}
      >
        {children}
      </Provider>
    </NextIntlClientProvider>
  )
}
