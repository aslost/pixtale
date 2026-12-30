import { resolveLocale } from '@/lib/locale'

// 这个模块检查必需的密钥，未配齐时按部署来源返回配置提示，避免在缺少管理员信息时完成初始化。

const REQUIRED_SECRETS = ['JWT_SECRET', 'ADMIN', 'PASSWORD'] as const

type SecretName = (typeof REQUIRED_SECRETS)[number]
// cloudflare 为一键部署或命令行部署，github 为 GitHub Actions，docker 为容器，node 为直接运行。
type DeploySource = 'cloudflare' | 'github' | 'docker' | 'node'
type SetupEnv = Record<string, string | undefined>

interface Guide {
  steps: string[]
  note: string
}

interface SetupMessages {
  lang: string
  title: string
  description: string
  secrets: Record<SecretName, string>
  guides: Record<DeploySource, Guide>
  retry: string
  api: string
}

const MESSAGES: Record<'zh' | 'en', SetupMessages> = {
  zh: {
    lang: 'zh-CN',
    title: '还差一步，请配置密钥',
    description: '添加以下密钥后即可开始使用',
    secrets: { JWT_SECRET: '登录签名密钥，使用长随机字符串', ADMIN: '管理员用户名', PASSWORD: '管理员密码' },
    guides: {
      cloudflare: {
        steps: [
          '在 Cloudflare 控制台打开此 Worker',
          '进入<b>设置 → 变量和密钥</b>，类型选择<b>密钥</b>',
          '添加以上各项并部署',
        ],
        note: '不要填到「构建」下的变量中，运行时无法读取。',
      },
      github: {
        steps: [
          '打开用于部署的 GitHub 仓库',
          '进入<b>Settings → Secrets and variables → Actions</b>，添加或修改以上各项',
          '在<b>Actions</b>中重新运行 Cloudflare 部署工作流',
        ],
        note: '不要只在 Cloudflare 控制台修改，下次部署会被 GitHub 中的值覆盖。',
      },
      docker: {
        steps: [
          '在<b>docker run</b>的<b>--env</b>参数或 Compose 的<b>environment</b>中添加以上各项',
          '确认<b>/app/data</b>已挂载到宿主机，避免数据丢失',
          '删除并重新创建容器',
        ],
        note: '仅重启容器不会读取新的环境变量。',
      },
      node: {
        steps: ['在运行环境或<b>.env</b>文件中添加以上各项', '重新启动服务'],
        note: '环境变量在服务启动时读取。',
      },
    },
    retry: '重新检查',
    api: '请先配置密钥：',
  },
  en: {
    lang: 'en',
    title: 'One more step: add your secrets',
    description: 'Add the following secrets to get started',
    secrets: { JWT_SECRET: 'Login signing key, a long random string', ADMIN: 'Administrator username', PASSWORD: 'Administrator password' },
    guides: {
      cloudflare: {
        steps: [
          'Open this Worker in the Cloudflare dashboard',
          'Go to <b>Settings → Variables and Secrets</b> and choose the <b>Secret</b> type',
          'Add the items above and deploy',
        ],
        note: 'Do not add them to the Build variables, which are unavailable at runtime.',
      },
      github: {
        steps: [
          'Open the GitHub repository you deploy from',
          'Go to <b>Settings → Secrets and variables → Actions</b> and add or update the items above',
          'Rerun the Cloudflare deployment workflow under <b>Actions</b>',
        ],
        note: 'Changes made only in the Cloudflare dashboard are overwritten by the GitHub values on the next deployment.',
      },
      docker: {
        steps: [
          'Add the items above with <b>--env</b> in <b>docker run</b>, or under <b>environment</b> in Compose',
          'Make sure <b>/app/data</b> is mounted from the host so your data is kept',
          'Remove and recreate the container',
        ],
        note: 'Restarting the container alone does not load new environment variables.',
      },
      node: {
        steps: ['Add the items above to the environment or the <b>.env</b> file', 'Restart the server'],
        note: 'Environment variables are read when the server starts.',
      },
    },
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
function getMissingSecrets(env: SetupEnv): SecretName[] {
  return REQUIRED_SECRETS.filter((name) => !env[name]?.trim())
}

// 读取部署来源，缺失或无法识别时使用当前运行时的默认来源。
function getDeploySource(env: SetupEnv, fallback: DeploySource): DeploySource {
  const source = env.DEPLOY_SOURCE
  return source && Object.hasOwn(MESSAGES.zh.guides, source) ? source as DeploySource : fallback
}

// 按请求语言和部署来源生成配置提示：接口返回 JSON，页面返回与登录页风格一致的 HTML。
function createSetupResponse(request: Request, missing: SecretName[], source: DeploySource, isApi: boolean): Response {
  const messages = MESSAGES[resolveLocale(request.headers.get('accept-language'))]
  const guide = messages.guides[source]
  const headers = { 'Cache-Control': 'no-store' }

  if (isApi) {
    return Response.json({ code: 503, message: messages.api + missing.join(', ') }, { status: 503, headers })
  }

  // 与根布局一致：仅显式 light 时启用浅色，其余默认深色。
  const isLight = /(?:^|;\s*)theme=light(?:;|$)/.test(request.headers.get('cookie') ?? '')
  const secrets = missing.map((name) => `<li><code>${name}</code><span>${messages.secrets[name]}</span></li>`).join('')
  const steps = guide.steps.map((step) => `<li>${step}</li>`).join('')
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
<p class="note">${guide.note}</p>
<a class="retry" href="">${messages.retry}</a>
</main>
</body>
</html>`

  return new Response(html, {
    status: 503,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  })
}

export { createSetupResponse, getDeploySource, getMissingSecrets }
export type { SetupEnv }
