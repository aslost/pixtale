// 这个模块存放全局常量。

const TOKEN_COOKIE_NAME = "token"
const TOKEN_COOKIE_MAX_AGE = 60 * 60 * 24 * 30
const AUTH_CACHE_TTL = 60 * 60 * 24 * 30
const PHOTO_LIST_PAGE_SIZE = 100
const SETTING_KEY = 'system-config'
export const schema_version = 200

export { TOKEN_COOKIE_NAME, TOKEN_COOKIE_MAX_AGE, AUTH_CACHE_TTL, PHOTO_LIST_PAGE_SIZE, SETTING_KEY }
