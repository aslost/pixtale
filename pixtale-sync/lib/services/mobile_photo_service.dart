import 'dart:io';

import 'package:media_store/media_store.dart';
import 'package:photo_manager/photo_manager.dart';
import 'package:pixtale_sync/models/photo.dart';
import 'package:pixtale_sync/request/request.dart';
import 'package:pixtale_sync/services/photo_service.dart';

// 使用 photo_manager 读取 Android 和 iOS 系统相册。

/// 移动端系统相册实现。
class MobilePhotoService extends PhotoService {
  /// 创建移动端照片服务。
  MobilePhotoService({this.background = false});

  /// 后台只使用用户已授予的权限，不从无界面的服务弹出授权窗口。
  final bool background;

  /// 前台请求图库权限，后台关闭插件的 Activity 权限检查。
  @override
  Future<void> checkPermission() async {
    if (background) {
      await PhotoManager.setIgnorePermissionCheck(true);
    } else {
      await super.checkPermission();
    }
  }

  /// Android 直接读取系统相册汇总，避免为每个文件创建媒体对象。
  @override
  Future<AlbumStats> albumStats(
    String albumId, {
    String? path,
    required Future<void> closed,
  }) async {
    if (!Platform.isAndroid) {
      return super.albumStats(albumId, path: path, closed: closed);
    }
    await checkPermission();
    final stats = await MediaStoreQuery.queryAlbumStats(
      albumId,
      closed: closed,
    );
    return AlbumStats(
      imageCount: stats['imageCount']!,
      imageBytes: stats['imageBytes']!,
      videoCount: stats['videoCount']!,
      videoBytes: stats['videoBytes']!,
    );
  }

  /// 读取系统相册。Android 一次 MediaStore 查询并按更新时间倒序。
  @override
  Future<List<PhotoAlbum>> listAlbums() async {
    final permission = await PhotoService.requestPhotoAccess();
    if (!permission.hasAccess) {
      throw const ApiException(
        'Photo access is required to choose albums',
        code: ApiException.photoPermission,
      );
    }
    if (Platform.isAndroid) {
      return albumsFromBuckets(await MediaStoreQuery.queryAlbums());
    }
    final albums = await PhotoManager.getAssetPathList(
      type: RequestType.common,
      filterOption: PhotoService.albumFilter(),
    );
    final result = <PhotoAlbum>[];
    for (final album in albums) {
      if (album.name.trim().isEmpty) continue;
      final count = await album.assetCountAsync;
      if (count > 0) {
        result.add(
          PhotoAlbum(
            id: album.id,
            name: album.name,
            entity: album,
            mediaCount: count,
          ),
        );
      }
    }
    return result;
  }

  /// 把 MediaStore 相册转成选择页使用的系统相册实体。
  static List<PhotoAlbum> albumsFromBuckets(List<MediaStoreAlbum> albums) {
    return [
      for (final album in albums)
        if (album.name.trim().isNotEmpty &&
            (album.count == null || album.count! > 0))
          PhotoAlbum(
            mediaCount: album.count,
            id: album.id,
            name: album.name,
            entity: AssetPathEntity(
              id: album.id,
              name: album.name,
              lastModified: album.modified <= 0
                  ? null
                  : DateTime.fromMillisecondsSinceEpoch(album.modified * 1000),
              type: RequestType.common,
              filterOption: PhotoService.albumFilter(),
            ),
          ),
    ];
  }
}
