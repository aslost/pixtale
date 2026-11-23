import { post, type RequestConfig } from "./request";

// 设置请求：读取服务端运行时。

export type ServerRuntime = "edge" | "nodejs";

type RuntimeResult = {
  runtime: ServerRuntime;
};

/** 读取当前服务端运行时。 */
export function getRuntime(config?: RequestConfig): Promise<ServerRuntime> {
  return post<RuntimeResult>("/api/setting/runtime", {}, config).then(
    (result) => result.runtime,
  );
}
