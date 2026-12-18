import 'dart:async';
import 'dart:developer' as developer;

import 'package:flutter/material.dart';
import 'package:lpinyin/lpinyin.dart';
import 'package:pixtale_sync/components/album/album_preview_queue.dart';
import 'package:pixtale_sync/l10n/localizations.dart';
import 'package:pixtale_sync/models/photo.dart';
import 'package:pixtale_sync/models/task_preview.dart';
import 'package:pixtale_sync/request/request.dart';
import 'package:pixtale_sync/services/photo_service.dart';

// 从设备相册中勾选需要添加的任务来源。

/// 从设备相册中勾选需要添加的任务来源。
class AlbumMobilePicker extends StatefulWidget {
  /// 创建相册选择页。
  const AlbumMobilePicker({
    super.key,
    required this.selectedIds,
    this.photoService,
  });

  /// 当前任务中的相册 ID，打开时默认勾选。
  final Set<String> selectedIds;

  /// 可替换的本地照片服务。
  final PhotoService? photoService;

  /// 创建相册选择页状态。
  @override
  State<AlbumMobilePicker> createState() => _AlbumMobilePickerState();
}

/// 管理相册选择页的勾选状态和预览加载。
class _AlbumMobilePickerState extends State<AlbumMobilePicker> {
  // 状态与依赖

  /// 可选相册预览。
  final List<TaskPreview> _albums = [];

  /// 相册 ID 与系统相册实体的对应关系，供列表项按需读取预览。
  final Map<String, PhotoAlbum> _albumEntities = {};

  /// 列表项进入视口后按需读取。
  late final _previews = AlbumPreviewQueue(_loadPreview, () => setState(() {}));

  /// 已知的媒体数量，排序时无需加载所有封面。
  final Map<String, int> _counts = {};

  /// 名称对应的小写无声调拼音，切换排序时复用转换结果。
  final Map<String, String> _nameKeys = {};

  /// 当前排序方式，默认保留服务返回的原始顺序。
  _AlbumSort _sort = _AlbumSort.original;

  /// 合并重复的数量读取请求。
  Future<void>? _countOperation;

  /// 旧版插件缺少合计数量时，先补齐统计再允许全选和确认。
  bool _checkingCounts = false;

  /// 当前勾选的相册 ID。
  late final Set<String> _selectedIds = Set.of(widget.selectedIds);

  /// 是否正在读取系统相册。
  bool _loading = true;

  /// 读取相册失败时显示的错误信息。
  String? _error;

  // 生命周期

  /// 进入页面后立即开始读取相册数据。
  @override
  void initState() {
    super.initState();
    _loadAlbums();
  }

  /// 结束等待中的预览请求。
  @override
  void dispose() {
    _previews.dispose();
    super.dispose();
  }

  // 事件处理

  /// 取消选择并返回任务页。
  void _cancel() => Navigator.of(context).pop();

  /// 只补查没有数量的相册，复用排序的统计请求，避免批量加载封面。
  Future<void> _ensureCounts() async {
    setState(() => _checkingCounts = true);
    try {
      await (_countOperation ??= _loadCounts().whenComplete(
        () => _countOperation = null,
      ));
    } finally {
      if (mounted) setState(() => _checkingCounts = false);
    }
  }

  /// 以最新数量返回勾选结果，忽略已清空的相册。
  Future<void> _confirm() async {
    if (_selectedIds.any((id) => !_counts.containsKey(id))) {
      await _ensureCounts();
      if (!mounted) return;
      if (_selectedIds.any((id) => !_counts.containsKey(id))) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(AppLocalizations.of(context).albumsLoadFailed),
          ),
        );
        return;
      }
    }
    final selected = <PhotoAlbum>[];
    for (final preview in _albums) {
      final id = preview.albumId;
      final count = _counts[id] ?? 0;
      if (!_selectedIds.contains(id) || count <= 0) continue;
      final album = _albumEntities[id]!;
      selected.add(
        PhotoAlbum(
          id: id,
          name: album.name,
          entity: album.entity,
          directory: album.directory,
          path: album.path,
          mediaCount: count,
        ),
      );
    }
    Navigator.of(context).pop(selected);
  }

  /// 选中范围包含屏幕外的相册。
  bool get _allSelected =>
      _albums.isNotEmpty && _selectedIds.length == _albumEntities.length;

  /// 全选或清空整份列表，点击完成时才保存。
  Future<void> _toggleAll() async {
    if (_allSelected) {
      setState(_selectedIds.clear);
      return;
    }
    if (_counts.length < _albumEntities.length) {
      await _ensureCounts();
      if (!mounted) return;
    }
    setState(() => _selectedIds.addAll(_counts.keys));
  }

  /// 切换单个相册，包括已经添加的任务。
  void _toggleAlbum(String id) {
    setState(() {
      if (_selectedIds.contains(id)) {
        _selectedIds.remove(id);
      } else {
        _selectedIds.add(id);
      }
    });
  }

  /// 切换排序；数量补齐后统一重排，避免每读完一个相册就跳动。
  Future<void> _changeSort(_AlbumSort sort) async {
    setState(() {
      _sort = sort;
      if (!sort.byCount) _sortAlbums();
    });
    if (!sort.byCount || _loading) return;
    await (_countOperation ??= _loadCounts().whenComplete(() {
      _countOperation = null;
    }));
    if (mounted && _sort.byCount) setState(_sortAlbums);
  }

  /// 打开或关闭排序菜单。
  void _toggleSortMenu(MenuController controller) {
    if (controller.isOpen) {
      controller.close();
    } else {
      controller.open();
    }
  }

  // 内部方法

  /// 缓存中文拼音和英文小写名称，原始相册名仍用于展示。
  String _nameKey(String name) => _nameKeys.putIfAbsent(
    name,
    () => PinyinHelper.getPinyinE(
      name,
      separator: '',
      format: PinyinFormat.WITHOUT_TONE,
    ).toLowerCase(),
  );

  /// 默认恢复服务返回的顺序，其他排序按数量或名称比较。
  void _sortAlbums() {
    if (_sort == _AlbumSort.original) {
      final previews = {for (final album in _albums) album.albumId: album};
      _albums
        ..clear()
        ..addAll(_albumEntities.keys.map((id) => previews[id]!));
      return;
    }
    _albums.sort((first, second) {
      if (_sort.byCount) {
        final firstCount = _counts[first.albumId];
        final secondCount = _counts[second.albumId];
        if (firstCount == null && secondCount != null) return 1;
        if (firstCount != null && secondCount == null) return -1;
        if (firstCount != null && secondCount != null) {
          final result = firstCount.compareTo(secondCount);
          if (result != 0) {
            return _sort == _AlbumSort.countAscending ? result : -result;
          }
        }
      }
      final result = _nameKey(first.albumName)
          .compareTo(_nameKey(second.albumName));
      if (result == 0) return first.albumId.compareTo(second.albumId);
      return _sort == _AlbumSort.nameDescending ? -result : result;
    });
  }

  /// 最多同时读取四个相册的统计，不提前读取屏幕外的封面。
  Future<void> _loadCounts() async {
    final pending = _albumEntities.values
        .where((album) => !_counts.containsKey(album.id))
        .toList()
        .iterator;

    /// 每个读取者取下一个相册，页面关闭后停止追加请求。
    Future<void> readNext() async {
      while (mounted && pending.moveNext()) {
        final album = pending.current;
        try {
          final count = await _photoService.countMedia(album);
          if (!mounted) return;
          if (!_albumEntities.containsKey(album.id)) continue;
          setState(() => _recordCount(album.id, count));
        } catch (error, stackTrace) {
          developer.log(
            'Failed to count album ${album.name}',
            name: 'pixtale_sync.gallery',
            error: error,
            stackTrace: stackTrace,
          );
        }
      }
    }

    await Future.wait(List.generate(4, (_) => readNext()));
  }

  /// 相册在查询后被清空时，同步移出列表、排序和全选范围。
  void _recordCount(String id, int count) {
    if (count > 0) {
      _counts[id] = count;
      return;
    }
    _counts.remove(id);
    _selectedIds.remove(id);
    _albumEntities.remove(id);
    _albums.removeWhere((album) => album.albumId == id);
  }

  /// 请求权限并加载相册名称，预览信息由列表项按需读取。
  Future<void> _loadAlbums() async {
    try {
      final albums = await _photoService.listAlbums();
      if (!mounted) return;
      setState(() {
        for (final album in albums) {
          if (!album.selectable) continue;
          _albumEntities[album.id] = album;
          final count = album.mediaCount;
          if (count != null) _counts[album.id] = count;
          _albums.add(
            TaskPreview(
              albumId: album.id,
              albumName: album.name,
              count: count ?? 0,
            ),
          );
        }
        _selectedIds.retainAll(_albumEntities.keys);
        _sortAlbums();
        _loading = false;
      });
      if (_sort.byCount) unawaited(_changeSort(_sort));
    } catch (error, stackTrace) {
      developer.log(
        'Failed to load photo albums',
        name: 'pixtale_sync.gallery',
        error: error,
        stackTrace: stackTrace,
      );
      if (mounted) {
        final l10n = AppLocalizations.of(context);
        setState(() {
          _error = ApiException.isPhotoPermissionError(error)
              ? l10n.photoAccessRequired
              : l10n.albumsLoadFailed;
          _loading = false;
        });
      }
    }
  }

  /// 更新单个相册的数量和封面，不阻塞整个选择列表。
  Future<void> _loadPreview(String albumId) async {
    final album = _albumEntities[albumId];
    if (album == null) return;
    try {
      final preview = await _createPreview(album);
      if (!mounted) return;
      final index = _albums.indexWhere((item) => item.albumId == albumId);
      if (index == -1) return;
      _albums[index] = preview;
      _recordCount(albumId, preview.count);
    } catch (error, stackTrace) {
      developer.log(
        'Failed to load album preview for ${album.name}',
        name: 'pixtale_sync.gallery',
        error: error,
        stackTrace: stackTrace,
      );
    }
  }

  /// 读取单个相册的媒体数量和最新封面。
  Future<TaskPreview> _createPreview(PhotoAlbum album) async {
    final info = await _photoService.getInfo(album, imagesOnly: false);
    return TaskPreview(
      albumId: info.album.id,
      albumName: info.album.name,
      count: info.count,
      cover: info.cover,
      path: info.album.path,
    );
  }

  /// 当前页面使用的照片服务。
  late final PhotoService _photoService =
      widget.photoService ?? PhotoService.create();

  // 页面渲染

  /// 构建相册选择列表。
  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.chooseAlbums),
        leading: IconButton(onPressed: _cancel, icon: const Icon(Icons.close)),
        actions: [
          MenuAnchor(
            menuChildren: [
              for (final sort in _AlbumSort.values)
                MenuItemButton(
                  onPressed: () => _changeSort(sort),
                  trailingIcon: _sort == sort
                      ? const Icon(Icons.check, size: 18)
                      : const SizedBox(width: 18),
                  child: Text(sort.label(l10n)),
                ),
            ],
            builder: (context, controller, _) => IconButton(
              onPressed: _loading ? null : () => _toggleSortMenu(controller),
              icon: const Icon(Icons.sort),
            ),
          ),
          IconButton(
            tooltip: _allSelected ? l10n.deselectAll : l10n.selectAll,
            onPressed: _albums.isEmpty || _checkingCounts ? null : _toggleAll,
            icon: Icon(_allSelected ? Icons.deselect : Icons.select_all),
          ),
          TextButton(
            onPressed: _loading || _checkingCounts || _error != null
                ? null
                : _confirm,
            child: Text(l10n.done),
          ),
          const SizedBox(width: 8),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
          ? Center(child: Text(_error!))
          : _albums.isEmpty
          ? Center(child: Text(l10n.noPhotoAlbums))
          : ListView.separated(
              itemCount: _albums.length,
              findItemIndexCallback: (key) {
                final index = _albums.indexWhere(
                  (album) => ValueKey(album.albumId) == key,
                );
                return index == -1 ? null : index;
              },
              separatorBuilder: (_, _) => const Divider(height: 1, indent: 84),
              itemBuilder: (context, index) {
                final preview = _albums[index];
                _previews.request(preview.albumId);
                final coverReady = _previews.ready(preview.albumId);
                final selected = _selectedIds.contains(preview.albumId);
                return ListTile(
                  key: ValueKey(preview.albumId),
                  contentPadding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 6,
                  ),
                  leading: SizedBox.square(
                    dimension: 56,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(6),
                      child: !coverReady
                          ? const ColoredBox(color: Colors.white)
                          : preview.cover == null
                          ? const ColoredBox(
                              color: Color(0xFFE9ECEF),
                              child: Icon(Icons.photo_outlined),
                            )
                          : Image.memory(
                              preview.cover!,
                              fit: BoxFit.cover,
                              gaplessPlayback: true,
                            ),
                    ),
                  ),
                  title: Text(
                    preview.albumName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  // 空白文字保留相同的行高和基线，数量加载后名称不位移。
                  subtitle: Text(
                    _counts.containsKey(preview.albumId)
                        ? '${_counts[preview.albumId]}'
                        : ' ',
                  ),
                  trailing: Checkbox(
                    value: selected,
                    onChanged: _checkingCounts
                        ? null
                        : (_) => _toggleAlbum(preview.albumId),
                  ),
                  onTap: _checkingCounts
                      ? null
                      : () => _toggleAlbum(preview.albumId),
                );
              },
            ),
    );
  }
}

/// 相册选择列表支持的排序方式。
enum _AlbumSort {
  original,
  nameAscending,
  nameDescending,
  countAscending(byCount: true),
  countDescending(byCount: true);

  /// 定义是否需要统计数量。
  const _AlbumSort({this.byCount = false});

  final bool byCount;

  /// 当前语言下的菜单文字。
  String label(AppLocalizations l10n) => switch (this) {
    original => l10n.sortDefault,
    nameAscending => l10n.sortNameAsc,
    nameDescending => l10n.sortNameDesc,
    countAscending => l10n.sortCountAsc,
    countDescending => l10n.sortCountDesc,
  };
}
