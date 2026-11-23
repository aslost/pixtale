import {
  type DashboardCpuUsageVo,
  type DashboardMemoryUsageVo,
  type DashboardSystemUsageVo,
  type DashboardSystemInfoVo,
  type DashboardSummaryVo,
} from '@/server/entity/vo/dashboard';
import { DASHBOARD_CPU_USAGE_CACHE_KEY, DASHBOARD_MEMORY_USAGE_CACHE_KEY } from '@/server/const/cache';
import { isEdgeRuntime } from '@/server/const/runtime';
import { cache } from '@/server/infra/cache';
import { photoService } from '@/server/service/photo-service';
import { storageService } from '@/server/service/storage-service';
import { getWorkerMetrics } from '@/server/lib/system/worker';
import { systemInfo } from '@/server/lib/system';

// 这个模块处理系统资源监控相关业务。

const SYSTEM_USAGE_INTERVAL = 3000;
const SYSTEM_USAGE_MAX_SIZE = 30;
const WORKERS_MEMORY_TOTAL = 128 * 1024 * 1024;

const emptySystemUsage: DashboardSystemUsageVo = {
  cpuUsage: [],
  memoryUsage: [],
  currentCpuUsage: 0,
  currentMemoryUsed: 0,
};

const dashboardService = {

  // 汇总照片、视频、存储和数据库统计数据。
  async getDashboardSummary(): Promise<DashboardSummaryVo> {
    const [photoCount, videoCount, photoTypeUsage, storageUsed, storageUsage, databaseUsed] = await Promise.all([
      photoService.getAllCount(),
      photoService.getVideoCount(),
      photoService.getTopTypeUsage(),
      photoService.getAllSize(),
      storageService.getTopStorageUsage(),
      storageService.getDatabaseSize(),
    ]);

    // 超过五种类型时保留前四项，其余数量合并为其他，保持饼图总量一致。
    if (photoTypeUsage.length > 5) {
      const visibleTypes = photoTypeUsage.slice(0, 4);
      const visibleCount = visibleTypes.reduce((total, item) => total + item.count, 0);

      photoTypeUsage.length = 0;
      photoTypeUsage.push(...visibleTypes, {
        typeDesc: 'other',
        count: photoCount + videoCount - visibleCount,
      });
    }

    if (storageUsage.length > 5) {
      const visibleStorageUsage = storageUsage.slice(0, 4);
      const visibleStorageUsageTotal = visibleStorageUsage.reduce((total, item) => total + item.size, 0);

      storageUsage.length = 0;
      storageUsage.push(...visibleStorageUsage);
      storageUsage.push({
        storageId: 'other',
        name: 'Other',
        size: storageUsed - visibleStorageUsageTotal,
      });
    }

    return { photoCount, videoCount, photoTypeUsage, storageUsed, storageUsage, databaseUsed };
  },

  // 立即采集系统资源，并在每轮完成后安排下一次采集。Edge 与 Vercel 没有可持续采样的主机。
  async startSystemUsageMonitor(): Promise<void> {
    if (isEdgeRuntime() || process.env.VERCEL) {
      return;
    }

    const collectAndSchedule = async (): Promise<void> => {
      await this.saveSystemUsage();

      setTimeout(() => {
        void collectAndSchedule();
      }, SYSTEM_USAGE_INTERVAL);
    };

    await collectAndSchedule();
  },

  // 读取当前 CPU 和内存数据，并追加到对应缓存数组。
  async saveSystemUsage(): Promise<void> {
    try {
      const usage = await systemInfo.getUsage();
      const createTime = new Date().toISOString();

      await Promise.all([
        this.appendUsage<DashboardCpuUsageVo>(DASHBOARD_CPU_USAGE_CACHE_KEY, {
          usage: usage.cpuUsage,
          createTime,
        }),
        this.appendUsage<DashboardMemoryUsageVo>(DASHBOARD_MEMORY_USAGE_CACHE_KEY, {
          used: usage.memoryTotal > 0 ? Math.floor((usage.memoryUsed / usage.memoryTotal) * 100) : 0,
          usedBytes: usage.memoryUsed,
          createTime,
        }),
      ]);
    } catch (error) {
      console.error('Failed to save system usage:', error);
    }
  },

  // 读取缓存数组，删除最早记录后追加新记录并写回缓存。
  async appendUsage<T extends object>(key: string, item: T): Promise<void> {
    const list = (await cache.get<T[]>(key)) ?? [];

    if (list.length >= SYSTEM_USAGE_MAX_SIZE) {
      list.shift();
    }

    list.push(item);
    await cache.set(key, list);
  },

  // 查询当前缓存中的 CPU 和内存历史数据。
  async getSystemUsage(): Promise<DashboardSystemUsageVo> {
    if (isEdgeRuntime()) {
      return emptySystemUsage;
    }

    const [cpuUsage, memoryUsage] = await Promise.all([
      cache.get<DashboardCpuUsageVo[]>(DASHBOARD_CPU_USAGE_CACHE_KEY),
      cache.get<DashboardMemoryUsageVo[]>(DASHBOARD_MEMORY_USAGE_CACHE_KEY),
    ]);

    return {
      cpuUsage: cpuUsage ?? [],
      memoryUsage: memoryUsage ?? [],
      currentCpuUsage: cpuUsage?.at(-1)?.usage ?? 0,
      currentMemoryUsed: memoryUsage?.at(-1)?.usedBytes ?? 0,
    };
  },

  // 按缓存采样间隔生成 CPU 和内存均固定使用一半的历史数据。
  generateSystemUsage(memoryTotal: number): DashboardSystemUsageVo {
    const now = Date.now();
    const usedBytes = memoryTotal / 2;
    const cpuUsage: DashboardCpuUsageVo[] = [];
    const memoryUsage: DashboardMemoryUsageVo[] = [];

    for (let index = SYSTEM_USAGE_MAX_SIZE - 1; index >= 0; index--) {
      const createTime = new Date(now - index * SYSTEM_USAGE_INTERVAL).toISOString();
      cpuUsage.push({ usage: 50, createTime });
      memoryUsage.push({ used: 50, usedBytes, createTime });
    }

    return {
      cpuUsage,
      memoryUsage,
      currentCpuUsage: 50,
      currentMemoryUsed: usedBytes,
    };
  },

  // 查询当前服务器 CPU、内存使用情况和系统信息。Edge 改为读取 Workers 分析，不采样宿主机。
  async getSystemInfo(): Promise<DashboardSystemInfoVo> {
    if (isEdgeRuntime()) {
      const metrics = await getWorkerMetrics();

      return {
        cpuUsage: metrics.points.map((point) => ({
          usage: point.cpuTimeUs,
          createTime: point.createTime,
        })),
        memoryUsage: metrics.points.map((point) => ({
          used: point.requests,
          usedBytes: 0,
          createTime: point.createTime,
        })),
        currentCpuUsage: metrics.latestCpuTimeUs,
        currentMemoryUsed: metrics.totalRequests,
        cpuCount: 1,
        memoryTotal: WORKERS_MEMORY_TOTAL,
        operatingSystem: 'Cloudflare Workers',
        systemArchitecture: 'x64',
        metricSource: 'workers',
      };
    }

    if (process.env.VERCEL) {
      const info = await systemInfo.getInfo();

      return {
        ...this.generateSystemUsage(info.memoryTotal),
        cpuCount: info.cpuCount,
        memoryTotal: info.memoryTotal,
        operatingSystem: info.operatingSystem,
        systemArchitecture: info.architecture,
        metricSource: 'host',
      };
    }

    const [cpuUsage, memoryUsage, info] = await Promise.all([
      cache.get<DashboardCpuUsageVo[]>(DASHBOARD_CPU_USAGE_CACHE_KEY),
      cache.get<DashboardMemoryUsageVo[]>(DASHBOARD_MEMORY_USAGE_CACHE_KEY),
      systemInfo.getInfo(),
    ]);

    return {
      cpuUsage: cpuUsage ?? [],
      memoryUsage: memoryUsage ?? [],
      currentCpuUsage: cpuUsage?.at(-1)?.usage ?? 0,
      currentMemoryUsed: memoryUsage?.at(-1)?.usedBytes ?? 0,
      cpuCount: info.cpuCount,
      memoryTotal: info.memoryTotal,
      operatingSystem: info.operatingSystem,
      systemArchitecture: info.architecture,
      metricSource: 'host',
    };
  },
};

export { dashboardService };
