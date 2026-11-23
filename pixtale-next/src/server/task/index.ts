import { clearExpiredCacheTask, runClearExpiredCache } from '@/server/task/cache-task';
import { clearExpiredPhotoTask, runClearExpiredPhoto } from '@/server/task/photo-task';
import { clearExpiredStorageTmpTask, runClearExpiredStorageTmp } from '@/server/task/storage-task';
import { runRefreshCloudflareCache } from '@/server/task/worker-task';

// 这个模块启动服务端定时任务。

const globalForTask = globalThis as typeof globalThis & { __albumTasksStarted?: boolean };

// 注册并启动全部定时任务，开发热更新时只启动一次。
function startTasks() {
  if (globalForTask.__albumTasksStarted) {
    return;
  }

  globalForTask.__albumTasksStarted = true;
  clearExpiredPhotoTask();
  clearExpiredCacheTask();
  clearExpiredStorageTmpTask();
}

// Edge 每 10 分钟执行一次：清理过期回收站、过期缓存和直传临时文件，并刷新 Cloudflare 概况缓存。
async function runScheduled(): Promise<void> {
  await runRefreshCloudflareCache();
  await runClearExpiredCache();
  await runClearExpiredStorageTmp();
  await runClearExpiredPhoto();
}

export { runScheduled, startTasks };
