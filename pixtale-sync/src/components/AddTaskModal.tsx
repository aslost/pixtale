import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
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
import { Label } from "./ui/label";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { fileService } from "../service/file";
import { taskService } from "../service/task";
import { storageService, type Storage } from "../service/storage";
import { userService } from "../service/user";
import { useTaskStore } from "../store/task";

// 添加任务弹窗：选择同步路径和存储。子目录会把第一层文件夹批量加为任务。

const AddMode = {
  MAIN: "main",
  SUBDIRECTORY: "subdirectory",
} as const;

type Props = {
  open: boolean;
  onClose: () => void;
};

/** 添加同步任务弹窗。 */
export default function AddTaskModal({ open, onClose }: Props) {
  const [path, setPath] = useState("");
  const [storageId, setStorageId] = useState("");
  const [storages, setStorages] = useState<Storage[]>([]);
  const [addMode, setAddMode] = useState<string>(AddMode.MAIN);
  const refresh = useTaskStore((state) => state.refresh);

  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;
    setPath("");
    setStorageId("");
    setAddMode(AddMode.MAIN);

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
  }, [open]);

  /** 打开系统目录选择框，选中后写入路径。 */
  async function pickDirectory() {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "选择文件夹",
      });
      if (typeof selected === "string") {
        setPath(selected);
      }
    } catch {
      // 纯网页预览没有 Tauri 插件，忽略。
    }
  }

  /** 确认后立即关闭弹框，再写入 SQLite 并刷新列表。 */
  async function handleOk() {
    const nextPath = path.trim();
    const storage = storages.find((item) => item.storageId === storageId);
    if (!nextPath || !storage) {
      return;
    }

    const user = await userService.get();
    const userId = user?.userId ?? "";

    if (addMode === AddMode.SUBDIRECTORY) {
      let directories;
      try {
        directories = await fileService.listSubdirectories(nextPath);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
        return;
      }

      if (directories.length === 0) {
        toast.error("该目录下没有子目录");
        return;
      }

      const pending: string[] = [];
      for (const directory of directories) {
        if (!(await taskService.exists(directory.path, userId))) {
          pending.push(directory.path);
        }
      }

      if (pending.length === 0) {
        toast.error("子目录都已被其他任务使用");
        return;
      }

      const skipped = directories.length - pending.length;
      onClose();
      for (const directoryPath of pending) {
        await taskService.add(directoryPath, storage.storageId, userId);
      }
      if (skipped > 0) {
        toast(`已跳过 ${skipped} 个已存在的子目录`);
      }
      await refresh();
      return;
    }

    if (await taskService.exists(nextPath, userId)) {
      toast.error("路径已被其他任务使用");
      return;
    }

    onClose();
    await taskService.add(nextPath, storage.storageId, userId);
    await refresh();
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>添加任务</DialogTitle>
          <DialogDescription className="sr-only">
            选择需要同步的本地目录和同步方式
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex gap-2">
            <Input
              value={path}
              placeholder="目录路径"
              onChange={(event) => setPath(event.target.value)}
            />
            <Button type="button" variant="outline" onClick={pickDirectory}>
              选择
            </Button>
          </div>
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
          <RadioGroup
            className="flex gap-5"
            value={addMode}
            onValueChange={setAddMode}
          >
            <Label className="flex cursor-pointer items-center gap-2">
              <RadioGroupItem value={AddMode.MAIN} />
              主目录
            </Label>
            <Label className="flex cursor-pointer items-center gap-2">
              <RadioGroupItem value={AddMode.SUBDIRECTORY} />
              子目录
            </Label>
          </RadioGroup>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            disabled={!path.trim() || !storageId}
            onClick={handleOk}
          >
            确定
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
