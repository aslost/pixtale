import { schema_version } from '@/server/const/global';
import { type Setting } from '@/server/entity/setting';
import { db } from '@/server/infra/db';
import { migrate } from '@/server/infra/migrate';
import { settingService } from '@/server/service/setting-service';
import { storageService } from '@/server/service/storage-service';
import { userService } from '@/server/service/user-service';

// 这个模块按运行时初始化数据库和管理员。

const initService = {

  // Node 启动时初始化 SQLite 并刷新存储和设置缓存。
  async initNode(): Promise<void> {
    await migrate.sqlite(db);
    await storageService.refreshStorageCache();
    await userService.init();
    await settingService.refreshCache();
  },

  // D1 缓存版本为空或不一致时执行初始化。
  async initEdge(version?: number): Promise<Setting | null> {
    if (version === schema_version) {
      return null;
    }

    const { env } = await import('cloudflare:workers');
    await migrate.d1(env.DB);
    await storageService.refreshStorageCache();
    await userService.init();
    return settingService.refreshCache();
  },
};

export { initService };
