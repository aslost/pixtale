import { app, media } from '@/server/server'
import { runScheduled } from '@/server/task'
import { createSetupResponse, getDeploySource, getMissingSecrets, type SetupEnv } from '@/server/lib/setup'

// 这个模块是 Cloudflare Worker 入口：API 和媒体请求走 Hono，页面请求走 vinext。

const ISOLATION_HEADERS: [string, string][] = [
  ['Cross-Origin-Opener-Policy', 'same-origin'],
  ['Cross-Origin-Embedder-Policy', 'credentialless'],
  ['Cross-Origin-Resource-Policy', 'same-origin'],
]

// wasm-vips pthread 需要页面处于跨源隔离，否则 postMessage SharedArrayBuffer 会失败。
function withIsolationHeaders(response: Response) {
  const headers = new Headers(response.headers)

  for (const [key, value] of ISOLATION_HEADERS) {
    headers.set(key, value)
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export default {
  // 按路径分流 HTTP 请求，并给响应补上跨源隔离头。
  async fetch(request: Request, env: SetupEnv, ctx: unknown) {
    const { pathname, search } = new URL(request.url)
    const isApi = pathname === '/api' || pathname.startsWith('/api/')
    const isMedia = pathname === '/media' || pathname.startsWith('/media/')

    const missingSecrets = getMissingSecrets(env)

    // 密钥未配齐时不进入应用，防止初始化被标记完成却没有创建管理员。
    if (missingSecrets.length) {
      return withIsolationHeaders(createSetupResponse(request, missingSecrets, getDeploySource(env, 'cloudflare'), isApi))
    }

    if (!isApi && !isMedia) {
      const { default: handler } = await import('vinext/server/fetch-handler')
      return withIsolationHeaders(await handler.fetch(request, env, ctx))
    }

    // 保留原路由去掉末尾斜杠的重定向，并保留查询参数。
    if (pathname.endsWith('/')) {
      return withIsolationHeaders(new Response(null, {
        status: 308,
        headers: { Location: pathname.replace(/\/+$/, '') + search },
      }))
    }

    const { method } = request

    // Hono 会用 GET 处理 HEAD，并省略响应体。
    if (method === 'GET' || method === 'HEAD' || (isApi && (method === 'POST' || method === 'OPTIONS'))) {
      return withIsolationHeaders(await (isApi ? app : media).fetch(request))
    }

    // 保留原路由自动生成的媒体 OPTIONS 响应和方法限制。
    if (method === 'OPTIONS') {
      return withIsolationHeaders(new Response(null, {
        status: 204,
        headers: { Allow: 'GET, HEAD, OPTIONS' },
      }))
    }

    const status = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? 405 : 400
    return withIsolationHeaders(new Response(null, { status }))
  },

  // 每 10 分钟清理过期数据，并刷新 Cloudflare 概况缓存。
  async scheduled(_controller: unknown, env: SetupEnv): Promise<void> {
    // 密钥未配齐时数据库尚未初始化，跳过任务。
    if (getMissingSecrets(env).length) {
      return
    }

    await runScheduled()
  },
}
