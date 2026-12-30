import { userTab } from '@/server/entity/user'
import { orm } from '@/server/infra/db'
import { createSetupResponse, getDeploySource, getMissingSecrets } from '@/server/lib/setup'

// 这个模块为 Docker 和 Node 部署检查密钥，未配齐时返回配置提示。

// 已有用户时不再要求 ADMIN 和 PASSWORD，兼容创建管理员后移除这两项的部署。
async function getNodeSetupResponse(request: Request, isApi: boolean): Promise<Response | null> {
  let missing = getMissingSecrets(process.env)

  if (missing.some((name) => name !== 'JWT_SECRET')) {
    const [user] = await orm.select({ userId: userTab.userId }).from(userTab).limit(1)

    if (user) {
      missing = missing.filter((name) => name === 'JWT_SECRET')
    }
  }

  return missing.length
    ? createSetupResponse(request, missing, getDeploySource(process.env, 'node'), isApi)
    : null
}

export { getNodeSetupResponse }
