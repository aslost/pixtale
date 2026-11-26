import { Context } from 'hono';
import { app } from '@/server/hono/hono';
import { type SyncCheckBo, type SyncConfigBo } from '@/server/entity/bo/sync';
import result from '@/server/model/result';
import { getUserId } from '@/server/security/context';
import { syncService } from '@/server/service/sync-service';

// 这个模块注册照片同步相关接口。

// 按名称查询当前用户的相册配置，并创建缺少的相册。
app.post('/sync/getConfig', async (c: Context) => {
  const body = await c.req.json<SyncConfigBo>();
  const data = await syncService.getConfig(body, getUserId());
  return c.json(result.ok(data));
});

// 检查并返回当前用户照片库中不存在的文件。Node 会把已存在的照片补关联到指定相册，Edge 不关联。
app.post('/sync/check', async (c: Context) => {
  const body = await c.req.json<SyncCheckBo>();
  const data = await syncService.check(body, getUserId());
  return c.json(result.ok(data));
});
