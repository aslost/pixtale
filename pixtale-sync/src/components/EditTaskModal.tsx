import { useEffect, useState } from "react";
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
import { taskService, type Task } from "../service/task";
import { useTaskStore } from "../store/task";

// 修改任务弹窗：只更换同步任务绑定的存储空间。

type Props = {
  // 正在修改的任务，为空时关闭弹窗。
  task: Task | null;
  onClose: () => void;
};

/** 修改同步任务的存储空间。 */
export default function EditTaskModal({ task, onClose }: Props) {
  // 当前选中的存储，打开时带上任务原来的值。
  const [storageId, setStorageId] = useState("");
  const [storages, setStorages] = useState<Storage[]>([]);
  const refresh = useTaskStore((state) => state.refresh);

  useEffect(() => {
    if (!task) {
      return;
    }

    let cancelled = false;
    setStorageId(task.storageId);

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

  /** 保存新的存储空间并关闭弹窗。 */
  async function handleOk() {
    if (!task || !storageId) {
      return;
    }

    onClose();
    await taskService.updateStorage(task.id, storageId);
    await refresh();
  }

  return (
    <Dialog open={task !== null} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>修改任务</DialogTitle>
          <DialogDescription className="sr-only">
            更换这个同步任务使用的存储空间
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <Input value={task?.name ?? ""} disabled />
          <Select value={storageId} onValueChange={setStorageId}>
            <SelectTrigger className="w-full">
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
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button type="button" disabled={!storageId} onClick={() => void handleOk()}>
            确定
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
