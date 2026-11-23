import cron from 'node-cron';
import { storageService } from '@/server/service/storage-service';

// 这个模块用 node-cron 定时清理过期的直传临时文件。

// 清理超过一小时的直传临时记录。
async function runClearExpiredStorageTmp(): Promise<void> {
  await storageService.clearExpiredTmp();
}

// 每 10 分钟执行一次直传临时文件清理。
function clearExpiredStorageTmpTask() {
  cron.schedule('*/10 * * * *', () => {
    void runClearExpiredStorageTmp().catch((err) => {
      console.error('[task] clearExpiredStorageTmp 失败', err);
    });
  });
}

export { clearExpiredStorageTmpTask, runClearExpiredStorageTmp };
