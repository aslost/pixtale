import BizError from '@/server/error/biz-error';
import { db } from '@/server/infra/db';
import { migrate } from '@/server/infra/migrate';
import { storageService } from '@/server/service/storage-service';
import { userService } from '@/server/service/user-service';

// 这个模块按运行时初始化数据库和管理员。

const initService = {

  // 本地 SQLite 建表并初始化管理员。
  async initNode(): Promise<void> {
    await migrate.sqlite(db);
    await userService.init();
  },

  // 校验 JWT 密钥后在 D1 建表并初始化管理员。
  async initEdge(secret: string): Promise<void> {
    const expected = process.env.JWT_SECRET;

    if (!expected) {
      throw new BizError('system.jwtSecretMissing');
    }

    if (!secret?.trim() || secret !== expected) {
      throw new BizError('init.invalidSecret', 403);
    }

    const { env } = await import('cloudflare:workers');
    await migrate.d1(env.DB);
    await storageService.refreshStorageCache();
    await userService.init();
  },
};

export { initService };
