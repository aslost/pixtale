// 这个模块通过 Cloudflare API 读取 D1 占用和 Workers 分析数据。Edge 上结果写入 KV，有缓存则直接返回。

import { CLOUDFLARE_D1_SIZE_CACHE_KEY, CLOUDFLARE_WORKER_METRICS_CACHE_KEY } from '@/server/const/cache';
import { isEdgeRuntime } from '@/server/const/runtime';
import { cache } from '@/server/infra/cache';

const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';
const FETCH_TIMEOUT_MS = 8000;
const HOUR_MS = 60 * 60 * 1000;
const SERIES_HOURS = 24;
const DEFAULT_D1_DATABASE_ID = 'a84abcac-59ed-4a00-b417-2d5304551ef5';
const DEFAULT_WORKER_NAME = 'pixtale';

const WORKERS_QUERY = `
  query WorkersFifteenMinutes($accountTag: string, $scriptName: string, $datetimeStart: string, $datetimeEnd: string) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        workersInvocationsAdaptive(
          limit: 200
          filter: {
            scriptName: $scriptName
            datetime_geq: $datetimeStart
            datetime_leq: $datetimeEnd
          }
        ) {
          sum { requests }
          quantiles { cpuTimeP50 }
          dimensions { datetimeFifteenMinutes }
        }
      }
    }
  }
`;

interface CloudflareConfig {
  accountId: string;
  apiToken: string;
  databaseId: string;
  scriptName: string;
}

interface WorkerMetricPoint {
  // cpuTimeUs 是该小时 CPU 时间的 P50，单位微秒。由其中的 15 分钟值按调用次数加权。
  cpuTimeUs: number;
  // requests 是该小时的调用次数。
  requests: number;
  createTime: string;
}

interface WorkerMetrics {
  points: WorkerMetricPoint[];
  latestCpuTimeUs: number;
  totalRequests: number;
}

interface WorkersAnalyticsRow {
  sum?: { requests?: number };
  quantiles?: { cpuTimeP50?: number };
  dimensions?: { datetimeFifteenMinutes?: string };
}

interface WorkersAnalyticsResponse {
  data?: {
    viewer?: {
      accounts?: Array<{
        workersInvocationsAdaptive?: WorkersAnalyticsRow[];
      }>;
    };
  };
  errors?: Array<{ message?: string }>;
}

interface D1DatabaseResponse {
  success?: boolean;
  result?: { file_size?: number };
  errors?: Array<{ message?: string }>;
}

const emptyWorkerMetrics: WorkerMetrics = {
  points: [],
  latestCpuTimeUs: 0,
  totalRequests: 0,
};

// 读取调用 Cloudflare API 所需的账号、令牌、D1 和 Worker 名称。
function readCloudflareConfig(): CloudflareConfig | null {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? '';

  if (!accountId || !apiToken) {
    return null;
  }

  return {
    accountId,
    apiToken,
    databaseId: process.env.CLOUDFLARE_D1_DATABASE_ID?.trim() || DEFAULT_D1_DATABASE_ID,
    scriptName: process.env.CLOUDFLARE_WORKER_NAME?.trim() || DEFAULT_WORKER_NAME,
  };
}

// 带超时请求 Cloudflare API。
async function cloudflareFetch(path: string, token: string, init?: RequestInit): Promise<Response> {
  return fetch(`${CLOUDFLARE_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

// 取已经到达的 15 分钟刻度。18:32 落到 18:30，不提前标到 18:45。
function toQuarterHourStart(value: string | number): Date | null {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const remainder = date.getUTCMinutes() % 15;
  date.setUTCMinutes(date.getUTCMinutes() - remainder, 0, 0);
  return date;
}

// 生成截至当前 15 分钟刻度的 24 个小时点，相邻点相隔 1 小时。
function buildHourBuckets(end: Date): string[] {
  const endQuarter = toQuarterHourStart(end.getTime());

  if (!endQuarter) {
    return [];
  }

  const hours: string[] = [];

  for (let index = SERIES_HOURS - 1; index >= 0; index--) {
    hours.push(new Date(endQuarter.getTime() - index * HOUR_MS).toISOString());
  }

  return hours;
}

// 把 15 分钟起点归入它所属的小时段，小时段以已经到达的 15 分钟刻度为右端。
function toHourBucketIso(value: string | number, hourEnds: string[]): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime()) || hourEnds.length === 0) {
    return '';
  }

  const firstEnd = new Date(hourEnds[0]).getTime();
  const slotStart = date.getTime();

  if (slotStart < firstEnd - HOUR_MS || slotStart >= new Date(hourEnds[hourEnds.length - 1]).getTime()) {
    return '';
  }

  const index = Math.floor((slotStart - (firstEnd - HOUR_MS)) / HOUR_MS);
  return hourEnds[index] ?? '';
}

// 向 Cloudflare 读取 D1 文件占用。未配置或请求失败时返回 null，避免把失败写成缓存。
async function fetchD1DatabaseSize(): Promise<number | null> {
  const config = readCloudflareConfig();

  if (!config) {
    return null;
  }

  try {
    const response = await cloudflareFetch(
      `/accounts/${config.accountId}/d1/database/${config.databaseId}`,
      config.apiToken,
    );
    const body = await response.json() as D1DatabaseResponse;
    const fileSize = body.result?.file_size;

    if (!response.ok || !body.success || !Number.isFinite(fileSize)) {
      console.error('Failed to read D1 database size:', body.errors?.[0]?.message ?? response.status);
      return null;
    }

    return Math.max(0, Math.round(fileSize ?? 0));
  } catch (error) {
    console.error('Failed to read D1 database size:', error);
    return null;
  }
}

// 读取 D1 占用。Edge 上 KV 有缓存则直接返回，没有则请求并写入 KV。
async function getD1DatabaseSize(): Promise<number> {
  if (isEdgeRuntime()) {
    const cached = await cache.get<number>(CLOUDFLARE_D1_SIZE_CACHE_KEY);

    if (cached != null) {
      return cached;
    }
  }

  const size = await fetchD1DatabaseSize();

  if (size == null) {
    return 0;
  }

  if (isEdgeRuntime()) {
    await cache.set(CLOUDFLARE_D1_SIZE_CACHE_KEY, size);
  }

  return size;
}

// 按 15 分钟读取过去 24 小时的 Worker 数据，再按当前时刻对齐，汇总成每小时的 CPU 时间（P50，微秒）和调用次数。失败返回 null。
async function fetchWorkerMetrics(): Promise<WorkerMetrics | null> {
  const config = readCloudflareConfig();

  if (!config) {
    return null;
  }

  const end = new Date();
  const hours = buildHourBuckets(end);

  if (hours.length === 0) {
    return null;
  }

  try {
    const response = await cloudflareFetch('/graphql', config.apiToken, {
      method: 'POST',
      body: JSON.stringify({
        query: WORKERS_QUERY,
        variables: {
          accountTag: config.accountId,
          scriptName: config.scriptName,
          datetimeStart: new Date(new Date(hours[0]).getTime() - HOUR_MS).toISOString(),
          datetimeEnd: end.toISOString(),
        },
      }),
    });
    const body = await response.json() as WorkersAnalyticsResponse;
    const rows = body.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;

    if (!response.ok || !rows) {
      console.error('Failed to query Workers analytics:', body.errors?.[0]?.message ?? response.status);
      return null;
    }

    const byHour = new Map<string, { requests: number; cpuWeighted: number }>();

    for (const row of rows) {
      const hour = toHourBucketIso(row.dimensions?.datetimeFifteenMinutes ?? '', hours);

      if (!hour) {
        continue;
      }

      const requests = Math.max(0, Number(row.sum?.requests ?? 0));
      const cpuTimeUs = Math.max(0, Number(row.quantiles?.cpuTimeP50 ?? 0));
      const current = byHour.get(hour) ?? { requests: 0, cpuWeighted: 0 };

      current.requests += requests;
      current.cpuWeighted += cpuTimeUs * requests;
      byHour.set(hour, current);
    }

    const points = hours.map((createTime) => {
      const bucket = byHour.get(createTime);
      const requests = Math.round(bucket?.requests ?? 0);
      const cpuTimeUs = bucket && bucket.requests > 0 ? bucket.cpuWeighted / bucket.requests : 0;

      return {
        createTime,
        requests,
        cpuTimeUs,
      };
    });
    // 当前小时可能还没有调用，标题用最近一个有请求的小时。
    const latest = [...points].reverse().find((point) => point.requests > 0) ?? points.at(-1);

    return {
      points,
      latestCpuTimeUs: latest?.cpuTimeUs ?? 0,
      totalRequests: points.reduce((total, point) => total + point.requests, 0),
    };
  } catch (error) {
    console.error('Failed to query Workers analytics:', error);
    return null;
  }
}

// 读取 Worker 指标。Edge 上 KV 有缓存则直接返回，没有则请求并写入 KV。
async function getWorkerMetrics(): Promise<WorkerMetrics> {
  if (isEdgeRuntime()) {
    const cached = await cache.get<WorkerMetrics>(CLOUDFLARE_WORKER_METRICS_CACHE_KEY);

    if (cached) {
      return cached;
    }
  }

  const metrics = await fetchWorkerMetrics();

  if (!metrics) {
    return emptyWorkerMetrics;
  }

  if (isEdgeRuntime()) {
    await cache.set(CLOUDFLARE_WORKER_METRICS_CACHE_KEY, metrics);
  }

  return metrics;
}

// 强制重新读取 D1 占用和 Worker 指标并覆盖 KV。请求失败时保留原缓存。
async function refreshCloudflareCache(): Promise<void> {
  if (!isEdgeRuntime()) {
    return;
  }

  const [size, metrics] = await Promise.all([
    fetchD1DatabaseSize(),
    fetchWorkerMetrics(),
  ]);

  if (size != null) {
    await cache.set(CLOUDFLARE_D1_SIZE_CACHE_KEY, size);
  }

  if (metrics) {
    await cache.set(CLOUDFLARE_WORKER_METRICS_CACHE_KEY, metrics);
  }
}

export { getD1DatabaseSize, getWorkerMetrics, refreshCloudflareCache };
export type { WorkerMetrics };
