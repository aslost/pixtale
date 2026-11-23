import cron from 'node-cron';
import { photoService } from '@/server/service/photo-service';

// 这个模块用 node-cron 定时清理过期回收站照片。

// 清理超过保留天数的回收站照片。
async function runClearExpiredPhoto(): Promise<void> {
  await photoService.clearExpired();
}

// 每 10 分钟执行一次过期回收站清理。
function clearExpiredPhotoTask() {
  cron.schedule('*/10 * * * *', () => {
    void runClearExpiredPhoto().catch((err) => {
      console.error('[task] clearExpired 失败', err);
    });
  });
}

export { clearExpiredPhotoTask, runClearExpiredPhoto };
