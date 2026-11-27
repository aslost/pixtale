import { TaskStatusEnum, type TaskStatus } from "../enum/task";
import { getDb } from "../lib/db";
import { useTaskStore } from "../store/task";
import { fileService } from "./file";

// 同步任务业务：管理任务数据、文件统计和同步进度。

export type Task = {
  id: string;
  userId: string;
  name: string;
  path: string;
  storageId: string;
  storageName: string;
  mediaType: TaskMediaType;
  minSizeMb: number;
  maxSizeMb: number;
  itemCount: number;
  itemSize: number;
  completedCount: number;
  completedSize: number;
  taskStatus: TaskStatus;
  lastSyncAt: string | null;
  sortAt: number | null;
  createdAt: string;
};

export type TaskMediaType = 0 | 1 | 2;

export const DEFAULT_TASK_MEDIA_TYPE: TaskMediaType = 0;
export const DEFAULT_TASK_MIN_SIZE_MB = 0;
export const DEFAULT_TASK_MAX_SIZE_MB = 0;

/** 将负数或非有限文件大小归一为无限制值 0。 */
export function normalizeTaskSizeMb(sizeMb: number): number {
  return Number.isFinite(sizeMb) && sizeMb > 0 ? sizeMb : 0;
}

/** 验证非零的最小和最大文件大小范围。 */
export function isValidTaskSizeRange(minSizeMb: number, maxSizeMb: number): boolean {
  return Number.isSafeInteger(minSizeMb)
    && Number.isSafeInteger(maxSizeMb)
    && minSizeMb >= 0
    && maxSizeMb >= 0
    && (minSizeMb === 0 || maxSizeMb === 0 || minSizeMb <= maxSizeMb);
}

const taskService = {
  /** 查询指定用户的全部同步任务。 */
  async list(userId: string): Promise<Task[]> {
    if (!userId) {
      return [];
    }

    try {
      const db = await getDb();
      return await db.select<Task[]>(
        `SELECT task.id, task.user_id AS userId,
              task.name, task.path,
              task.storage_id AS storageId,
              COALESCE(storage.name, '') AS storageName,
              task.media_type AS mediaType,
              task.min_size_mb AS minSizeMb,
              task.max_size_mb AS maxSizeMb,
              task.item_count AS itemCount,
              task.item_size AS itemSize,
              task.completed_count AS completedCount,
              task.completed_size AS completedSize,
              task.task_status AS taskStatus,
              task.last_sync_at AS lastSyncAt,
              task.sort_at AS sortAt,
              task.created_at AS createdAt
       FROM task
       LEFT JOIN storage ON storage.storage_id = task.storage_id
       WHERE task.user_id = $1
       ORDER BY
         CASE WHEN task.sort_at IS NULL THEN 1 ELSE 0 END,
         task.sort_at DESC,
         task.created_at ASC,
         task.rowid ASC`,
        [userId],
      );
    } catch {
      return [];
    }
  },

  /** 新增一条同步任务。 */
  async add(
    path: string,
    storageId: string,
    userId: string,
    mediaType: TaskMediaType,
    minSizeMb: number,
    maxSizeMb: number,
  ): Promise<void> {
    const normalizedMinSizeMb = normalizeTaskSizeMb(minSizeMb);
    const normalizedMaxSizeMb = normalizeTaskSizeMb(maxSizeMb);
    if (!isValidTaskSizeRange(normalizedMinSizeMb, normalizedMaxSizeMb)) {
      throw new Error("最小文件不能大于最大文件");
    }

    const db = await getDb();
    const taskName = getTaskName(path);
    const taskId = crypto.randomUUID();
    await db.execute(
      `INSERT INTO task (
       id, user_id, name, path, storage_id, media_type, min_size_mb, max_size_mb,
       item_count, item_size, completed_count, completed_size
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 0, 0, 0)`,
      [
        taskId,
        userId,
        taskName,
        path,
        storageId,
        mediaType,
        normalizedMinSizeMb,
        normalizedMaxSizeMb,
      ],
    );
    void useTaskStore.getState().refresh();

    // 后台扫描新任务，完成后回写文件数量和总大小。
    void fileService
      .scan(
        path,
        taskName,
        mediaType,
        normalizedMinSizeMb,
        normalizedMaxSizeMb,
      )
      .then(async (directories) => {
        const files = directories.flatMap((directory) => directory.files);
        const itemSize = files.reduce((total, file) => total + file.size, 0);
        await taskService.updateProgress(taskId, files.length, itemSize, 0, 0);
        await useTaskStore.getState().refresh();
      })
      .catch((error) => {
        console.error(`读取任务目录失败：${path}`, error);
      });
  },

  /** 保存任务存储、媒体类型及最小和最大文件大小。 */
  async updateOptions(
    id: string,
    storageId: string,
    mediaType: TaskMediaType,
    minSizeMb: number,
    maxSizeMb: number,
  ): Promise<void> {
    const normalizedMinSizeMb = normalizeTaskSizeMb(minSizeMb);
    const normalizedMaxSizeMb = normalizeTaskSizeMb(maxSizeMb);
    if (!isValidTaskSizeRange(normalizedMinSizeMb, normalizedMaxSizeMb)) {
      throw new Error("最小文件不能大于最大文件");
    }

    const db = await getDb();
    await db.execute(
      "UPDATE task SET storage_id = $1, media_type = $2, min_size_mb = $3, max_size_mb = $4 WHERE id = $5",
      [
        storageId,
        mediaType,
        normalizedMinSizeMb,
        normalizedMaxSizeMb,
        id,
      ],
    );
  },

  /** 按任务当前规则重新扫描并清零完成进度。 */
  async rescan(
    task: Pick<Task, "id" | "path" | "name" | "mediaType" | "minSizeMb" | "maxSizeMb">,
  ): Promise<void> {
    const directories = await fileService.scan(
      task.path,
      task.name,
      task.mediaType,
      task.minSizeMb,
      task.maxSizeMb,
    );
    const files = directories.flatMap((directory) => directory.files);
    const itemSize = files.reduce((total, file) => total + file.size, 0);
    await taskService.updateProgress(task.id, files.length, itemSize, 0, 0);
  },

  /** 根据 id 删除同步任务。 */
  async remove(id: string): Promise<void> {
    const db = await getDb();
    await db.execute("DELETE FROM task WHERE id = $1", [id]);
  },

  /** 使用当前时间戳将指定任务置顶。 */
  async pin(id: string): Promise<void> {
    const db = await getDb();
    await db.execute("UPDATE task SET sort_at = $1 WHERE id = $2", [
      Date.now(),
      id,
    ]);
  },

  /** 更新任务的项目总量和当前完成进度。 */
  async updateProgress(
    id: string,
    itemCount: number,
    itemSize: number,
    completedCount: number,
    completedSize: number,
  ): Promise<void> {
    const db = await getDb();
    await db.execute(
      `UPDATE task
     SET item_count = $1,
         item_size = $2,
         completed_count = $3,
         completed_size = $4
     WHERE id = $5`,
      [itemCount, itemSize, completedCount, completedSize, id],
    );
  },

  /** 单个文件同步成功后递增任务完成数量和大小。 */
  async increaseProgress(id: string, size: number): Promise<void> {
    const db = await getDb();
    await db.execute(
      `UPDATE task
     SET completed_count = completed_count + 1,
         completed_size = completed_size + $1
     WHERE id = $2`,
      [size, id],
    );
  },

  /** 更新单个同步任务的运行状态。 */
  async updateTaskStatus(
    id: string,
    status: TaskStatus,
  ): Promise<void> {
    const db = await getDb();
    await db.execute("UPDATE task SET task_status = $1 WHERE id = $2", [
      status,
      id,
    ]);
  },

  /** 将全部同步任务更新为指定状态。 */
  async updateAllTaskStatus(status: TaskStatus): Promise<void> {
    const db = await getDb();
    await db.execute("UPDATE task SET task_status = $1", [status]);
  },

  /** 记录指定任务最近一次完整同步的完成时间。 */
  async updateLastSyncAt(id: string): Promise<void> {
    const db = await getDb();
    await db.execute(
      "UPDATE task SET last_sync_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = $1",
      [id],
    );
  },

  /** 判断是否存在正在同步的任务。 */
  async hasRunningTask(): Promise<boolean> {
    const db = await getDb();
    const rows = await db.select<Array<{ total: number }>>(
      "SELECT COUNT(*) AS total FROM task WHERE task_status = $1",
      [TaskStatusEnum.SYNCING],
    );
    return (rows[0]?.total ?? 0) > 0;
  },
};

export { taskService };

/** 从任务路径末尾提取默认任务名称。 */
function getTaskName(path: string): string {
  const normalized = path.replace(/[\\/]+$/, "");
  return normalized.split(/[\\/]/).pop() || normalized;
}
