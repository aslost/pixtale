// vinext / workerd 通过 cloudflare:workers 暴露绑定；本地类型在生成 .cloudflare/types 前先用这份声明。

declare module 'cloudflare:workers' {
  import type { AnyD1Database } from 'drizzle-orm/d1'

  export const env: {
    DB: AnyD1Database
    KV: {
      get(key: string): Promise<string | null>
      get(key: string, options: { type: 'arrayBuffer' }): Promise<ArrayBuffer | null>
      put(key: string, value: string | ArrayBuffer | ArrayBufferView, options?: { expirationTtl?: number }): Promise<void>
      delete(key: string): Promise<void>
    }
    JWT_SECRET?: string
    ADMIN?: string
    PASSWORD?: string
    NEXT_PUBLIC_RUNTIME?: string
  }
}
