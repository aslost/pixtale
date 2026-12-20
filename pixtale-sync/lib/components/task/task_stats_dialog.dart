import 'dart:async';

import 'package:flutter/material.dart';
import 'package:pixtale_sync/l10n/localizations.dart';
import 'package:pixtale_sync/models/photo.dart';
import 'package:pixtale_sync/models/task_preview.dart';
import 'package:pixtale_sync/request/request.dart';
import 'package:pixtale_sync/services/photo_service.dart';

// 按需显示任务对应的本地相册占用空间和文件数量。

class TaskStatsDialog extends StatefulWidget {
  /// 使用任务页面已有的本地媒体服务。
  const TaskStatsDialog({super.key, required this.task, required this.photos});

  final TaskPreview task;
  final PhotoService photos;

  /// 为本次打开创建独立的统计状态。
  @override
  State<TaskStatsDialog> createState() => _TaskStatsDialogState();
}

class _TaskStatsDialogState extends State<TaskStatsDialog> {
  /// 关闭后通知当前相册停止查询。
  final _closed = Completer<void>();

  /// 只在打开时扫描一次，避免同步进度刷新引发重复扫描。
  late final Future<AlbumStats> _stats = widget.photos.albumStats(
    widget.task.albumId,
    path: widget.task.path,
    closed: _closed.future,
  );

  /// 释放弹窗时取消尚未返回的统计。
  @override
  void dispose() {
    _closed.complete();
    super.dispose();
  }

  /// 按 1024 换算文件大小，去掉小数末尾的零。
  String _size(int bytes) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    var value = bytes.toDouble();
    var unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit++;
    }
    final amount = value
        .toStringAsFixed(2)
        .replaceFirst(RegExp(r'\.?0{1,2}$'), '');
    return '$amount ${units[unit]}';
  }

  /// 在固定的两列中对齐容量与数量，合计放在最前面。
  Widget _summary(BuildContext context, AlbumStats stats) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final colors = theme.colorScheme;

    /// 表头和数据行共用列宽，数字靠右对齐。
    TableRow row(String label, String count, String size, TextStyle? style) {
      return TableRow(
        children: [
          for (final (index, text) in [label, count, size].indexed)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Text(
                text,
                textAlign: index == 0 ? TextAlign.start : TextAlign.end,
                style: style,
              ),
            ),
        ],
      );
    }

    return Table(
      columnWidths: const {2: FlexColumnWidth(1.5)},
      defaultVerticalAlignment: TableCellVerticalAlignment.middle,
      border: TableBorder(
        horizontalInside: BorderSide(color: colors.outlineVariant),
      ),
      children: [
        row(
          '',
          l10n.fileCount,
          l10n.spaceUsed,
          theme.textTheme.labelLarge?.copyWith(color: colors.onSurfaceVariant),
        ),
        row(
          l10n.mediaTotal,
          stats.count.toString(),
          _size(stats.bytes),
          theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
        ),
        row(
          l10n.images,
          stats.imageCount.toString(),
          _size(stats.imageBytes),
          theme.textTheme.bodyMedium,
        ),
        row(
          l10n.fileTypeVideo,
          stats.videoCount.toString(),
          _size(stats.videoBytes),
          theme.textTheme.bodyMedium,
        ),
      ],
    );
  }

  /// 扫描期间允许关闭，读取失败时给出相册或权限提示。
  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final name = widget.task.albumName;
    return AlertDialog(
      scrollable: true,
      title: Text(name.isEmpty ? l10n.unnamedAlbum : name),
      content: SizedBox(
        width: 320,
        // 加载和结果共用高度，随系统字号放大，避免内容返回时弹窗跳动。
        height: 60 + MediaQuery.textScalerOf(context).scale(16) * 6,
        child: FutureBuilder<AlbumStats>(
          future: _stats,
          builder: (context, snapshot) {
            if (snapshot.hasError) {
              final error = snapshot.error;
              return Text(
                error is ApiException &&
                        error.code == ApiException.photoPermission
                    ? l10n.photoAccessRequired
                    : l10n.albumsLoadFailed,
              );
            }
            if (!snapshot.hasData) {
              return const Center(child: CircularProgressIndicator());
            }
            return SingleChildScrollView(
              child: _summary(context, snapshot.requireData),
            );
          },
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.done),
        ),
      ],
    );
  }
}
