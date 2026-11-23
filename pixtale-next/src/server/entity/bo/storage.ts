// 这个模块定义存储配置接口入参对象。

interface StorageSetTopBo {
  storageId: string;
}

interface StorageToggleStatusBo {
  storageId: string;
}

interface StorageDeleteBo {
  storageId: string;
}

interface StorageGetUploadUrlBo {
  storageId: string;
  name: string;
  type?: string | null;
}

export type { StorageDeleteBo, StorageGetUploadUrlBo, StorageSetTopBo, StorageToggleStatusBo };
