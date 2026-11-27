import { isEdgeRuntime } from '@/server/const/runtime'

// 这个模块在 Next.js 服务启动时注册服务端定时任务。

// Node 启动时先确认数据库已初始化，再注册定时任务。
export async function register() {
  if (isEdgeRuntime() || process.env.NEXT_RUNTIME !== 'nodejs') {
    return
  }

  const { initService } = await import('@/server/service/init-service')
  await initService.initNode()

  const { dashboardService } = await import('@/server/service/dashboard-service')
  void dashboardService.startSystemUsageMonitor()

  const { startTasks } = await import('@/server/task')
  startTasks()
}
