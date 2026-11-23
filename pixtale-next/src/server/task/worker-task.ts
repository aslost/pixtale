import { refreshCloudflareCache } from '@/server/lib/system/worker';

// 这个模块在定时任务里刷新 Cloudflare 概况缓存。

// 重新请求 D1 占用和 Worker 指标，并覆盖 KV 中的缓存。
async function runRefreshCloudflareCache(): Promise<void> {
  await refreshCloudflareCache();
}

export { runRefreshCloudflareCache };
