// 这个模块定义存储配置相关枚举值。

const StorageStatusEnum = {
  NORMAL: 0,
  DISABLE: 1
} as const;

const StorageTypeEnum = {
  LOCAL: 1,
  S3: 2,
  TELEGRAM: 3,
  KV: 4
} as const;

const LOCAL_STORAGE_ID = 'local';
const KV_STORAGE_ID = 'KV';

type StorageType = (typeof StorageTypeEnum)[keyof typeof StorageTypeEnum];

const StorageTypeOptions = [
  { label: "local", value: StorageTypeEnum.LOCAL },
  { label: "objectStorage", value: StorageTypeEnum.S3 },
  { label: "telegram", value: StorageTypeEnum.TELEGRAM },
  { label: "kv", value: StorageTypeEnum.KV },
];

export { KV_STORAGE_ID, LOCAL_STORAGE_ID, StorageStatusEnum, StorageTypeEnum, StorageTypeOptions };
export type { StorageType };
