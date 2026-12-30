import { getNodeSetupResponse } from '@/server/lib/setup-node'
import { app } from '@/server/server'

export const runtime = 'nodejs'

// 密钥未配齐时返回配置提示，否则交给 Hono 处理。
const handler = async (req: Request) => await getNodeSetupResponse(req, true) ?? app.fetch(req)

export const GET = handler
export const POST = handler
export const OPTIONS = handler;
