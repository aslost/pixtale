import 'dart:io';

import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:mime/mime.dart';
import 'package:pixtale_sync/models/storage.dart';
import 'package:pixtale_sync/models/sync.dart';
import 'package:pixtale_sync/request/request.dart';
import 'package:pixtale_sync/request/sync.dart';
import 'package:pixtale_sync/services/windows_media.dart';

// 每个 Edge 文件单独持有签名、派生图与入库参数，重试时复用成功步骤。

class EdgeUpload {
  /// 绑定本次同步的文件、锁和停止检查。
  EdgeUpload(
    this.api,
    this.photo,
    this.file,
    this.albumId,
    this.storage,
    this.lock,
    this.checkStopped, {
    WindowsMedia? windowsMedia,
  }) : _windows = windowsMedia;

  final WindowsMedia? _windows;

  static const _channel = MethodChannel('pixtale_sync/media_store');
  static const _s3 = 2;
  final SyncApi api;
  final SyncPhoto photo;
  final File file;
  final String albumId;
  final Storage storage;
  final String lock;
  final void Function() checkStopped;
  late final String _sha1;
  late final String _type;
  late final Map<String, dynamic> _fields;
  Directory? _directory;
  Map<String, dynamic>? _commit;

  /// 停止原生媒体计算，网络请求由同步服务关闭客户端时取消。
  static Future<void> cancel() => _channel.invokeMethod<void>('cancelMedia');

  /// 沿用当前账户和可取消的 JSON 请求。
  Future<Map<String, dynamic>> _post(String path, Map<String, dynamic> body) {
    checkStopped();
    return post(
      path,
      baseUrl: api.user.endpoint,
      client: api.client,
      token: api.user.token,
      body: body,
    );
  }

  /// 只对已经领取的待上传原件计算校验和。
  Future<void> checksum() async {
    checkStopped();
    _sha1 = _windows == null
        ? (await _channel.invokeMethod<String>('sha1', {'path': file.path}))!
        : await _windows.checksum(file, checkStopped);
  }

  /// 与 Web 一样先查重，重复时由服务端补相册关联。
  Future<bool> exists() async {
    final data = await _post('/api/photo/exists', {
      'checksum': _sha1,
      'name': photo.name,
      'albumId': albumId,
    });
    return data['duplicate'] == true;
  }

  /// 原生层生成两个文件，仅把尺寸、哈希和 EXIF 传回 Dart。
  Future<void> derive() async {
    _type = photo.mimeType == 'application/octet-stream'
        ? await photo.asset?.mimeTypeAsync ??
              lookupMimeType(photo.name) ??
              photo.mimeType
        : photo.mimeType;
    final directory = await Directory.systemTemp.createTemp('pixtale-edge-');
    _directory = directory;
    checkStopped();
    final video =
        _type.startsWith('video/') ||
        (!_type.startsWith('image/') && !isAllowedImageName(photo.name));
    final derived = _windows != null
        ? await _windows.derive(file, directory, video, checkStopped)
        : await _channel.invokeMapMethod<String, dynamic>('derive', {
            'path': file.path,
            'directory': directory.path,
            'video': video,
          });
    _fields = {
      'lock': lock,
      'albumId': albumId,
      'storageId': storage.id,
      'lastModified': photo.effectiveModifiedDateTime.millisecondsSinceEpoch,
      'sha1': _sha1,
      ...derived!,
    };
  }

  /// S3 直传三个文件，其他存储将三个文件放入同一个 multipart 请求。
  Future<void> send() async {
    if (storage.type == _s3) {
      _commit ??= await _direct();
      await _post('/api/photo/add', _commit!);
      return;
    }
    final directory = _directory!.path;
    checkStopped();
    await upload(
      '/api/photo/add',
      baseUrl: api.user.endpoint,
      token: api.user.token,
      client: api.client,
      fields: {
        'buff': '1',
        for (final entry in _fields.entries)
          if (entry.value != null) entry.key: entry.value.toString(),
      },
      file: await http.MultipartFile.fromPath(
        'file',
        file.path,
        filename: photo.name,
        contentType: http.MediaType.parse(_type),
      ),
      attachments: [
        await http.MultipartFile.fromPath(
          'preview',
          '$directory/preview.jpg',
          contentType: http.MediaType('image', 'jpeg'),
        ),
        await http.MultipartFile.fromPath(
          'thumbnail',
          '$directory/thumbnail.webp',
          contentType: http.MediaType('image', 'webp'),
        ),
      ],
    );
  }

  /// 按服务端指定的头上传，存储鉴权失败时重新取签名，避免误触发账户退出。
  Future<Map<String, dynamic>> _direct() async {
    final urls = await _post('/api/storage/getUploadUrl', {
      'storageId': storage.id,
      'name': photo.name,
      'type': _type,
    });
    final directory = _directory!.path;
    final parts = {
      'original': file,
      'preview': File('$directory/preview.jpg'),
      'thumbnail': File('$directory/thumbnail.webp'),
    };
    final body = {
      ..._fields,
      'name': photo.name,
      'type': _type,
      'photoId': urls['photoId'],
    };
    for (final entry in parts.entries) {
      final target = urls[entry.key] as Map<String, dynamic>;
      checkStopped();
      await putFile(
        api.client,
        Uri.parse(target['url'] as String),
        (target['headers'] as Map).cast<String, String>(),
        entry.value,
      );
      final original = entry.key == 'original';
      body[original ? 'key' : entry.key] = target['key'];
      body[original ? 'size' : '${entry.key}Size'] = await entry.value.length();
    }
    return body;
  }

  /// 成功、失败或主动停止后均清理本次创建的临时文件。
  Future<void> dispose() async {
    await _directory?.delete(recursive: true);
  }
}
