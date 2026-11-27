import { eq } from 'drizzle-orm';
import { SETTING_KEY, schema_version } from '@/server/const/global';
import { settingTab, type Setting } from '@/server/entity/setting';
import { cache } from '@/server/infra/cache';
import { orm } from '@/server/infra/db';
import { SettingListStyleEnum, SettingPublicAlbumEnum } from '@/server/enums/setting-enum';
import { getRuntime as readRuntime, type AppRuntime } from '@/server/const/runtime';

// 这个模块处理系统设置的数据查询业务。

const SETTING_CACHE_KEY = 'system-setting';

// 读取数据库中的设置并补齐默认值。
async function readSetting(): Promise<Setting> {
  const [row] = await orm
    .select()
    .from(settingTab)
    .where(eq(settingTab.key, SETTING_KEY))
    .limit(1);
  const setting = JSON.parse(row.value) as Setting;
  return {
    ...setting,
    title: setting.title?.trim() ? setting.title : 'Pixtale',
    publicAlbum: setting.publicAlbum ?? SettingPublicAlbumEnum.DISABLE,
    listStyle: setting.listStyle ?? SettingListStyleEnum.MASONRY,
  };
}

const settingService = {

  // 只读取设置缓存，未命中时返回空。
  async getCache(): Promise<Setting | null> {
    return cache.get<Setting>(SETTING_CACHE_KEY);
  },

  // 读取业务设置，缓存未命中时回查数据库。
  async get(): Promise<Setting> {
    return await this.getCache() ?? await readSetting();
  },

  // 初始化成功后写入当前版本并刷新设置缓存。
  async refreshCache(): Promise<Setting> {
    const setting = { ...await readSetting(), schema_version };
    await saveSetting(setting);
    return setting;
  },

  // 返回当前进程运行时，不读取设置表。
  getRuntime(): AppRuntime {
    return readRuntime();
  },

  // 保存系统配置并刷新缓存，版本由服务端统一维护。
  async set(params: Setting): Promise<void> {
    const setting = await readSetting();
    await saveSetting({ ...params, schema_version: setting.schema_version });
  }
};

// 写入数据库后刷新设置缓存。
async function saveSetting(setting: Setting): Promise<void> {
  await orm.update(settingTab)
    .set({ value: JSON.stringify(setting) })
    .where(eq(settingTab.key, SETTING_KEY));
  await cache.set(SETTING_CACHE_KEY, setting);
}

export { settingService };
