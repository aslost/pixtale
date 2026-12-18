import 'dart:math';

// libvips 通过 libexif 输出原始值和显示文本，转换为 Next 上传使用的字段和单位。

/// 只读取主图、拍摄参数和 GPS，跳过嵌入缩略图的 IFD1。
Map<String, dynamic> windowsExif(String header) {
  final tags = <String, String>{};
  final field = RegExp(
    r'^exif-ifd[023]-(\w+): (.*?) \(.*?, \w+, \d+ components?, \d+ bytes?\)\s*$',
    multiLine: true,
  );
  for (final match in field.allMatches(header)) {
    final value = match[2]!.trim();
    if (value.isNotEmpty) tags[match[1]!] = value;
  }
  final data = <String, dynamic>{};
  for (final key in const [
    'Make',
    'Model',
    'LensMake',
    'LensModel',
    'Software',
    'OffsetTime',
    'OffsetTimeDigitized',
    'OffsetTimeOriginal',
  ]) {
    if (tags.containsKey(key)) data[key] = tags[key];
  }
  for (final key in const ['DateTimeOriginal', 'DateTimeDigitized']) {
    final value = tags[key];
    if (value == null ||
        !RegExp(r'^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$').hasMatch(value)) {
      continue;
    }
    final date = value.substring(0, 10).replaceAll(':', '-');
    data[key == 'DateTimeDigitized' ? 'CreateDate' : key] =
        '${date}T${value.substring(11)}';
  }
  const aliases = {
    'ISOSpeedRatings': 'ISO',
    'FocalLengthIn35mmFilm': 'FocalLengthIn35mmFormat',
  };
  for (final key in const [
    'ExposureTime',
    'FNumber',
    'FocalLength',
    'ISOSpeedRatings',
    'FocalLengthIn35mmFilm',
    'BrightnessValue',
    'ShutterSpeedValue',
    'ApertureValue',
    'MaxApertureValue',
    'FocalPlaneXResolution',
    'FocalPlaneYResolution',
    'FocalPlaneResolutionUnit',
    'WhiteBalanceBias',
    'WBShiftAB',
    'WBShiftGM',
    'FlashMeteringMode',
  ]) {
    final raw = _number(tags[key]);
    if (raw == null) continue;
    final value = key == 'ApertureValue' || key == 'MaxApertureValue'
        ? pow(2, raw / 2)
        : raw;
    if (value.isFinite) data[aliases[key] ?? key] = value;
  }
  for (final entry in _labels.entries) {
    final code = int.tryParse(tags[entry.key] ?? '');
    if (code != null) data[entry.key] = entry.value[code] ?? code;
  }
  for (final key in const ['GPSLatitude', 'GPSLongitude']) {
    final ref = tags['${key}Ref'];
    final latitude = key == 'GPSLatitude';
    if (latitude ? ref != 'N' && ref != 'S' : ref != 'E' && ref != 'W') {
      continue;
    }
    final parts = tags[key]?.split(RegExp(r'\s+')).map(_number).toList();
    if (parts == null ||
        parts.length != 3 ||
        parts.any((v) => v == null || v < 0)) {
      continue;
    }
    if (parts[1]! >= 60 || parts[2]! >= 60) continue;
    final degrees = parts[0]! + parts[1]! / 60 + parts[2]! / 3600;
    if (degrees <= (latitude ? 90 : 180)) {
      data[key] = ref == 'S' || ref == 'W' ? -degrees : degrees;
    }
  }
  final altitude = _number(tags['GPSAltitude']);
  if (altitude != null) {
    final ref = tags['GPSAltitudeRef'];
    data['GPSAltitude'] = ref == '1' || ref == 'Below sea level'
        ? -altitude
        : altitude;
  }
  return data;
}

/// 解析 EXIF 有理数，忽略零分母和非有限值。
num? _number(String? text) {
  if (text == null) return null;
  final parts = text.split('/');
  final numerator = num.tryParse(parts.first);
  if (numerator == null || !numerator.isFinite) return null;
  if (parts.length == 1) return numerator;
  final denominator = num.tryParse(parts.last);
  if (parts.length != 2 ||
      denominator == null ||
      denominator == 0 ||
      !denominator.isFinite) {
    return null;
  }
  final result = numerator / denominator;
  return result.isFinite ? result : null;
}

// 与 pixtale-next 的 upload-exif.ts 对齐，供详情页翻译枚举名称。
const _labels = <String, Map<int, String>>{
  'ColorSpace': {1: 'sRGB', 2: 'Adobe RGB', 65535: 'Uncalibrated'},

  'ExposureProgram': {
    0: "Not Defined",
    1: "Manual",
    2: "Program AE",
    3: "Aperture-priority AE",
    4: "Shutter speed priority AE",
    5: "Creative (Slow speed)",
    6: "Action (High speed)",
    7: "Portrait",
    8: "Landscape",
    9: "Bulb",
  },
  'ExposureMode': {0: "Auto", 1: "Manual", 2: "Auto bracket"},
  'MeteringMode': {
    0: "Unknown",
    1: "Average",
    2: "Center-weighted average",
    3: "Spot",
    4: "Multi-spot",
    5: "Multi-segment",
    6: "Partial",
    255: "Other",
  },
  'WhiteBalance': {0: "Auto", 1: "Manual"},
  'Flash': {
    0x00: "No Flash",
    0x01: "Fired",
    0x05: "Fired, Return not detected",
    0x07: "Fired, Return detected",
    0x08: "On, Did not fire",
    0x09: "On, Fired",
    0x0D: "On, Return not detected",
    0x0F: "On, Return detected",
    0x10: "Off, Did not fire",
    0x14: "Off, Did not fire, Return not detected",
    0x18: "Auto, Did not fire",
    0x19: "Auto, Fired",
    0x1D: "Auto, Fired, Return not detected",
    0x1F: "Auto, Fired, Return detected",
    0x20: "No flash function",
    0x30: "Off, No flash function",
    0x41: "Fired, Red-eye reduction",
    0x45: "Fired, Red-eye reduction, Return not detected",
    0x47: "Fired, Red-eye reduction, Return detected",
    0x49: "On, Red-eye reduction",
    0x4D: "On, Red-eye reduction, Return not detected",
    0x4F: "On, Red-eye reduction, Return detected",
    0x58: "Auto, Did not fire, Red-eye reduction",
    0x59: "Auto, Fired, Red-eye reduction",
    0x5D: "Auto, Fired, Red-eye reduction, Return not detected",
    0x5F: "Auto, Fired, Red-eye reduction, Return detected",
  },
  'LightSource': {
    0: "Unknown",
    1: "Daylight",
    2: "Fluorescent",
    3: "Tungsten (Incandescent)",
    4: "Flash",
    9: "Fine Weather",
    10: "Cloudy",
    11: "Shade",
    12: "Daylight Fluorescent",
    13: "Day White Fluorescent",
    14: "Cool White Fluorescent",
    15: "White Fluorescent",
    16: "Warm White Fluorescent",
    17: "Standard Light A",
    18: "Standard Light B",
    19: "Standard Light C",
    20: "D55",
    21: "D65",
    22: "D75",
    23: "D50",
    24: "ISO Studio Tungsten",
    255: "Other",
  },
  'SceneCaptureType': {
    0: "Standard",
    1: "Landscape",
    2: "Portrait",
    3: "Night",
  },
  'SensingMethod': {
    1: "Not defined",
    2: "One-chip color area",
    3: "Two-chip color area",
    4: "Three-chip color area",
    5: "Color sequential area",
    7: "Trilinear",
    8: "Color sequential linear",
  },
};
