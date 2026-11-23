// 这个模块在 vinext/Workers 打包时替换 sharp、exiftool 等 Node 原生依赖。

// 被误导入时给出明确错误，避免 workerd 加载 Node-API addon。
function unavailable(): never {
  throw new Error('Node native module is not available on Cloudflare Workers')
}

const stub: () => never = new Proxy(function nodeStub() {
  return unavailable()
}, {
  get(_target, prop) {
    if (prop === 'then') {
      return undefined
    }

    if (prop === '__esModule') {
      return true
    }

    if (prop === 'default') {
      return stub
    }

    return unavailable
  },
  apply() {
    return unavailable()
  },
  construct() {
    return stub
  },
})

export default stub
export const ExifTool = stub
export const ExifDateTime = stub
export const schedule = unavailable
