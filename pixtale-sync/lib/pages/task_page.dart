import 'dart:async';
import 'dart:typed_data';
import 'dart:developer' as developer;
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:pixtale_sync/l10n/localizations.dart';
import 'package:pixtale_sync/components/album/album_desktop_picker.dart';
import 'package:pixtale_sync/components/album/album_mobile_picker.dart';
import 'package:pixtale_sync/components/album/album_preview_queue.dart';
import 'package:pixtale_sync/components/common/app_notice.dart';
import 'package:pixtale_sync/components/task/task_card.dart';
import 'package:pixtale_sync/components/task/task_stats_dialog.dart';
import 'package:pixtale_sync/models/photo.dart';
import 'package:pixtale_sync/models/task.dart';
import 'package:pixtale_sync/models/task_preview.dart';
import 'package:pixtale_sync/models/rule.dart';
import 'package:pixtale_sync/models/user.dart';
import 'package:pixtale_sync/providers/sync_provider.dart';
import 'package:pixtale_sync/providers/rule_provider.dart';
import 'package:pixtale_sync/services/photo_service.dart';
import 'package:pixtale_sync/services/foreground_sync_service.dart';
import 'package:pixtale_sync/services/rule_service.dart';
import 'package:pixtale_sync/services/sync_service.dart';
import 'package:pixtale_sync/services/task_service.dart';
import 'package:pixtale_sync/services/user_service.dart';

// 任务列表及来源相册选择界面。

/// 任务页面，展示用户添加的相册任务。
class TaskPage extends StatefulWidget {
  /// 创建任务页面。
  const TaskPage({
    super.key,
    this.taskService,
    this.photoService,
    this.ruleService,
    this.syncService,
    this.sync,
  });

  /// 可注入的持久化服务。
  final TaskService? taskService;

  /// 任务预览和选择页共用的照片来源。
  final PhotoService? photoService;

  /// 可注入的本地规则服务。
  final RuleService? ruleService;

  /// 可注入的同步服务。
  final SyncService? syncService;

  /// 与设置页共用的同步状态。为空时页面自己创建。
  final SyncProvider? sync;

  /// 创建任务页面状态。
  @override
  State<TaskPage> createState() => _TaskPageState();
}

/// 加载、刷新和展示任务来源相册。
class _TaskPageState extends State<TaskPage> {
  // 状态与依赖

  /// 任务卡片及来源相册预览。
  final List<TaskPreview> _tasks = [];

  /// 只为进入视口的任务读取封面和媒体数量。
  AlbumPreviewQueue? _previews;

  /// 按任务 ID 定位卡片，避免加载每张封面时遍历整个列表。
  final _indices = <String, int>{};

  /// 当前是否正从系统图库读取数据。
  bool _loading = false;

  /// 正在保存卡片操作，避免重复操作与同步同时开始。
  bool _editing = false;

  /// 页面使用的任务持久化服务。
  late final TaskService _service = widget.taskService ?? TaskService.instance;

  /// 弹窗首次打开时创建本地规则选择状态。
  RuleProvider? _ruleProvider;

  /// 取得当前页面复用的规则选择状态。
  RuleProvider get _rules => _ruleProvider ??= RuleProvider(
    widget.ruleService ?? RuleService.instance,
  );

  /// 同步启停和卡片实时进度。外部传入时由上层释放。
  late final SyncProvider _sync =
      widget.sync ??
      SyncProvider(
        service:
            widget.syncService ?? ForegroundSyncService.create(tasks: _service),
      );

  /// 是否由本页创建同步状态。
  late final bool _ownsSync = widget.sync == null;

  /// 当前平台的本地照片来源。
  late final PhotoService _photos =
      widget.photoService ?? PhotoService.create();

  /// 当前列表所属账户。
  User? _account;

  /// 账户变化时递增，防止旧异步结果覆盖新账户。
  int _taskVersion = 0;

  /// 已经提示过的权限失败，避免同步状态刷新时重复弹出。
  String? _permissionNotice;

  // 生命周期

  /// 启动时恢复已保存的任务。
  @override
  void initState() {
    super.initState();
    _sync.addListener(_onSyncChanged);
    UserService.changes.addListener(_onAccountChanged);
    RuleService.changes.addListener(_onTaskStateChanged);
    TaskService.changes.addListener(_onTaskStateChanged);
    _restoreTasks();
  }

  /// 页面释放时取消同步并移除状态监听。
  @override
  void dispose() {
    _previews?.dispose();
    _sync.removeListener(_onSyncChanged);
    UserService.changes.removeListener(_onAccountChanged);
    RuleService.changes.removeListener(_onTaskStateChanged);
    TaskService.changes.removeListener(_onTaskStateChanged);
    if (_ownsSync) _sync.dispose();
    _ruleProvider?.dispose();
    super.dispose();
  }

  // 事件处理

  /// 刷新规则、失效状态，以及同步写入的封面和张数。保留卡片同步进度。
  Future<void> _onTaskStateChanged() async {
    final account = _account;
    if (account == null) return;
    final version = _taskVersion;
    try {
      final records = await _service.list(
        account: account,
        includeCovers: false,
      );
      if (!mounted || version != _taskVersion || !_isCurrentAccount(account)) {
        return;
      }
      final byId = {for (final task in records) task.albumId: task};
      setState(() {
        for (var index = 0; index < _tasks.length; index++) {
          final current = _tasks[index];
          final task = byId[current.albumId];
          if (task == null) continue;
          if (current.count != task.photoCount ||
              current.isInvalid != task.isInvalid) {
            _previews?.invalidate(current.albumId);
          }
          _tasks[index] = TaskPreview(
            albumId: current.albumId,
            albumName: task.albumName,
            count: task.photoCount,
            cover: current.cover,
            completedCount: current.completedCount,
            ruleName: _ruleName(task),
            ruleMissing: _ruleMissing(task),
            path: current.path,
            isInvalid: task.isInvalid,
          );
        }
      });
    } catch (error, stackTrace) {
      developer.log(
        'Cannot refresh task rule',
        name: 'pixtale_sync.gallery',
        error: error,
        stackTrace: stackTrace,
      );
    }
  }

  /// 账户变化时立即清空旧卡片，停止同步后恢复当前账户任务。
  Future<void> _onAccountChanged() async {
    final version = ++_taskVersion;
    setState(() {
      _account = null;
      _tasks.clear();
      _previews?.dispose();
      _indices.clear();
      _sync.progress.clear();
      _loading = true;
    });
    await _sync.stop();
    if (!mounted || version != _taskVersion) return;
    _sync.progress.clear();
    await _restoreTasks();
  }

  /// 通过同一个按钮开启或停止全部相册同步。
  Future<void> _toggleSync() async {
    if (_loading || _editing || _sync.restoring) return;
    if (_sync.active) {
      await _sync.stop();
    } else {
      await _sync.start();
    }
  }

  /// 空闲时编辑规则、置顶或删除任务。
  Future<void> _onTaskAction(String albumId, TaskAction action) async {
    if (_sync.active || _sync.restoring || _loading || _editing) return;
    final account = _account;
    if (account == null) return;
    setState(() => _editing = true);
    try {
      switch (action) {
        case TaskAction.edit:
          await _editTask(albumId, account);
          return;
        case TaskAction.pin:
          await _service.pin(albumId, account: account);
        case TaskAction.remove:
          await _service.remove(albumId, account: account);
          _sync.progress.remove(albumId);
      }
      if (!mounted || !_isCurrentAccount(account)) return;
      await _refreshTasks();
    } catch (_) {
      if (mounted) _showMessage(AppLocalizations.of(context).actionFailed);
    } finally {
      if (mounted) setState(() => _editing = false);
    }
  }

  /// 复用规则选择弹窗，保存目标规则后静默更新卡片。
  Future<void> _editTask(String albumId, User account) async {
    final records = await _service.list(account: account, includeCovers: false);
    if (!mounted || !_isCurrentAccount(account)) return;
    final task = records.where((item) => item.albumId == albumId).firstOrNull;
    if (task == null) return;
    _rules.select(task.ruleId);
    await _rules.load();
    if (!mounted || !_isCurrentAccount(account)) return;
    final rule = await showDialog<Rule>(
      context: context,
      builder: (_) => _TaskRuleDialog(rules: _rules, editing: true),
    );
    if (rule == null ||
        rule.id == task.ruleId ||
        !mounted ||
        !_isCurrentAccount(account)) {
      return;
    }
    await _service.updateRule(albumId, rule.id, account: account);
    if (!mounted || !_isCurrentAccount(account)) return;
    setState(() {
      final index = _tasks.indexWhere((item) => item.albumId == albumId);
      if (index == -1) return;
      final current = _tasks[index];
      _tasks[index] = TaskPreview(
        albumId: current.albumId,
        albumName: current.albumName,
        count: current.count,
        cover: current.cover,
        completedCount: current.completedCount,
        ruleName: rule.name,
        ruleMissing: false,
        path: current.path,
        isInvalid: current.isInvalid,
      );
    });
    await _onTaskStateChanged();
  }

  /// 刷新同步图标和进度。开始同步时权限被拒，用顶部提示告诉用户。
  void _onSyncChanged() {
    if (!mounted) return;
    final message = _sync.error;
    if (message != null && _isPermissionMessage(message)) {
      if (_permissionNotice != message) {
        _permissionNotice = message;
        _showMessage(_visiblePermissionMessage(message));
      }
    } else {
      _permissionNotice = null;
    }
    setState(() {});
  }

  /// 先选择目标规则，再打开由页面自行加载数据的相册选择页。
  Future<void> _openAddTask() async {
    if (_loading || _editing) return;
    if (_sync.active || _sync.restoring) {
      _showSyncNotice();
      return;
    }
    final account = _account!;
    _rules.select(null);
    await _rules.load();
    if (!mounted || !_isCurrentAccount(account)) return;
    final rule = await showDialog<Rule>(
      context: context,
      builder: (_) => _TaskRuleDialog(rules: _rules),
    );
    if (rule == null || !mounted || !_isCurrentAccount(account)) return;
    await _openAlbumPicker(rule, account);
  }

  /// 打开相册选择页，并为选中的规则添加相册任务。
  Future<void> _openAlbumPicker(Rule rule, User account) async {
    final isDesktop =
        Platform.environment['FLUTTER_TEST'] != 'true' &&
        (Platform.isWindows || Platform.isMacOS || Platform.isLinux);
    final ids = _indices.keys.toSet();
    final selected = isDesktop
        ? await AlbumDesktopPicker.pickAlbums(selectedIds: ids)
        : await Navigator.of(context).push<List<PhotoAlbum>>(
            MaterialPageRoute(
              builder: (_) =>
                  AlbumMobilePicker(selectedIds: ids, photoService: _photos),
            ),
          );
    if (selected == null ||
        (isDesktop && selected.isEmpty) ||
        !mounted ||
        !_isCurrentAccount(account)) {
      return;
    }
    setState(() => _editing = true);
    try {
      await _service.saveAlbums(
        selected,
        rule: rule,
        account: account,
        replace: !isDesktop,
      );
      if (!mounted || !_isCurrentAccount(account)) return;
      await _refreshTasks();
    } catch (error, stackTrace) {
      developer.log(
        'Failed to save selected albums',
        name: 'pixtale_sync.gallery',
        error: error,
        stackTrace: stackTrace,
      );
      if (mounted) {
        final l10n = AppLocalizations.of(context);
        _showMessage(isDesktop ? l10n.addFolderFailed : l10n.addAlbumsFailed);
      }
    } finally {
      if (mounted) setState(() => _editing = false);
    }
  }

  // 内部方法

  /// 确认选择和异步刷新仍属于当前登录会话。
  bool _isCurrentAccount(User account) =>
      _account?.endpoint == account.endpoint &&
      _account?.userId == account.userId &&
      _account?.token == account.token;

  /// 先恢复任务缓存，再在后台刷新系统相册信息。
  Future<void> _restoreTasks() async {
    final version = _taskVersion;
    setState(() => _loading = true);
    try {
      await _refreshTasks();
    } catch (error, stackTrace) {
      developer.log(
        'Failed to restore tasks',
        name: 'pixtale_sync.gallery',
        error: error,
        stackTrace: stackTrace,
      );
    } finally {
      if (mounted && version == _taskVersion) {
        setState(() => _loading = false);
      }
    }
  }

  /// 先恢复轻量的任务列表，封面与最新数量由卡片进入视口时读取。
  Future<void> _refreshTasks() async {
    final version = _taskVersion;
    final account = await _service.currentUser();
    final records = account == null
        ? <Task>[]
        : await _service.list(account: account, includeCovers: false);
    if (!mounted || version != _taskVersion) return;
    final previous = {for (final task in _tasks) task.albumId: task.cover};
    _previews?.dispose();
    Future<void>? permission;
    late final AlbumPreviewQueue queue;
    queue = AlbumPreviewQueue((id) async {
      if (account == null) return;
      final index = _indices[id]!;
      final record = records[index];

      /// 切换账号或重排任务后，旧请求不得覆盖新卡片。
      bool current() =>
          mounted && _previews == queue && version == _taskVersion;
      try {
        final cached = await _service.cachedCover(id, account: account);
        if (!current()) return;
        if (!_sameCover(cached, _tasks[index].cover)) {
          setState(
            () => _tasks[index] = _tasks[index].withMedia(cover: cached),
          );
        }
        await (permission ??= _photos.checkPermission());
        if (!current()) return;
        final album = await _service.readAlbum(
          record,
          _photos,
          account: account,
        );
        if (!current()) return;
        final info = await _photos.getInfo(album);
        if (!current()) return;
        final preview = _tasks[index];
        if (preview.albumName == info.album.name &&
            preview.count == info.count &&
            _sameCover(preview.cover, info.cover)) {
          return;
        }
        await _service.updateInfo(
          id,
          albumName: info.album.name,
          photoCount: info.count,
          cover: info.cover,
          account: account,
          notify: false,
        );
        if (!current()) return;
        _tasks[index] = _tasks[index].withMedia(
          cover: info.cover,
          name: info.album.name,
          count: info.count,
        );
      } catch (error, stackTrace) {
        developer.log(
          'Cannot refresh saved album $id',
          name: 'pixtale_sync.gallery',
          error: error,
          stackTrace: stackTrace,
        );
      }
    }, () => setState(() {}));
    setState(() {
      _previews = queue;
      _account = account;
      _indices.clear();
      _tasks.clear();
      for (final record in records) {
        _indices[record.albumId] = _tasks.length;
        _tasks.add(_previewFromTask(record, previous[record.albumId]));
      }
      _sync.progress.removeWhere((id, _) => !_indices.containsKey(id));
    });
  }

  /// 将任务表中的缓存转换为可直接渲染的卡片数据。
  TaskPreview _previewFromTask(Task task, Uint8List? cover) => TaskPreview(
    albumId: task.albumId,
    albumName: task.albumName,
    count: task.photoCount,
    cover: cover,
    completedCount: task.completedCount,
    ruleName: _ruleName(task),
    ruleMissing: _ruleMissing(task),
    path: task.path,
    isInvalid: task.isInvalid,
  );

  /// 将任务的规则关联结果转换为卡片显示名称。
  String _ruleName(Task task) {
    final l10n = AppLocalizations.of(context);

    return task.ruleName ?? l10n.ruleUnavailable;
  }

  /// 判断任务是否因规则关联失败而需要红色提示。
  bool _ruleMissing(Task task) => task.ruleName == null;

  /// 判断封面字节是否相同，避免相同图片重新创建图片源。
  bool _sameCover(Uint8List? first, Uint8List? second) {
    if (identical(first, second)) return true;
    if (first == null || second == null || first.length != second.length) {
      return false;
    }
    for (var index = 0; index < first.length; index++) {
      if (first[index] != second[index]) return false;
    }
    return true;
  }

  /// 添加和卡片操作共用一条同步拦截提示。
  void _showSyncNotice() {
    _showMessage(AppLocalizations.of(context).stopSyncFirst);
  }

  /// 同步失败文案用固定英文识别，界面再翻成当前语言。
  /// 通知提示写的是 Notifications，不含 permission，也要弹出来。
  bool _isPermissionMessage(String message) {
    final text = message.toLowerCase();
    return text.contains('permission') ||
        text.contains('photo access') ||
        text.contains('notification');
  }

  /// 把捕获到的权限失败翻成当前语言，其他原文不改。
  String _visiblePermissionMessage(String message) {
    final l10n = AppLocalizations.of(context);
    final text = message.toLowerCase();
    if (text.contains('notification')) {
      return l10n.notificationPermissionRequired;
    }
    if (text.contains('photo access')) {
      return l10n.photoAccessRequired;
    }
    return message;
  }

  /// 显示简短提示。
  void _showMessage(String message) {
    AppNotice.show(context, message);
  }

  // 页面渲染

  /// 构建任务页面及卡片列表。
  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(AppLocalizations.of(context).tasks),
        actions: [
          IconButton(
            onPressed: _loading || _editing ? null : _openAddTask,
            icon: const Icon(Icons.add),
          ),
          const SizedBox(width: 8),
        ],
      ),
      body: _tasks.isEmpty
          ? const SizedBox.shrink()
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
              itemCount: _tasks.length,
              separatorBuilder: (_, _) => const SizedBox(height: 10),
              itemBuilder: (context, index) {
                final preview = _tasks[index];
                _previews!.request(preview.albumId);
                final progress = _sync.progress[preview.albumId];
                return TaskCard(
                  coverReady: _previews!.ready(preview.albumId),
                  key: ValueKey(preview.albumId),
                  preview: preview,
                  completed: progress?.completed ?? preview.completedCount,
                  total: progress?.total ?? preview.count,
                  ruleName: preview.ruleName,
                  ruleMissing: preview.ruleMissing,
                  syncing: _sync.currentAlbumId == preview.albumId,
                  enabled:
                      !_sync.active &&
                      !_sync.restoring &&
                      !_loading &&
                      !_editing,
                  onBlocked: _sync.active || _sync.restoring
                      ? _showSyncNotice
                      : null,
                  onTap: () => showDialog<void>(
                    context: context,
                    builder: (_) =>
                        TaskStatsDialog(task: preview, photos: _photos),
                  ),
                  onSelected: (action) =>
                      _onTaskAction(preview.albumId, action),
                );
              },
            ),
      floatingActionButton: FloatingActionButton(
        backgroundColor: _sync.active
            ? const Color(0xFFF97810)
            : const Color(0xFF9C9C9C),
        foregroundColor: Colors.white,
        onPressed:
            _loading ||
                _editing ||
                _tasks.isEmpty ||
                _sync.stopping ||
                _sync.restoring
            ? null
            : _toggleSync,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        child: Icon(
          _sync.active ? Icons.stop : Icons.play_arrow,
          color: Colors.white,
          size: 28,
        ),
      ),
    );
  }
}

// 私有组件

/// 添加或编辑任务时共用的规则选择弹窗。
class _TaskRuleDialog extends StatelessWidget {
  /// 创建共享页面规则缓存的弹窗。
  const _TaskRuleDialog({required this.rules, this.editing = false});

  /// 本地规则列表与当前单选项。
  final RuleProvider rules;

  /// 编辑时保存规则，添加时继续选择相册。
  final bool editing;

  /// 切换目标规则。
  void _selectRule(String? id) => rules.select(id);

  /// 返回选定规则供页面保存或继续选择相册。
  void _confirm(BuildContext context) =>
      Navigator.of(context).pop(rules.selected);

  /// 构建规则选择框和右下角文字按钮。
  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: rules,
      builder: (context, _) => AlertDialog(
        title: Text(editing ? l10n.editTask : l10n.addTask),
        content: SizedBox(
          width: 320,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              InputDecorator(
                decoration: InputDecoration(labelText: l10n.syncRule),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    value: rules.selectedId,
                    isExpanded: true,
                    hint: Text(
                      rules.items.isEmpty && rules.error == null
                          ? l10n.noRuleAvailable
                          : l10n.chooseRule,
                    ),
                    items: [
                      for (final rule in rules.items)
                        DropdownMenuItem(
                          value: rule.id,
                          child: Text(
                            rule.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                    ],
                    onChanged: _selectRule,
                  ),
                ),
              ),
              const SizedBox(height: 8),
              if (rules.error != null)
                Text(
                  rules.error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
            ],
          ),
        ),
        actions: [
          if (editing)
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: Text(l10n.cancel),
            ),
          TextButton(
            onPressed: rules.selected == null ? null : () => _confirm(context),
            child: Text(editing ? l10n.save : l10n.chooseAlbums),
          ),
        ],
      ),
    );
  }
}
