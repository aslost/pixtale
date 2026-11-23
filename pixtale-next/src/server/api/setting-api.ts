import { app } from '../hono/hono';
import { Context } from 'hono';
import { type Setting } from '@/server/entity/setting';
import result from '@/server/model/result';
import { settingService } from '@/server/service/setting-service';
import { type SettingRuntimeVo } from '@/server/entity/vo/setting';

// 这个模块注册系统设置相关接口。

// 返回当前服务端运行时，供同步工具判断是否在本地生成派生图。
app.post('/setting/runtime', async (c: Context) => {
  const data: SettingRuntimeVo = { runtime: settingService.getRuntime() };
  return c.json(result.ok(data));
});

// 覆盖写入整份系统设置。
app.post('/setting/set', async (c: Context) => {
  const body = await c.req.json<Setting>();
  await settingService.set(body);
  return c.json(result.ok());
});
