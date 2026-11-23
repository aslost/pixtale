import { and, eq, isNotNull, lte } from 'drizzle-orm'
import { cacheTab } from '@/server/entity/cache'
import { orm } from '@/server/infra/db'
import { isEdgeRuntime } from '@/server/const/runtime'

// 这个模块封装缓存读写。Node 用数据库表，Edge 用 KV；锁始终走数据库。

type CacheSetOptions = {
  // ttl 缓存过期时间，单位秒。
  ttl?: number
}

type CacheStore = {
  set(key: string, data: unknown, options?: CacheSetOptions): Promise<void>
  get<T>(key: string): Promise<T | null>
  delete(key: string): Promise<void>
  clearExpired(): Promise<void>
}

// 读取 Edge 上的 KV 绑定。
async function getKv() {
  const { env } = await import('cloudflare:workers')
  return env.KV
}

const dbCache: CacheStore = {

  // 写入缓存，同 key 则覆盖。
  async set(key: string, data: unknown, options?: CacheSetOptions): Promise<void> {
    const value = JSON.stringify(data)
    const expireTime = options?.ttl
      ? Math.floor(Date.now() / 1000) + options.ttl
      : null

    await orm.insert(cacheTab).values({
      key,
      value,
      expireTime,
    }).onConflictDoUpdate({
      target: cacheTab.key,
      set: {
        value,
        expireTime,
      },
    })
  },

  // 读取缓存，过期则删除并返回 null。
  async get<T>(key: string): Promise<T | null> {
    const [row] = await orm
      .select()
      .from(cacheTab)
      .where(eq(cacheTab.key, key))
      .limit(1)

    if (!row) {
      return null
    }

    if (row.expireTime != null && row.expireTime <= Math.floor(Date.now() / 1000)) {
      await dbCache.delete(key)
      return null
    }

    return JSON.parse(row.value) as T
  },

  // 删除缓存。
  async delete(key: string): Promise<void> {
    await orm.delete(cacheTab).where(eq(cacheTab.key, key))
  },

  // 删除所有已过期的缓存。
  async clearExpired(): Promise<void> {
    const now = Math.floor(Date.now() / 1000)

    await orm.delete(cacheTab).where(and(
      isNotNull(cacheTab.expireTime),
      lte(cacheTab.expireTime, now),
    ))
  },
}

const kvCache: CacheStore = {

  // 写入 KV，ttl 不足 60 秒时按 KV 下限写入。
  async set(key: string, data: unknown, options?: CacheSetOptions): Promise<void> {
    const kv = await getKv()
    const value = JSON.stringify(data)

    if (options?.ttl) {
      await kv.put(key, value, { expirationTtl: Math.max(60, options.ttl) })
      return
    }

    await kv.put(key, value)
  },

  // 从 KV 读取并反序列化，不存在则返回 null。
  async get<T>(key: string): Promise<T | null> {
    const kv = await getKv()
    const value = await kv.get(key)

    if (value == null) {
      return null
    }

    return JSON.parse(value) as T
  },

  // 删除 KV 中的指定 key。
  async delete(key: string): Promise<void> {
    const kv = await getKv()
    await kv.delete(key)
  },

  // KV 按 expirationTtl 自动过期，无需扫描清理。
  async clearExpired(): Promise<void> {},
}

// 普通缓存：Edge 用 KV，本地用数据库。
function dataCache(): CacheStore {
  return isEdgeRuntime() ? kvCache : dbCache
}

const cache = {

  // 写入缓存。
  async set(key: string, data: unknown, options?: CacheSetOptions): Promise<void> {
    return dataCache().set(key, data, options)
  },

  // 读取缓存。
  async get<T>(key: string): Promise<T | null> {
    return dataCache().get<T>(key)
  },

  // 删除缓存。
  async delete(key: string): Promise<void> {
    return dataCache().delete(key)
  },

  // 每秒检查一次数据库锁，等待超过 1000 次则抛错，否则写入锁标记。
  async lock(key: string): Promise<void> {
    let attempts = 0
    while (await dbCache.get<string>(key) !== null) {
      attempts += 1
      if (attempts > 1000) {
        throw new Error('Cache lock wait exceeded 1000 attempts')
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 1000))
    }

    await dbCache.set(key, 'LOCK', { ttl: 600 })
  },

  // 删除指定 key，释放数据库锁。
  async unlock(key: string): Promise<void> {
    await dbCache.delete(key)
  },

  // 删除所有已过期的缓存。
  async clearExpired(): Promise<void> {
    await dbCache.clearExpired()
  },
}

export { cache, type CacheSetOptions }
