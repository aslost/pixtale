// 这个模块定义同步任务运行状态。

/** 目录任务运行状态：等待同步 / 正在同步。 */
const TaskStatusEnum = {
  WAITING: 1,
  SYNCING: 2,
} as const;

type TaskStatus =
  (typeof TaskStatusEnum)[keyof typeof TaskStatusEnum];

export { TaskStatusEnum };
export type { TaskStatus };
