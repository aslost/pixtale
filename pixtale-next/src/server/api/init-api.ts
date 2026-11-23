import { app } from '../hono/hono';
import result from '@/server/model/result';
import { initService } from '@/server/service/init-service';

// 这个模块注册数据库初始化接口。

// 校验 JWT 密钥后建表并初始化管理员。
app.get('/init/:secret', async (c) => {
  await initService.initEdge(c.req.param('secret'));
  return c.json(result.ok());
});
