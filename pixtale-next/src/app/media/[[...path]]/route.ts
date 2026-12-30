import { getNodeSetupResponse } from '@/server/lib/setup-node'
import { media } from '@/server/server'

export const runtime = 'nodejs'

// 密钥未配齐时返回配置提示，否则读取媒体。
const handler = async (req: Request) => await getNodeSetupResponse(req, false) ?? media.fetch(req)

export const GET = handler
