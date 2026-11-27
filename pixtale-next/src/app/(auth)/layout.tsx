import { type Metadata } from "next"
import { cache } from "react"
import { NextIntlClientProvider } from "next-intl"
import { getMessages, getTranslations } from "next-intl/server"
import { isEdgeRuntime } from "@/server/const/runtime"
import { settingService } from "@/server/service/setting-service"
import { SettingPublicAlbumEnum } from "@/server/enums/setting-enum"
import { AuthProvider } from "./provider"

// 登录页布局和元数据共用一次设置读取及版本检查。
const getAuthSetting = cache(async () => {
  let setting = await settingService.getCache()
  if (isEdgeRuntime()) {
    const { initService } = await import("@/server/service/init-service")
    setting = (await initService.initEdge(setting?.schema_version)) ?? setting
  }
  return setting ?? await settingService.get()
})

// 根据当前语言生成登录侧元数据。
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("login")
  const { title } = await getAuthSetting()

  return {
    title: t("metaTitle", { appName: title }),
    description: t("metaDescription"),
    robots: {
      index: false,
      follow: false,
    },
  }
}

interface AuthLayoutProps {
  children: React.ReactNode
}

// 登录侧最简布局：只注入 login 文案。
export default async function AuthLayout({ children }: AuthLayoutProps) {
  const messages = await getMessages()
  const { title, publicAlbum } = await getAuthSetting()

  return (
    <NextIntlClientProvider messages={{ login: messages.login }}>
      <AuthProvider title={title} publicAlbumEnabled={publicAlbum === SettingPublicAlbumEnum.ENABLE}>
        {children}
      </AuthProvider>
    </NextIntlClientProvider>
  )
}
