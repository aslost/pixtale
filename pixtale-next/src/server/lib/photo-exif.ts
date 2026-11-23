import { ExifDateTime, ExifTool, type Tags } from "exiftool-vendored"
import { sanitizeExifText } from "@/lib/exif-text"

// 这个模块从原图 Exif 读取拍摄元数据。

// 启用时区推断的 exiftool 实例。
const exiftool = new ExifTool({
  backfillTimezones: true,
  inferTimezoneFromDatestamps: true,
})

const exifPickKeys = [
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
] as const

const readArgs = [
  ...exifPickKeys.map((key) => `-${key}`),
  "-MIMEType",
  "-FileType",
  "-GPSLatitude",
  "-GPSLongitude",
  "-GPSAltitude",
  "-GPSAltitudeRef",
  "-Duration",
  "-MediaDuration",
  "-TrackDuration",
]

// 把 exiftool 字段值转成可 JSON 序列化的值。
function tagValueToJson(value: unknown) {
  if (value instanceof ExifDateTime) {
    return value.toString() ?? value.toExifString()
  }

  return typeof value === "string" ? sanitizeExifText(value) : value
}

// 把 UTC 偏移分钟数格式化成 +08:00。
function formatTzOffset(minutes: number) {
  const sign = minutes >= 0 ? "+" : "-"
  const abs = Math.abs(minutes)
  const hour = Math.floor(abs / 60)
  const minute = abs % 60

  return `${sign}${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}

// 从拍摄时间字段提取时区名称与偏移。
function getTimezoneInfo(tags: Tags) {
  const candidates = [tags.DateTimeOriginal, tags.CreateDate]

  for (const value of candidates) {
    if (!(value instanceof ExifDateTime) || !value.hasZone) {
      continue
    }

    const info: Record<string, unknown> = {}

    if (value.zoneName) {
      info.TimeZone = value.zoneName
    } else if (typeof value.zone === "string") {
      info.TimeZone = value.zone
    }

    if (value.tzoffsetMinutes != null) {
      info.TimeZoneOffset = formatTzOffset(value.tzoffsetMinutes)
    }

    if (value.inferredZone) {
      info.TimeZoneInferred = true
    }

    if (Object.keys(info).length) {
      return info
    }
  }

  return null
}

// 从 exiftool 结果提取拍摄时间并转成 ISO UTC。
function getTakenTime(tags: Tags) {
  const candidates = [tags.DateTimeOriginal, tags.CreateDate]

  for (const value of candidates) {
    if (!value) {
      continue
    }

    if (value instanceof ExifDateTime) {
      const iso = value.toISOString()
      if (iso) {
        return iso
      }
      continue
    }

    if (typeof value === "string") {
      const iso = ExifDateTime.fromEXIF(value)?.toISOString()
      if (iso) {
        return iso
      }
    }
  }

  return null
}

// 把 GPS 坐标字段解析成十进制度数。ExifTool 海拔常带单位，如 "46 m Above Sea Level"。
function getCoordinate(value: unknown) {
  if (value === undefined || value === null || value === "") {
    return null
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null
  }

  if (typeof value !== "string") {
    return null
  }

  const match = value.trim().match(/^([+-]?\d+(?:\.\d+)?)/)
  if (!match) {
    return null
  }

  const num = Number(match[1])
  return Number.isNaN(num) ? null : num
}

// 判断 GPSAltitudeRef 是否表示海平面以下。
function isBelowSeaLevel(ref: unknown, altitude: unknown) {
  if (ref === 1 || ref === "1") {
    return true
  }

  const text = [ref, altitude]
    .filter((item) => typeof item === "string")
    .join(" ")
    .toLowerCase()

  return text.includes("below")
}

// 从 GPS 海拔字段解析海拔（米）。
function getAltitude(tags: Tags) {
  const num = getCoordinate(tags.GPSAltitude)
  if (num === null) {
    return null
  }

  return isBelowSeaLevel(tags.GPSAltitudeRef, tags.GPSAltitude) ? -Math.abs(num) : num
}

// 把 exiftool 指定字段转成 JSON 字符串。
function buildExifJson(tags: Tags) {
  const data: Record<string, unknown> = {}
  const record = tags as Record<string, unknown>

  for (const key of exifPickKeys) {
    const value = record[key]
    if (value !== undefined && value !== null && value !== "") {
      data[key] = tagValueToJson(value)
    }
  }

  const timezone = getTimezoneInfo(tags)
  if (timezone) {
    Object.assign(data, timezone)

    // 原图未写入 OffsetTime* 时，用推断结果补全常用偏移字段。
    if (timezone.TimeZoneOffset && !data.OffsetTimeOriginal) {
      data.OffsetTimeOriginal = timezone.TimeZoneOffset
    }
  }

  return Object.keys(data).length ? JSON.stringify(data) : null
}

// 把 exiftool 的时长转成整数秒。数字按秒理解，冒号文本按时分秒理解。
function getDuration(tags: Tags) {
  const candidates = [tags.Duration, tags.MediaDuration, tags.TrackDuration]

  for (const value of candidates) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      return Math.round(value)
    }

    if (typeof value !== "string" || !value.trim()) {
      continue
    }

    const parts = value.trim().split(":").map((part) => Number(part))

    if (parts.some((part) => Number.isNaN(part))) {
      continue
    }

    if (parts.length === 3) {
      return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2])
    }

    if (parts.length === 2) {
      return Math.round(parts[0] * 60 + parts[1])
    }

    if (parts.length === 1) {
      return Math.round(parts[0])
    }
  }

  return null
}

export interface UploadedExifMeta {
  type: string | null
  typeDesc: string | null
  takenTime: string | null
  latitude: number | null
  longitude: number | null
  altitude: number | null
  duration: number | null
  exif: string | null
}

// 把 EXIF 日期文本转成 ISO UTC，兼容 ISO 与 YYYY:MM:DD HH:mm:ss。
function parseExifDateTime(value: unknown, offset?: unknown) {
  if (typeof value !== "string" || !value.trim()) {
    return null
  }

  const text = value.trim()

  const tz = typeof offset === "string" && /^[+-]\d{2}:\d{2}$/.test(offset.trim()) ? offset.trim() : ""

  if (text.includes("T") || /(?:Z|[+-]\d{2}:\d{2})$/i.test(text)) {
    const iso = text.replace(" ", "T")
    const withTz = /(?:Z|[+-]\d{2}:\d{2})$/i.test(iso) ? iso : tz ? `${iso}${tz}` : iso
    const date = new Date(withTz)
    return Number.isNaN(date.getTime()) ? null : withTz
  }

  const match = text.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
  if (!match) {
    return null
  }

  const isoLocal = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}`
  const withTz = tz ? `${isoLocal}${tz}` : isoLocal
  const date = new Date(withTz)
  return Number.isNaN(date.getTime()) ? null : withTz
}

// 解析前端传入的 exif JSON，补齐拍摄时间、位置和时长。
export function parseUploadedExif(exifJson: string, fallbackType: string): UploadedExifMeta {
  const empty: UploadedExifMeta = {
    type: fallbackType || null,
    typeDesc: fallbackType.split("/").pop() || fallbackType || null,
    takenTime: null,
    latitude: null,
    longitude: null,
    altitude: null,
    duration: null,
    exif: null,
  }

  if (!exifJson.trim()) {
    return empty
  }

  try {
    const data = JSON.parse(exifJson) as Record<string, unknown>
    const takenTime = parseExifDateTime(data.DateTimeOriginal, data.OffsetTimeOriginal)
      ?? parseExifDateTime(data.CreateDate, data.OffsetTimeDigitized ?? data.OffsetTime)

    return {
      type: typeof data.MIMEType === "string" ? data.MIMEType : empty.type,
      typeDesc: typeof data.FileType === "string" ? data.FileType.toLowerCase() : empty.typeDesc,
      takenTime,
      latitude: getCoordinate(data.GPSLatitude),
      longitude: getCoordinate(data.GPSLongitude),
      altitude: getCoordinate(data.GPSAltitude),
      duration: getDuration(data as Tags),
      exif: Object.keys(data).length ? JSON.stringify(data) : null,
    }
  } catch {
    return empty
  }
}

// 从原文件内容读取文件类型、拍摄时间、经纬度、视频时长与 exif JSON 字符串。
export async function readPhotoExif(filePath: string): Promise<UploadedExifMeta> {
  try {
    const tags = await exiftool.read(filePath, { readArgs })

    return {
      type: tags.MIMEType ?? null,
      typeDesc: tags.FileType?.toLowerCase() ?? null,
      takenTime: getTakenTime(tags),
      latitude: getCoordinate(tags.GPSLatitude),
      longitude: getCoordinate(tags.GPSLongitude),
      altitude: getAltitude(tags),
      duration: getDuration(tags),
      exif: buildExifJson(tags),
    }
  } catch (error) {
    console.error("[ExifError] failed to read EXIF:", error)
    return {
      type: null,
      typeDesc: null,
      takenTime: null,
      latitude: null,
      longitude: null,
      altitude: null,
      duration: null,
      exif: null,
    }
  }
}
