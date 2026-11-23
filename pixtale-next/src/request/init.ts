import { http } from "@/request/request";

// 这个模块封装数据库初始化接口请求。

// 使用 JWT 密钥初始化数据库。
export function init(secret: string) {
  return http.get<void>(`/init/${encodeURIComponent(secret)}`);
}
