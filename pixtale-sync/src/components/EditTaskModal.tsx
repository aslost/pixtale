import { useEffect, useState } from "react";
import { toast } from "sonner";
import { SyncTaskStatusEnum } from "../enum/settings";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { storageService, type Storage } from "../service/storage";
import {
  DEFAULT_TASK_MAX_SIZE_MB,
  DEFAULT_TASK_MIN_SIZE_MB,
  isValidTaskSizeRange,
  normalizeTaskSizeMb,
  taskService,
  type Task,
  type TaskMediaType,
} from "../service/task";
import { syncService } from "../service/sync";
import { settingsService } from "../service/settings";
import { useTaskStore } from "../store/task";

// 修改任务弹窗：更新存储、媒体类型和单文件大小范围。

type Props = {
  // 正在修改的任务，为空时关闭弹窗。
  task: Task | null;
  onClose: () => void;
};

/** 修改同步任务选项，并按新条件重新扫描本地目录。 */
export default function EditTaskModal({ task, onClose }: Props) {
  // 当前选中的存储，打开时带上任务原来的值。
  const [storageId, setStorageId] = useState("");
  const [storages, setStorages] = useState<Storage[]>([]);
  // 当前任务媒体类型，0 表示全部，1 表示照片，2 表示视频。
  const [mediaType, setMediaType] = useState<TaskMediaType>(0);
  // 最小和最大文件大小以 MB 保存，0 分别表示该边界不限。
  const [minSizeMb, setMinSizeMb] = useState(String(DEFAULT_TASK_MIN_SIZE_MB));
  const [maxSizeMb, setMaxSizeMb] = useState(String(DEFAULT_TASK_MAX_SIZE_MB));
  // 修改和重扫期间禁用重复提交。
  const [saving, setSaving] = useState(false);
  const refresh = useTaskStore((state) => state.refresh);

  useEffect(() => {
    if (!task) {
      return;
    }

    let cancelled = false;
    setStorageId(task.storageId);
    setMediaType(task.mediaType);
    setMinSizeMb(String(task.minSizeMb));
    setMaxSizeMb(String(task.maxSizeMb));

    /** 先展示本地缓存，再使用服务端数据刷新存储选项。 */
    async function loadStorages() {
      const cached = await storageService.list();
      if (!cancelled) {
        setStorages(cached);
      }

      try {
        const latest = await storageService.refresh();
        if (!cancelled) {
          setStorages(latest);
        }
      } catch {
        // 请求层已经提示错误，继续保留本地缓存数据。
      }
    }

    void loadStorages();
    return () => {
      cancelled = true;
    };
  }, [task]);

  /** 停止当前同步后保存设置、重新扫描，并恢复之前开启的同步。 */
  async function handleOk() {
    const parsedMinSizeMb = normalizeTaskSizeMb(Number(minSizeMb));
    const parsedMaxSizeMb = normalizeTaskSizeMb(Number(maxSizeMb));
    if (!task || !storageId) {
      return;
    }
    if (!isValidTaskSizeRange(parsedMinSizeMb, parsedMaxSizeMb)) {
      toast.error("最小文件不能大于最大文件");
      return;
    }

    setSaving(true);
    let shouldResumeSync = false;
    let syncStopped = false;
    try {
      const settings = await settingsService.get();
      const isSyncing =
        syncService.isRunning() || (await taskService.hasRunningTask());
      shouldResumeSync =
        isSyncing && settings.taskStatus === SyncTaskStatusEnum.ENABLED;
      if (isSyncing) {
        await syncService.stopSync();
        syncStopped = true;
      }

      await taskService.updateOptions(
        task.id,
        storageId,
        mediaType,
        parsedMinSizeMb,
        parsedMaxSizeMb,
      );
      await taskService.rescan({
        ...task,
        mediaType,
        minSizeMb: parsedMinSizeMb,
        maxSizeMb: parsedMaxSizeMb,
      });
      await refresh();
      onClose();
    } catch (error) {
      console.error("修改任务失败", error);
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
      if (syncStopped && shouldResumeSync) {
        void syncService.sync().catch((error) => {
          console.error("恢复同步失败", error);
        });
      }
    }
  }

  return (
    <Dialog
      open={task !== null}
      onOpenChange={(nextOpen) => !nextOpen && !saving && onClose()}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>修改任务</DialogTitle>
          <DialogDescription className="sr-only">
            修改任务的存储空间、媒体类型以及最小和最大文件大小
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Input value={task?.name ?? ""} disabled />
          <label className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>存储</span>
            <Select value={storageId} onValueChange={setStorageId} disabled={saving}>
              <SelectTrigger className="w-40">
                <SelectValue placeholder="请选择存储空间" />
              </SelectTrigger>
              <SelectContent>
                {storages.map((storage) => (
                  <SelectItem key={storage.storageId} value={storage.storageId}>
                    {storage.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>类型</span>
            <Select
              value={String(mediaType)}
              disabled={saving}
              onValueChange={(value) => setMediaType(Number(value) as TaskMediaType)}
            >
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">全部</SelectItem>
                <SelectItem value="1">照片</SelectItem>
                <SelectItem value="2">视频</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>最小文件</span>
            <div className="flex w-40 items-center gap-2">
              <Input
                type="number"
                min={0}
                step={1}
                className="w-29 shrink-0"
                disabled={saving}
                value={minSizeMb}
                onChange={(event) => setMinSizeMb(event.target.value)}
              />
              <span className="w-10 shrink-0 text-center text-muted-foreground">
                {Number(minSizeMb) <= 0 && Number(maxSizeMb) <= 0
                  ? "无限"
                  : "MB"}
              </span>
            </div>
          </label>
          <label className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>最大文件</span>
            <div className="flex w-40 items-center gap-2">
              <Input
                type="number"
                min={0}
                step={1}
                className="w-29 shrink-0"
                disabled={saving}
                value={maxSizeMb}
                onChange={(event) => setMaxSizeMb(event.target.value)}
              />
              <span className="w-10 shrink-0 text-center text-muted-foreground">
                {Number(minSizeMb) <= 0 && Number(maxSizeMb) <= 0
                  ? "无限"
                  : "MB"}
              </span>
            </div>
          </label>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            disabled={
              !storageId ||
              saving
            }
            onClick={() => void handleOk()}
          >
            确定
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
