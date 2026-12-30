import { resolveLocale } from '@/lib/locale'

// 这个模块检查 Worker 必需的密钥，未配齐时返回配置提示，避免在缺少管理员信息时完成初始化。

const REQUIRED_SECRETS = ['JWT_SECRET', 'ADMIN', 'PASSWORD'] as const

type SecretName = (typeof REQUIRED_SECRETS)[number]
type SecretEnv = Partial<Record<SecretName, string>>

const MESSAGES = {
  zh: {
    lang: 'zh-CN',
    title: '还差一步，请配置密钥',
    description: '添加以下密钥后即可开始使用',
    secrets: { JWT_SECRET: '登录签名密钥，使用长随机字符串', ADMIN: '管理员用户名', PASSWORD: '管理员密码' },
    steps: [
      '在 Cloudflare 控制台打开此 Worker',
      '进入<b>设置 → 变量和密钥</b>，类型选择<b>密钥</b>',
      '添加以上各项并部署',
    ],
    note: '不要填到「构建」下的变量中，运行时无法读取。',
    retry: '重新检查',
    api: '请先配置密钥：',
  },
  en: {
    lang: 'en',
    title: 'One more step: add your secrets',
    description: 'Add the following secrets to get started',
    secrets: { JWT_SECRET: 'Login signing key, a long random string', ADMIN: 'Administrator username', PASSWORD: 'Administrator password' },
    steps: [
      'Open this Worker in the Cloudflare dashboard',
      'Go to <b>Settings → Variables and Secrets</b> and choose the <b>Secret</b> type',
      'Add the items above and deploy',
    ],
    note: 'Do not add them to the Build variables, which are unavailable at runtime.',
    retry: 'Check again',
    api: 'Missing secrets: ',
  },
}

// 此时应用尚未初始化，无法复用 React 组件，颜色、圆角和字体取自 globals.css 与登录页。
const STYLE = `
@font-face { font-family: "Bahamas Bold"; src: url("/assets/fonts/BAHAMASB.woff") format("woff"); font-display: swap; font-weight: 700; }
:root { color-scheme: light; --page: #fff; --glow: none; --foreground: oklch(0.145 0 0); --card: oklch(1 0 0); --ring: oklch(0.145 0 0 / 10%); --primary: oklch(0.205 0 0); --primary-foreground: oklch(0.985 0 0); --muted: oklch(0.97 0 0); --muted-foreground: oklch(0.556 0 0); --border: oklch(0.922 0 0); --radius: 0.425rem; }
.dark { color-scheme: dark; --page: #000; --glow: radial-gradient(ellipse 50% 100% at 10% 0%, rgba(226, 232, 240, 0.15), transparent 65%); --foreground: oklch(0.985 0 0); --card: oklch(0.205 0 0); --ring: oklch(0.985 0 0 / 10%); --primary: oklch(0.922 0 0); --primary-foreground: oklch(0.205 0 0); --muted: oklch(0.269 0 0); --muted-foreground: oklch(0.708 0 0); --border: oklch(1 0 0 / 10%); }
* { box-sizing: border-box; margin: 0; }
body { display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 1.5rem; background: var(--glow) var(--page); color: var(--foreground); font: 14px/1.5 Geist, ui-sans-serif, system-ui, sans-serif; }
main { width: 100%; max-width: 24rem; padding: 1.25rem; border-radius: calc(var(--radius) * 1.4); background: var(--card); box-shadow: 0 0 0 1px var(--ring), 0 1px 3px rgb(0 0 0 / 0.1); }
header { text-align: center; }
header img { display: block; width: 2.75rem; height: 2.75rem; margin: 0 auto 0.5rem; }
.brand { font: 700 1.5rem/1.375 "Bahamas Bold", sans-serif; }
h1 { margin-top: 1rem; font-size: 1rem; font-weight: 500; }
p, .secrets span, .steps { color: var(--muted-foreground); }
ul, ol { padding: 0; list-style: none; }
.secrets { margin-top: 1.25rem; border: 1px solid var(--border); border-radius: var(--radius); }
.secrets li { padding: 0.625rem 0.75rem; }
.secrets li + li { border-top: 1px solid var(--border); }
.secrets code { display: block; font: 500 13px/1.5 Consolas, Monaco, monospace; }
.secrets span, .note { font-size: 12px; }
.steps { margin-top: 1.25rem; counter-reset: step; }
.steps li { position: relative; padding-left: 1.875rem; counter-increment: step; }
.steps li + li { margin-top: 0.625rem; }
.steps li::before { content: counter(step); position: absolute; left: 0; top: 0.0625rem; width: 1.25rem; height: 1.25rem; border-radius: 50%; background: var(--muted); color: var(--foreground); font-size: 11px; line-height: 1.25rem; text-align: center; }
.steps b { color: var(--foreground); font-weight: 500; }
.note { margin-top: 1rem; }
.retry { display: block; margin-top: 1.25rem; padding: 0.375rem; border-radius: var(--radius); background: var(--primary); color: var(--primary-foreground); font-weight: 500; text-align: center; text-decoration: none; }
.retry:hover { opacity: 0.8; }
.retry:focus-visible { outline: 3px solid var(--muted-foreground); outline-offset: 2px; }
`

// 返回尚未配置或内容为空的密钥名称。
function getMissingSecrets(env: SecretEnv): SecretName[] {
  return REQUIRED_SECRETS.filter((name) => !env[name]?.trim())
}

// 按请求语言生成配置提示：接口返回 JSON，页面返回与登录页风格一致的 HTML。
function createSetupResponse(request: Request, missing: SecretName[], isApi: boolean): Response {
  const messages = MESSAGES[resolveLocale(request.headers.get('accept-language'))]
  const headers = { 'Cache-Control': 'no-store' }

  if (isApi) {
    return Response.json({ code: 503, message: messages.api + missing.join(', ') }, { status: 503, headers })
  }

  // 与根布局一致：仅显式 light 时启用浅色，其余默认深色。
  const isLight = /(?:^|;\s*)theme=light(?:;|$)/.test(request.headers.get('cookie') ?? '')
  const secrets = missing.map((name) => `<li><code>${name}</code><span>${messages.secrets[name]}</span></li>`).join('')
  const steps = messages.steps.map((step) => `<li>${step}</li>`).join('')
  const html = `<!doctype html>
<html lang="${messages.lang}" class="${isLight ? 'light' : 'dark'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${messages.title} - Pixtale</title>
<link rel="icon" href="/assets/favicon.ico">
<style>${STYLE}</style>
</head>
<body>
<main>
<header>
<img src="/assets/logo.svg" alt="">
<div class="brand">Pixtale</div>
<h1>${messages.title}</h1>
<p>${messages.description}</p>
</header>
<ul class="secrets">${secrets}</ul>
<ol class="steps">${steps}</ol>
<p class="note">${messages.note}</p>
<a class="retry" href="">${messages.retry}</a>
</main>
</body>
</html>`

  return new Response(html, {
    status: 503,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  })
}

export { createSetupResponse, getMissingSecrets }
export type { SecretEnv }
