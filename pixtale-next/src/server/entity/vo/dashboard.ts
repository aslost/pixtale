import { type StorageUsageVo } from '@/server/entity/vo/storage';
import { type PhotoTypeUsageVo } from '@/server/entity/vo/photo';

// 这个模块定义仪表盘接口返回对象。

// host 读取本机采样；workers 读取 Cloudflare Workers 分析。
type DashboardMetricSource = 'host' | 'workers';

interface DashboardSystemInfoVo {
  cpuUsage: DashboardCpuUsageVo[];
  memoryUsage: DashboardMemoryUsageVo[];
  // host 时是 CPU 百分比；workers 时是最近有调用的小时的 CPU 时间 P50，单位微秒。
  currentCpuUsage: number;
  // host 时是已用内存字节；workers 时是统计窗口内的调用次数。
  currentMemoryUsed: number;
  cpuCount: number;
  memoryTotal: number;
  operatingSystem: string;
  systemArchitecture: string;
  metricSource: DashboardMetricSource;
}

interface DashboardCpuUsageVo {
  // host 时是 CPU 占用百分比；workers 时是该小时 CPU 时间 P50，单位微秒。
  usage: number;
  createTime: string;
}

interface DashboardMemoryUsageVo {
  // host 时是内存占用百分比；workers 时是该小时调用次数。
  used: number;
  usedBytes: number;
  createTime: string;
}

interface DashboardSystemUsageVo {
  cpuUsage: DashboardCpuUsageVo[];
  memoryUsage: DashboardMemoryUsageVo[];
  currentCpuUsage: number;
  currentMemoryUsed: number;
}

interface DashboardSummaryVo {
  photoCount: number;
  videoCount: number;
  photoTypeUsage: PhotoTypeUsageVo[];
  storageUsed: number;
  storageUsage: StorageUsageVo[];
  databaseUsed: number;
}

export type {
  DashboardMetricSource,
  DashboardSystemInfoVo,
  DashboardCpuUsageVo,
  DashboardMemoryUsageVo,
  DashboardSystemUsageVo,
  DashboardSummaryVo,
};
