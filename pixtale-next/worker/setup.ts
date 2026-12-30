// 这个模块检查 Worker 必需的密钥，未配齐时返回配置提示，避免在缺少管理员信息时完成初始化。

const REQUIRED_SECRETS = ['JWT_SECRET', 'ADMIN', 'PASSWORD'] as const

type SecretEnv = Partial<Record<(typeof REQUIRED_SECRETS)[number], string>>

// 返回尚未配置或内容为空的密钥名称。
function getMissingSecrets(env: SecretEnv): string[] {
  return REQUIRED_SECRETS.filter((name) => !env[name]?.trim())
}

// 生成配置提示：接口返回 JSON，页面返回中英文说明。
function createSetupResponse(missing: string[], isApi: boolean): Response {
  const headers = { 'Cache-Control': 'no-store' }

  if (isApi) {
    const message = `请先配置密钥 / Missing secrets: ${missing.join(', ')}`
    return Response.json({ code: 503, message }, { status: 503, headers })
  }

  const items = missing.map((name) => `<li><code>${name}</code></li>`).join('')
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Pixtale</title>
<style>
:root { color-scheme: light dark; }
body { max-width: 40rem; margin: 10vh auto; padding: 0 1.5rem; font: 16px/1.7 system-ui, sans-serif; }
</style>
</head>
<body>
<h1>请先配置密钥</h1>
<p>以下密钥尚未配置：</p>
<ul>${items}</ul>
<p>在 Cloudflare 控制台打开此 Worker 的「设置 → 变量和密钥」，类型选择「密钥」，添加并部署后刷新本页。不要填到「构建」下的变量中。</p>
<hr>
<section lang="en">
<h2>Secrets required</h2>
<p>Add the secrets listed above under Settings → Variables and Secrets for this Worker, using the Secret type. Deploy, then refresh this page. Do not add them to the Build variables.</p>
</section>
</body>
</html>`

  return new Response(html, {
    status: 503,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  })
}

export { createSetupResponse, getMissingSecrets }
export type { SecretEnv }
