import { useEffect, useRef, useState } from "react";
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
import {
  DEFAULT_TASK_MAX_SIZE_MB,
  DEFAULT_TASK_MEDIA_TYPE,
  DEFAULT_TASK_MIN_SIZE_MB,
  isValidTaskSizeRange,
  normalizeTaskSizeMb,
  taskService,
  type TaskMediaType,
} from "../service/task";
import { storageService, type Storage } from "../service/storage";
import { userService } from "../service/user";
import { useTaskStore } from "../store/task";

// 添加任务弹窗：选择同步路径和存储。子目录会把第一层文件夹批量加为任务。

const AddMode = {
  MAIN: "main",
  SUBDIRECTORY: "subdirectory",
} as const;

const lastStorageIdKey = "pixtale-sync-last-task-storage-id";

/** 选项仍可用时恢复最近选中的存储 ID，否则留空。 */
function getSavedStorageId(storages: Storage[]): string {
  try {
    const savedId = localStorage.getItem(lastStorageIdKey);
    return storages.some((storage) => storage.storageId === savedId)
      ? savedId ?? ""
      : "";
  } catch {
    return "";
  }
}

type Props = {
  open: boolean;
  onClose: () => void;
};

/** 添加同步任务弹窗。 */
export default function AddTaskModal({ open, onClose }: Props) {
  const [path, setPath] = useState("");
  const [storageId, setStorageId] = useState("");
  const [storages, setStorages] = useState<Storage[]>([]);
  // 新任务的媒体类型和单文件大小范围。
  const [mediaType, setMediaType] = useState<TaskMediaType>(DEFAULT_TASK_MEDIA_TYPE);
  const [minSizeMb, setMinSizeMb] = useState(String(DEFAULT_TASK_MIN_SIZE_MB));
  const [maxSizeMb, setMaxSizeMb] = useState(String(DEFAULT_TASK_MAX_SIZE_MB));
  const storageWasSelected = useRef(false);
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
    setMediaType(DEFAULT_TASK_MEDIA_TYPE);
    setMinSizeMb(String(DEFAULT_TASK_MIN_SIZE_MB));
    setMaxSizeMb(String(DEFAULT_TASK_MAX_SIZE_MB));
    storageWasSelected.current = false;

    /** 先展示本地缓存，再使用服务端数据刷新存储选项。 */
    async function loadStorages() {
      const cached = await storageService.list();
      if (!cancelled) {
        setStorages(cached);
        if (!storageWasSelected.current) {
          setStorageId(getSavedStorageId(cached));
        }
      }

      try {
        const latest = await storageService.refresh();
        if (!cancelled) {
          setStorages(latest);
          if (!storageWasSelected.current) {
            setStorageId(getSavedStorageId(latest));
          }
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
    const minSize = normalizeTaskSizeMb(Number(minSizeMb));
    const maxSize = normalizeTaskSizeMb(Number(maxSizeMb));
    if (!isValidTaskSizeRange(minSize, maxSize)) {
      toast.error("最小文件不能大于最大文件");
      return;
    }

    try {
      localStorage.setItem(lastStorageIdKey, storage.storageId);
    } catch {
      // WebView 暂时无法访问 localStorage 时仍可继续添加任务。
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

      onClose();
      for (const directory of directories) {
        await taskService.add(
          directory.path,
          storage.storageId,
          userId,
          mediaType,
          minSize,
          maxSize,
        );
      }
      await refresh();
      return;
    }

    onClose();
    await taskService.add(
      nextPath,
      storage.storageId,
      userId,
      mediaType,
      minSize,
      maxSize,
    );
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
          <label className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>存储</span>
            <Select
              value={storageId}
              onValueChange={(value) => {
                storageWasSelected.current = true;
                setStorageId(value);
                try {
                  localStorage.setItem(lastStorageIdKey, value);
                } catch {
                  // WebView 暂时无法访问 localStorage 时仍可选择存储。
                }
              }}
            >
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
          <div className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>目录类型</span>
            <RadioGroup
              className="flex w-40 justify-between gap-2"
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
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            disabled={
              !path.trim() ||
              !storageId
            }
            onClick={handleOk}
          >
            确定
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
