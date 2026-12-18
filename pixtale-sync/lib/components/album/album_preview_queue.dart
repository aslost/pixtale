import 'dart:async';

// 两个相册列表共用按需加载队列，快速滚动时优先最近进入视口的卡片。

class AlbumPreviewQueue {
  /// 由页面完成单项读取和错误处理。
  AlbumPreviewQueue(this.load, this.onReady);

  final Future<void> Function(String) load;
  final void Function() onReady;
  final _pending = <String>{};
  final _active = <String>{};
  final _loaded = <String>{};
  bool _disposed = false;

  /// 判断是否已尝试读取封面，包括无封面或读取失败的相册。
  bool ready(String id) => _loaded.contains(id);

  /// 同步更新相册后，下次构建对应卡片时重新读取。
  void invalidate(String id) => _loaded.remove(id);

  /// 列表构建时登记请求，限制滑动期间积压的数量。
  void request(String id) {
    if (_disposed || _loaded.contains(id) || _active.contains(id)) return;
    _pending.remove(id);
    _pending.add(id);
    if (_pending.length > 48) _pending.remove(_pending.first);
    _pump();
  }

  /// 单次最多并发读取十二项，优先取新请求。
  void _pump() {
    while (!_disposed && _pending.isNotEmpty && _active.length < 12) {
      final id = _pending.last;
      _pending.remove(id);
      _active.add(id);
      unawaited(
        load(id).whenComplete(() {
          _active.remove(id);
          if (_disposed) return;
          _loaded.add(id);
          onReady();
          _pump();
        }),
      );
    }
  }

  /// 关闭页面或替换列表时丢弃未开始的请求。
  void dispose() {
    _disposed = true;
    _pending.clear();
  }
}
