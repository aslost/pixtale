import { drizzle } from 'drizzle-orm/d1'
import { env } from 'cloudflare:workers'
import { schema } from '@/server/infra/schema'

// 这个模块在 Cloudflare Workers / vinext 下用 D1 提供 Drizzle 连接。

export const db = env.DB
export const orm = drizzle(env.DB, { schema })
