import { getMediaType } from "@/lib/media"
import { sanitizeExifText } from "@/lib/exif-text"

// 这个模块在 Edge 出派生图时用 exifr 读取 EXIF。

const EXIF_PICK = [
  "DateTimeOriginal",
  "CreateDate",
  "OffsetTimeOriginal",
  "OffsetTimeDigitized",
  "OffsetTime",
  "Make",
  "Model",
  "LensMake",
  "LensModel",
  "Software",
  "ExposureTime",
  "FNumber",
  "MaxApertureValue",
  "FocalLength",
  "FocalLengthIn35mmFormat",
  "ISO",
  "ColorSpace",
  "ProfileDescription",
  "ExposureProgram",
  "ExposureMode",
  "MeteringMode",
  "WhiteBalance",
  "WhiteBalanceBias",
  "WBShiftAB",
  "WBShiftGM",
  "Flash",
  "LightSource",
  "SceneCaptureType",
  "FlashMeteringMode",
  "BrightnessValue",
  "ShutterSpeedValue",
  "ApertureValue",
  "SensingMethod",
  "FocalPlaneXResolution",
  "FocalPlaneYResolution",
  "FocalPlaneResolutionUnit",
  "GPSLatitude",
  "GPSLongitude",
  "GPSAltitude",
]

// 与 ExifTool PrintConv 对齐，侧栏才能按英文 slug 翻译。exifr 默认只给原始数字。
const EXIF_ENUM_LABELS: Record<string, Record<number, string>> = {
  ExposureProgram: {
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
  ExposureMode: {
    0: "Auto",
    1: "Manual",
    2: "Auto bracket",
  },
  MeteringMode: {
    0: "Unknown",
    1: "Average",
    2: "Center-weighted average",
    3: "Spot",
    4: "Multi-spot",
    5: "Multi-segment",
    6: "Partial",
    255: "Other",
  },
  WhiteBalance: {
    0: "Auto",
    1: "Manual",
  },
  Flash: {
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
  LightSource: {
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
  SceneCaptureType: {
    0: "Standard",
    1: "Landscape",
    2: "Portrait",
    3: "Night",
  },
  SensingMethod: {
    1: "Not defined",
    2: "One-chip color area",
    3: "Two-chip color area",
    4: "Three-chip color area",
    5: "Color sequential area",
    7: "Trilinear",
    8: "Color sequential linear",
  },
}

// ExifTool 会把 APEX 光圈转成 f 值：FNumber = 2^(Av/2)。
function apexToFNumber(apex: number) {
  return 2 ** (apex / 2)
}

// 数字枚举转成 ExifTool 同款英文；文本字段去掉固件填充。
function normalizeExifValue(key: string, value: unknown) {
  if (typeof value === "number") {
    if (key === "MaxApertureValue" || key === "ApertureValue") {
      return apexToFNumber(value)
    }

    return EXIF_ENUM_LABELS[key]?.[value] ?? value
  }

  return typeof value === "string" ? sanitizeExifText(value) : value
}

// 判断文件是否为 HEIC/HEIF，便于出图前转换。
export function isHeicFile(file: { name: string; type: string }) {
  const type = getMediaType(file)
  return type === "image/heic"
    || type === "image/heif"
    || type === "image/heic-sequence"
    || /\.(heic|heif|hif)$/i.test(file.name)
}

// 把两位数字补零。
function padExifDatePart(value: number) {
  return String(value).padStart(2, "0")
}

// 取出拍摄时间对应的 OffsetTime*。
function exifTimeOffset(data: Record<string, unknown>, key: string) {
  const offsetKey = key === "DateTimeOriginal"
    ? "OffsetTimeOriginal"
    : key === "CreateDate"
      ? "OffsetTimeDigitized"
      : "OffsetTime"
  const value = data[offsetKey] ?? data.OffsetTime
  return typeof value === "string" && /^[+-]\d{2}:\d{2}/.test(value.trim())
    ? value.trim().slice(0, 6)
    : ""
}

// exifr 把无时区 EXIF 时钟当成浏览器本地 Date；不能 toISOString 转成 UTC，要按 OffsetTime 拼成像 ExifTool 的带偏移 ISO。
function formatExifDateTime(value: Date, offset: string) {
  const isoLocal = `${value.getFullYear()}-${padExifDatePart(value.getMonth() + 1)}-${padExifDatePart(value.getDate())}T${padExifDatePart(value.getHours())}:${padExifDatePart(value.getMinutes())}:${padExifDatePart(value.getSeconds())}`
  return offset ? `${isoLocal}${offset}` : isoLocal
}

// 把 Date 转成可 JSON 序列化的值，并把 exifr 的经纬度映射到 GPS 字段。
function normalizeExif(data: Record<string, unknown>) {
  const result: Record<string, unknown> = {}

  for (const key of EXIF_PICK) {
    const value = data[key]
    if (value instanceof Date) {
      result[key] = formatExifDateTime(value, exifTimeOffset(data, key))
      continue
    }

    if (value !== undefined && value !== null && value !== "") {
      result[key] = normalizeExifValue(key, value)
    }
  }

  if (typeof data.latitude === "number") {
    result.GPSLatitude = data.latitude
  }

  if (typeof data.longitude === "number") {
    result.GPSLongitude = data.longitude
  }

  return result
}

// 用 exifr 读取原图 EXIF JSON，失败时返回空。
export async function readUploadExif(file: File) {
  try {
    const exifr = (await import("exifr")).default
    const data = await exifr.parse(file, {
      tiff: true,
      exif: true,
      gps: true,
      interop: false,
      ifd1: false,
      xmp: false,
      // pick 会关掉 ICC 段；未校准 ColorSpace 要靠 ProfileDescription。
      icc: { multiSegment: true },
      iptc: false,
      jfif: false,
      makerNote: false,
      userComment: false,
      mergeOutput: true,
      translateKeys: true,
      translateValues: false,
      reviveValues: true,
    }) as Record<string, unknown> | undefined

    if (!data) {
      return null
    }

    const normalized = normalizeExif(data)
    return Object.keys(normalized).length ? JSON.stringify(normalized) : null
  } catch {
    return null
  }
}
