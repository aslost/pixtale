import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pixtale_sync/db/db.dart';
import 'package:pixtale_sync/models/rule.dart';
import 'package:pixtale_sync/request/request.dart';
import 'package:pixtale_sync/services/auth_service.dart';
import 'package:pixtale_sync/services/rule_service.dart';
import 'package:pixtale_sync/services/storage_service.dart';
import 'package:pixtale_sync/services/user_service.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

// 验证登录请求、存储缓存、账户规则及失败时的事务回滚。

/// 执行登录初始化的集成测试。
void main() {
  sqfliteFfiInit();
  late Db database;
  late UserService users;
  late RuleService rules;
  late StorageService storages;
  late List<String> requests;
  late List<Map<String, Object>> remoteStorages;
  var userId = 'a';
  var storageFailed = false;

  setUp(() {
    database = Db(
      factory: databaseFactoryFfi,
      databasePath: inMemoryDatabasePath,
    );
    users = UserService(database: database);
    rules = RuleService(database: database);
    storages = StorageService(database: database);
    requests = [];
    remoteStorages = [
      {'storageId': 'cloud', 'name': 'Cloud', 'type': 3},
      {'storageId': 'local', 'name': 'Local disk', 'type': 1},
    ];
    userId = 'a';
    storageFailed = false;
  });
  tearDown(() => database.close());

  /// 模拟完整登录协议，存储请求始终使用本次登录的凭证。
  Future<http.Response> respond(http.Request request) async {
    requests.add(request.url.path);
    Object? data;
    switch (request.url.path) {
      case '/api/login':
        expect(jsonDecode(request.body), {
          'username': 'tester',
          'password': 'password',
        });
        data = {'token': 'token-$userId'};
      case '/api/user/info':
        expect(request.headers['authorization'], 'token-$userId');
        data = {'userId': userId, 'username': 'tester', 'type': 0};
      case '/api/storage/select':
        expect(request.headers['authorization'], 'token-$userId');
        if (storageFailed) throw const ApiException('Network error');
        data = remoteStorages;
      default:
        fail('Unexpected request: ${request.url}');
    }
    return http.Response(jsonEncode({'code': 200, 'data': data}), 200);
  }

  /// 在模拟 HTTP 客户端中执行真实登录服务。
  Future<void> login() => http.runWithClient(() async {
    final user = await AuthService(database: database).login(
      endpoint: 'https://example.test/',
      username: 'tester',
      password: 'password',
    );
    expect(user.userId, userId);
    expect(user.endpoint, 'https://example.test');
  }, () => MockClient(respond));

  test('首次登录缓存远端存储，规则列表保持为空', () async {
    final userChanges = UserService.changes.value;
    final storageChanges = StorageService.changes.value;
    await login();
    expect(requests, ['/api/login', '/api/user/info', '/api/storage/select']);
    expect((await users.get())!.token, 'token-a');
    expect((await storages.list()).map((storage) => storage.id), [
      'cloud',
      'local',
    ]);
    expect((await storages.list()).last.name, 'Local disk');
    expect(await rules.list(), isEmpty);
    expect(await (await database.database).query('rule_item'), isEmpty);
    expect(UserService.changes.value, userChanges + 1);
    expect(StorageService.changes.value, storageChanges + 1);
  });

  test('重登刷新存储并保留自定义规则，新账户的规则列表为空', () async {
    await login();
    final customId = await rules.add(
      name: 'Custom',
      fileType: RuleFileType.video,
      fileMinSize: 1,
      fileMaxSize: 10,
      storageId: 'cloud',
    );
    final before = (await (await database.database).query('rule_item')).single;
    await users.remove('a');
    remoteStorages = [
      {'storageId': 'local', 'name': 'Renamed disk', 'type': 1},
    ];
    await login();
    expect((await rules.list()).single.id, customId);
    expect((await rules.list()).single.name, 'Custom');
    expect((await (await database.database).query('rule_item')).single, before);
    expect((await storages.list()).single.name, 'Renamed disk');
    await users.remove('a');
    userId = 'b';
    remoteStorages = [];
    await login();
    expect(await storages.list(), isEmpty);
    expect(await rules.list(), isEmpty);
    expect(await (await database.database).query('rule'), hasLength(1));
  });

  test('删除最后一条规则后连续登录仍为空', () async {
    await login();
    final id = await rules.add(
      name: '手动规则',
      fileType: RuleFileType.any,
      fileMinSize: 0,
      fileMaxSize: 1024,
      storageId: 'local',
    );
    await rules.remove(id);
    await login();
    await login();
    expect(await rules.list(), isEmpty);
    expect(await (await database.database).query('rule_item'), isEmpty);
  });

  test('远端存储读取失败时保留原账户、缓存及规则，不发布登录通知', () async {
    await login();
    final oldRuleId = await rules.add(
      name: 'Custom',
      fileType: RuleFileType.any,
      fileMinSize: 0,
      fileMaxSize: 1024,
      storageId: 'local',
    );
    final userChanges = UserService.changes.value;
    final storageChanges = StorageService.changes.value;
    userId = 'b';
    storageFailed = true;
    await expectLater(login(), throwsA(isA<ApiException>()));
    expect((await users.get())!.userId, 'a');
    expect((await storages.list()).map((storage) => storage.id), [
      'cloud',
      'local',
    ]);
    expect((await rules.list()).single.id, oldRuleId);
    expect(UserService.changes.value, userChanges);
    expect(StorageService.changes.value, storageChanges);
  });

  test('存储写入失败时回滚用户与存储，重试后完整保存', () async {
    final db = await database.database;
    await db.execute('''
CREATE TRIGGER reject_storage BEFORE INSERT ON storage
BEGIN SELECT RAISE(ABORT, 'test failure'); END;
''');
    final userChanges = UserService.changes.value;
    final storageChanges = StorageService.changes.value;
    await expectLater(login(), throwsA(isA<DatabaseException>()));
    for (final table in ['user', 'storage', 'rule', 'rule_item']) {
      expect(await db.query(table), isEmpty);
    }
    expect(UserService.changes.value, userChanges);
    expect(StorageService.changes.value, storageChanges);
    await db.execute('DROP TRIGGER reject_storage');
    await login();
    expect((await users.get())!.userId, 'a');
    expect(await storages.list(), hasLength(2));
    expect(await rules.list(), isEmpty);
  });
}
