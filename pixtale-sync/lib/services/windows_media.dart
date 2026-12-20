import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:ui' as ui;

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;
import 'package:pixtale_sync/services/windows_exif.dart';
import 'package:thumbhash/thumbhash.dart' as thumbhash;

// Windows Edge 处理只在单个文件通过查重后启动随应用安装的媒体工具。

class WindowsMedia {
  /// 将工具定位到程序目录，测试可以显式指定构建产物。
  WindowsMedia({String? tools})
    : _tools =
          tools ??
          p.join(p.dirname(Platform.resolvedExecutable), 'data', 'media');

  final String _tools;
  final _running = <Process>{};

  /// 停止当前同步使用的外部进程。
  void cancel() {
    for (final process in _running) {
      process.kill();
    }
  }

  /// 分块读取文件，取消时中断 SHA-1 输入流。
  Future<String> checksum(File file, void Function() checkStopped) async {
    final bytes = file.openRead().map((chunk) {
      checkStopped();
      return chunk;
    });
    return (await sha1.bind(bytes).single).toString();
  }

  /// 直接传递参数，避免目录名中的空格和特殊字符被 shell 解释。
  Future<String> _run(
    String tool,
    List<String> args,
    Directory dir,
    void Function() checkStopped,
  ) async {
    checkStopped();
    final folder = tool == 'video_frame' ? _tools : p.join(_tools, 'vips');
    final process = await Process.start(
      p.join(folder, '$tool.exe'),
      args,
      workingDirectory: dir.path,
      environment: {'VIPS_CONCURRENCY': '2', 'LC_ALL': 'C'},
    );
    _running.add(process);
    var timedOut = false;
    final timeout = Timer(const Duration(minutes: 2), () {
      timedOut = true;
      process.kill();
    });
    try {
      checkStopped();
      await process.stdin.close();
      const decoder = Utf8Decoder(allowMalformed: true);
      final streams = await Future.wait([
        process.stdout.transform(decoder).join(),
        process.stderr.transform(decoder).join(),
      ]);
      final code = await process.exitCode;
      checkStopped();
      if (timedOut) throw TimeoutException('$tool timed out');
      if (code != 0) {
        throw ProcessException(tool, args, streams.last.trim(), code);
      }
      return streams.first;
    } catch (_) {
      process.kill();
      await process.exitCode;
      rethrow;
    } finally {
      timeout.cancel();
      _running.remove(process);
    }
  }

  /// 读取已旋转的显示尺寸，按短边等比缩小，临时 vips 文件避免重复 JPEG 编码。
  Future<Map<String, dynamic>> derive(
    File file,
    Directory dir,
    bool video,
    void Function() checkStopped,
  ) async {
    /// 各步骤共用本文件的临时目录和取消信号。
    Future<String> run(String tool, List<String> args) =>
        _run(tool, args, dir, checkStopped);
    final original = file.absolute.path;
    // 一次调用生成已旋转的首帧并读取原视频属性。
    final input = video ? 'frame.ppm' : original;
    final videoExif = video
        ? _videoExif(await run('video_frame', [original]))
        : null;
    final header = await run('vipsheader', ['-a', input]);
    final exif = videoExif ?? windowsExif(header);

    /// vipsheader 返回未经自动旋转的原始宽高。
    int? field(String key) => int.tryParse(
      RegExp('^$key: ([0-9]+)', multiLine: true).firstMatch(header)?.group(1) ??
          '',
    );
    final rotated = (field('orientation') ?? 1) >= 5;
    final width = field(rotated ? 'height' : 'width') ?? 0;
    final height = field(rotated ? 'width' : 'height') ?? 0;
    if (width <= 0 || height <= 0) {
      throw const FormatException('Invalid image dimensions');
    }
    // 与 Android 一致，限制全景图的长边和临时文件体积。
    final scale = min(
      1.0,
      min(1440 / min(width, height), 8192 / max(width, height)),
    );
    final w = max(1, (width * scale).round());
    final h = max(1, (height * scale).round());
    await run('vips', [
      'thumbnail',
      input,
      'preview.v',
      '$w',
      '--height',
      '$h',
      '--size',
      'down',
    ]);
    await run('vips', ['copy', 'preview.v', 'preview.jpg[Q=80,strip]']);
    final ratio = min(1.0, 300 / min(w, h));
    await run('vips', [
      'thumbnail',
      'preview.v',
      'thumbnail.webp[Q=90,strip]',
      (w * ratio).round().toString(),
      '--height',
      (h * ratio).round().toString(),
      '--size',
      'down',
    ]);
    await run('vips', [
      'thumbnail',
      'preview.v',
      'hash.png[strip]',
      '100',
      '--height',
      '100',
      '--size',
      'down',
    ]);
    return {
      'width': width,
      'height': height,
      'hash1': await _hash(File(p.join(dir.path, 'hash.png'))),
      'exif': exif.isEmpty ? null : jsonEncode(exif),
    };
  }

  /// 解析原生视频属性，兼容只输出 100 纳秒时长的旧工具。
  Map<String, dynamic> _videoExif(String output) {
    final text = output.trim();
    final ticks = int.tryParse(text);
    if (ticks != null) return {'Duration': (ticks / 10000000).round()};
    if (text.isEmpty) return {};
    try {
      final data = jsonDecode(text);
      if (data is Map<String, dynamic>) return data;
    } on FormatException {
      // 可选元数据损坏时仍可使用已生成的首帧。
    }
    return {};
  }

  /// 最长边 100px 的直通 RGBA 像素编码为十六进制 ThumbHash。
  Future<String> _hash(File file) async {
    final codec = await ui.instantiateImageCodec(await file.readAsBytes());
    try {
      final image = (await codec.getNextFrame()).image;
      try {
        final data = await image.toByteData(
          format: ui.ImageByteFormat.rawStraightRgba,
        );
        return thumbhash
            .rgbaToThumbHash(
              image.width,
              image.height,
              data!.buffer.asUint8List(),
            )
            .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
            .join();
      } finally {
        image.dispose();
      }
    } finally {
      codec.dispose();
    }
  }
}
