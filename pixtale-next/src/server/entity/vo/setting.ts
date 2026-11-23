import { type AppRuntime } from '@/server/const/runtime';

// 这个模块定义系统设置接口返回对象。

interface SettingRuntimeVo {
  runtime: AppRuntime;
}

export type { SettingRuntimeVo };
