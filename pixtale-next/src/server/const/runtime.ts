// 这个模块从 NEXT_PUBLIC_RUNTIME 读取运行时，未设置时默认 nodejs。

type AppRuntime = 'edge' | 'nodejs'

const RUNTIME = resolveRuntime(process.env.NEXT_PUBLIC_RUNTIME)

// 把环境变量规范化为 nodejs 或 edge。
function resolveRuntime(value: string | undefined): AppRuntime {
  return value === 'edge' ? 'edge' : 'nodejs'
}

// 判断当前是否按 Edge 运行。
function isEdgeRuntime() {
  return RUNTIME === 'edge'
}

// 返回当前 API 运行时。
function getRuntime(): AppRuntime {
  return RUNTIME
}

export { getRuntime, isEdgeRuntime }
export type { AppRuntime }
