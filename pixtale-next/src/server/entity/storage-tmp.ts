import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { FileTypeEnum } from '@/server/enums/file-enum';

// 直传临时文件。生成上传地址时写入，入库后删除，超时由定时任务清理。

export const storageTmpTab = sqliteTable('storage_tmp', {
  tmpId: text('tmp_id').primaryKey().notNull(), // 临时记录id
  key: text('key').notNull(), // 存储key
  type: integer('type').notNull().default(FileTypeEnum.ORIGINAL), // 文件类型 1原图 2高清图 3缩图
  userId: text('user_id').notNull(), // 上传用户id
  storageId: text('storage_id').notNull(), // 存储配置id，清理远端文件时使用
  createTime: text('create_time').notNull(), // 创建时间 ISO UTC
});

export type StorageTmp = typeof storageTmpTab.$inferSelect;
export type StorageTmpInto = typeof storageTmpTab.$inferInsert;
