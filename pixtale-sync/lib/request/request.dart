import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;

// 统一处理 JSON 请求、文件上传和服务端错误。
// HTTP 或业务状态 401、403 均按登录失效处理。

/// 当前隔离区在登录失效时停止同步并删除本地用户。
Future<void> Function()? onUnauthorized;

bool _unauthorizedPending = false;

/// 同一批并发鉴权失败只处理一次，处理结束后允许下一次失效再退出。
void notifyUnauthorized() {
  final handler = onUnauthorized;
  if (handler == null || _unauthorizedPending) return;
  _unauthorizedPending = true;
  scheduleMicrotask(() async {
    try {
      await handler();
    } finally {
      _unauthorizedPending = false;
    }
  });
}

/// 服务端业务请求异常。
class ApiException implements Exception {
  /// 创建包含状态码的请求异常。
  const ApiException(this.message, {this.statusCode, this.code});

  /// 照片访问被拒绝，界面按文案匹配时不要依赖翻译后的句子。
  static const photoPermission = 'photoPermission';

  final String message;
  final int? statusCode;

  /// 稳定错误码。界面捕获权限失败时优先看这个，而不是中文句子。
  final String? code;

  /// 需要清除登录状态的 HTTP 或业务鉴权错误。
  bool get isUnauthorized => statusCode == 401 || statusCode == 403;

  /// 是否为照片权限失败。旧调用只抛中文时仍能识别。
  bool get isPhotoPermission =>
      code == photoPermission ||
      message.contains('Photo access') ||
      message.contains('照片访问权限');

  /// 从任意捕获对象判断是否为照片权限失败。
  static bool isPhotoPermissionError(Object error) {
    if (error is ApiException) return error.isPhotoPermission;
    return '$error'.contains('Photo access') || '$error'.contains('照片访问权限');
  }

  /// 返回可直接显示的错误信息。
  @override
  String toString() => message;
}

/// 统一 JSON POST 请求，处理 HTTP 状态和服务端业务状态。
Future<T> post<T>(
  String path, {
  required String baseUrl,
  Object? body,
  String? token,
  http.Client? client,
  T Function(dynamic data)? decode,
}) async {
  final connection = client ?? http.Client();
  final abort = Completer<void>();
  try {
    final endpoint = '${baseUrl.replaceFirst(RegExp(r'/+$'), '')}$path';
    final request =
        http.AbortableRequest(
            'POST',
            Uri.parse(endpoint),
            abortTrigger: abort.future,
          )
          ..headers.addAll({
            HttpHeaders.contentTypeHeader: 'application/json',
            HttpHeaders.acceptHeader: 'application/json',
            if (token != null && token.isNotEmpty)
              HttpHeaders.authorizationHeader: token,
          });
    if (body != null) request.body = jsonEncode(body);
    final response = await connection
        .send(request)
        .then(http.Response.fromStream)
        .timeout(
          const Duration(seconds: 15),
          onTimeout: () {
            abort.complete();
            throw const ApiException('Request timed out');
          },
        );
    final data = _responseData(response);
    return decode == null ? data as T : decode(data);
  } on ApiException {
    rethrow;
  } on SocketException {
    throw const ApiException('Network error');
  } on http.ClientException {
    throw const ApiException('Network error');
  } on TimeoutException {
    throw const ApiException('Request timed out');
  } on FormatException {
    throw const ApiException('Invalid response');
  } finally {
    if (client == null) connection.close();
  }
}

/// 以文件流发送 multipart 表单，连续两分钟没有收发进展时取消当前请求。
Future<dynamic> upload(
  String path, {
  required String baseUrl,
  required String token,
  required http.Client client,
  required Map<String, String> fields,
  required http.MultipartFile file,
  List<http.MultipartFile> attachments = const [],
}) async {
  final endpoint = '${baseUrl.replaceFirst(RegExp(r'/+$'), '')}$path';
  final response = await _sendUpload(
    client,
    (abort, progress) =>
        _UploadRequest(
            'POST',
            Uri.parse(endpoint),
            abortTrigger: abort,
            onProgress: progress,
          )
          ..headers[HttpHeaders.authorizationHeader] = token
          ..fields.addAll(fields)
          ..files.add(file)
          ..files.addAll(attachments),
  );
  try {
    return _responseData(response);
  } on FormatException {
    throw const ApiException('Invalid response');
  }
}

/// 按预签名请求头直传文件。对象存储的状态码独立于应用登录状态。
Future<void> putFile(
  http.Client client,
  Uri url,
  Map<String, String> headers,
  File file,
) async {
  final length = await file.length();
  final response = await _sendUpload(
    client,
    (abort, progress) => _PutRequest(url, file, abort, progress)
      ..contentLength = length
      ..followRedirects = false
      ..headers.addAll(headers),
  );
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw ApiException('S3 HTTP ${response.statusCode}');
  }
}

/// 表单和预签名直传共享空闲超时，单个请求超时只取消该请求。
Future<http.Response> _sendUpload(
  http.Client client,
  http.BaseRequest Function(Future<void>, void Function()) createRequest,
) async {
  final abort = Completer<void>();
  final timeout = Completer<http.Response>();
  Timer? idleTimer;
  var finished = false;

  void onProgress() {
    if (finished || timeout.isCompleted) return;
    idleTimer?.cancel();
    idleTimer = Timer(const Duration(minutes: 2), () {
      timeout.completeError(const ApiException('Upload timed out'));
      abort.complete();
    });
  }

  final request = createRequest(abort.future, onProgress);
  try {
    onProgress();
    final response = await Future.any([
      (() async {
        final response = await client.send(request);
        // 请求体发完后仍限制等待响应的时间；响应持续返回时同样续期。
        onProgress();
        final bytes = await http.ByteStream(
          response.stream.map((chunk) {
            if (chunk.isNotEmpty) onProgress();
            return chunk;
          }),
        ).toBytes();
        return http.Response.bytes(
          bytes,
          response.statusCode,
          headers: response.headers,
          request: response.request,
          isRedirect: response.isRedirect,
          persistentConnection: response.persistentConnection,
          reasonPhrase: response.reasonPhrase,
        );
      })(),
      timeout.future,
    ]);
    return response;
  } on http.ClientException {
    throw const ApiException('Network error');
  } on SocketException {
    throw const ApiException('Network error');
  } on TimeoutException {
    throw const ApiException('Upload timed out');
  } on FormatException {
    throw const ApiException('Invalid response');
  } finally {
    finished = true;
    idleTimer?.cancel();
  }
}

/// 监听 HTTP 客户端消费请求体的进展，保留流的背压和逐请求取消能力。
/// 这是客户端传输进展，不代表远端已确认收到相应字节。
class _UploadRequest extends http.MultipartRequest with http.Abortable {
  _UploadRequest(
    super.method,
    super.url, {
    required this.abortTrigger,
    required this.onProgress,
  });

  @override
  final Future<void> abortTrigger;
  final void Function() onProgress;

  @override
  http.ByteStream finalize() => http.ByteStream(
    super.finalize().map((chunk) {
      if (chunk.isNotEmpty) onProgress();
      return chunk;
    }),
  );
}

/// 由 HTTP 客户端按需读取原始文件流，保留大视频上传时的背压。
class _PutRequest extends http.BaseRequest with http.Abortable {
  _PutRequest(Uri url, this.file, this.abortTrigger, this.onProgress)
    : super('PUT', url);

  final File file;
  @override
  final Future<void> abortTrigger;
  final void Function() onProgress;

  /// 每个文件分块被消费时重置空闲超时。
  @override
  http.ByteStream finalize() {
    super.finalize();
    return http.ByteStream(
      file.openRead().map((chunk) {
        if (chunk.isNotEmpty) onProgress();
        return chunk;
      }),
    );
  }
}

/// 统一二进制 GET 请求。
Future<List<int>> getBytes(
  String path, {
  required String baseUrl,
  String? token,
}) async {
  final client = HttpClient();
  try {
    final endpoint = '${baseUrl.replaceFirst(RegExp(r'/+$'), '')}$path';
    final request = await client.getUrl(Uri.parse(endpoint));
    request.headers.set(HttpHeaders.acceptHeader, '*/*');
    if (token != null && token.isNotEmpty) {
      request.headers.set(HttpHeaders.authorizationHeader, token);
    }
    final response = await request.close().timeout(const Duration(seconds: 15));
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401 || response.statusCode == 403) {
        notifyUnauthorized();
      }
      throw ApiException('Request failed', statusCode: response.statusCode);
    }
    return await response.fold<List<int>>(
      [],
      (bytes, chunk) => bytes..addAll(chunk),
    );
  } on ApiException {
    rethrow;
  } on SocketException {
    throw const ApiException('Network error');
  } on TimeoutException {
    throw const ApiException('Request timed out');
  } finally {
    client.close(force: true);
  }
}

/// 校验 HTTP 和业务状态，再提取响应数据。
dynamic _responseData(http.Response response) {
  dynamic decoded;
  try {
    decoded = _decodeJson(utf8.decode(response.bodyBytes));
  } on FormatException {
    if (response.statusCode >= 200 && response.statusCode < 300) rethrow;
  }
  if (response.statusCode < 200 || response.statusCode >= 300) {
    _throwResponse(decoded, response.statusCode);
  }
  if (decoded is Map<String, dynamic> &&
      decoded.containsKey('code') &&
      decoded['code'] != 200) {
    _throwResponse(decoded, decoded['code'] as int?);
  }
  return decoded is Map<String, dynamic> && decoded.containsKey('data')
      ? decoded['data']
      : decoded;
}

/// 解析允许为空的 JSON 响应。
dynamic _decodeJson(String text) {
  if (text.trim().isEmpty) return null;
  return jsonDecode(text);
}

/// 登录失效时先安排退出，再把错误抛给当前请求。
Never _throwResponse(dynamic decoded, int? statusCode) {
  if (statusCode == 401 || statusCode == 403) notifyUnauthorized();
  throw ApiException(_message(decoded), statusCode: statusCode);
}

/// 提取服务端可显示的错误信息。
String _message(dynamic response) {
  if (response is Map<String, dynamic>) {
    final message = response['message'];
    if (message is String && message.isNotEmpty) return message;
  }
  return 'Request failed';
}
