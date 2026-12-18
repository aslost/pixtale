import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pixtale_sync/models/storage.dart';
import 'package:pixtale_sync/models/sync.dart';
import 'package:pixtale_sync/models/user.dart';
import 'package:pixtale_sync/request/edge_upload.dart';
import 'package:pixtale_sync/request/request.dart';
import 'package:pixtale_sync/request/sync.dart';

// 验证真实 HTTP 参数和原生文件边界，防止重试误传原件或泄露应用凭证。

/// 模拟 Android 端返回值及 Next 接口。
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const user = User(
    userId: 'u',
    username: 'u',
    avatar: '',
    type: 0,
    token: 'session',
    endpoint: 'https://test.invalid/',
  );
  const channel = MethodChannel('pixtale_sync/media_store');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  test('运行时仅在明确返回 edge 时启用，旧接口兼容，服务端错误继续上抛', () async {
    for (final runtime in ['edge', 'nodejs', '404', '500']) {
      final client = MockClient((request) async {
        expect(request.url.path, '/api/setting/runtime');
        return http.Response(
          jsonEncode({'runtime': runtime}),
          int.tryParse(runtime) ?? 200,
        );
      });
      final result = SyncApi(user, client).isEdgeRuntime();
      if (runtime == '500') {
        await expectLater(result, throwsA(isA<ApiException>()));
      } else {
        expect(await result, runtime == 'edge');
      }
    }
  });

  for (final direct in [true, false]) {
    test(direct ? 'S3 保存失败仅重试入库' : '表单附带派生图信息和登录凭证', () async {
      final root = await Directory.systemTemp.createTemp();
      addTearDown(() => root.delete(recursive: true));
      final file = await File('${root.path}/test.jpg').writeAsBytes([1, 2, 3]);
      final transfers = <String>[];
      var commits = 0;
      late String directory;
      messenger.setMockMethodCallHandler(channel, (call) async {
        final args = call.arguments as Map;
        if (call.method == 'sha1') return 'hash';
        if (call.method == 'derive') {
          directory = args['directory'];
          await File('$directory/preview.jpg').writeAsBytes([1, 2]);
          await File('$directory/thumbnail.webp').writeAsBytes([1]);
          return {'width': 1280, 'height': 720, 'hash1': 'ac', 'exif': null};
        }
        fail('Unexpected native call: ${call.method}');
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
      final client = MockClient((request) async {
        if (request.url.host == 's3.invalid') {
          transfers.add(request.url.path);
          expect(request.method, 'PUT');
          expect(request.headers['authorization'], isNull);
          expect(request.headers['content-type'], 'application/octet-stream');
          expect(request.bodyBytes, switch (request.url.path) {
            '/original' => [1, 2, 3],
            '/preview' => [1, 2],
            '/thumbnail' => [1],
            _ => fail(request.url.path),
          });
          return http.Response('', 204);
        }
        expect(request.headers['authorization'], 'session');
        if (!direct && request.url.path == '/api/photo/add') {
          transfers.add(request.url.path);
          expect(request.method, 'POST');
          expect(
            request.headers['content-type'],
            startsWith('multipart/form-data'),
          );
          final form = utf8.decode(request.bodyBytes);
          expect(form, contains('name="buff"\r\n\r\n1'));
          expect(form, contains('name="sha1"\r\n\r\nhash'));
          expect(form, isNot(contains('name="exif"')));
          expect(form, contains('name="file"; filename="test.jpg"'));
          expect(form, contains('name="preview"; filename="preview.jpg"'));
          expect(form, contains('name="thumbnail"; filename="thumbnail.webp"'));
          return http.Response('{}', 200);
        }
        final body = jsonDecode(request.body);
        switch (request.url.path) {
          case '/api/photo/exists':
            expect(body['checksum'], 'hash');
            return http.Response('{"duplicate":false}', 200);
          case '/api/storage/getUploadUrl':
            return http.Response(
              jsonEncode({
                'photoId': 'id',
                for (final key in ['original', 'preview', 'thumbnail'])
                  key: {
                    'key': key,
                    'url': 'https://s3.invalid/$key',
                    'headers': {'Content-Type': 'application/octet-stream'},
                  },
              }),
              200,
            );
          case '/api/photo/add':
            expect(body['key'], 'original');
            expect(body['size'], 3);
            expect(body['previewSize'], 2);
            expect(body['thumbnailSize'], 1);
            expect(body['sha1'], 'hash');
            return http.Response('{}', ++commits == 1 ? 500 : 200);
          default:
            fail(request.url.path);
        }
      });
      final photo = SyncPhoto(
        name: 'test.jpg',
        size: 3,
        modifiedDateTime: DateTime.utc(2026),
      );
      final upload = EdgeUpload(
        SyncApi(user, client),
        photo,
        file,
        'album',
        Storage(id: 's', name: 'storage', type: direct ? 2 : 1),
        'lock',
        () {},
      );
      await upload.checksum();
      expect(await upload.exists(), false);
      await upload.derive();
      if (direct) {
        await expectLater(upload.send(), throwsA(isA<ApiException>()));
      }
      await upload.send();
      await upload.dispose();
      expect(
        transfers,
        direct ? ['/original', '/preview', '/thumbnail'] : ['/api/photo/add'],
      );
      expect(await Directory(directory).exists(), false);
    });
  }
}
