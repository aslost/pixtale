package com.pixtale.media_store

import com.drew.imaging.ImageMetadataReader
import com.drew.metadata.Metadata
import com.drew.metadata.exif.ExifDirectoryBase as Tag
import com.drew.metadata.exif.ExifIFD0Directory
import com.drew.metadata.exif.ExifSubIFDDirectory
import com.drew.metadata.exif.GpsDirectory
import com.drew.metadata.icc.IccDirectory
import org.json.JSONObject
import java.io.File
import kotlin.math.pow

/// 读取原件一次，旧版 Android 还需要 EXIF 方向来旋转像素。
internal fun readImageMetadata(file: File): Metadata = try {
    ImageMetadataReader.readMetadata(file)
} catch (_: Exception) {
    // 元数据缺失或损坏时仍允许系统解码图片。
    Metadata()
}

/// BitmapFactory 不自动应用 EXIF 方向。
internal fun Metadata.imageOrientation(): Int =
    getFirstDirectoryOfType(ExifIFD0Directory::class.java)?.getInteger(Tag.TAG_ORIENTATION) ?: 1

private val numericTags = mapOf(
    Tag.TAG_EXPOSURE_TIME to "ExposureTime",
    Tag.TAG_FNUMBER to "FNumber",
    Tag.TAG_MAX_APERTURE to "MaxApertureValue",
    Tag.TAG_FOCAL_LENGTH to "FocalLength",
    Tag.TAG_35MM_FILM_EQUIV_FOCAL_LENGTH to "FocalLengthIn35mmFormat",
    Tag.TAG_ISO_EQUIVALENT to "ISO",
    Tag.TAG_COLOR_SPACE to "ColorSpace",
    Tag.TAG_BRIGHTNESS_VALUE to "BrightnessValue",
    Tag.TAG_SHUTTER_SPEED to "ShutterSpeedValue",
    Tag.TAG_APERTURE to "ApertureValue",
    Tag.TAG_FOCAL_PLANE_X_RESOLUTION to "FocalPlaneXResolution",
    Tag.TAG_FOCAL_PLANE_Y_RESOLUTION to "FocalPlaneYResolution",
    Tag.TAG_FOCAL_PLANE_RESOLUTION_UNIT to "FocalPlaneResolutionUnit",
    Tag.TAG_EXPOSURE_PROGRAM to "ExposureProgram",
    Tag.TAG_EXPOSURE_MODE to "ExposureMode",
    Tag.TAG_METERING_MODE to "MeteringMode",
    Tag.TAG_WHITE_BALANCE_MODE to "WhiteBalance",
    Tag.TAG_FLASH to "Flash",
    Tag.TAG_LIGHT_SOURCE to "LightSource",
    Tag.TAG_SCENE_CAPTURE_TYPE to "SceneCaptureType",
    Tag.TAG_SENSING_METHOD to "SensingMethod",
)

/// 清除相机固件填充的空字符和空白。
private fun JSONObject.putText(key: String, text: String?) {
    text?.substringBefore('\u0000')?.trim()?.takeIf { it.isNotEmpty() }?.let { put(key, it) }
}

/// 保留相机当地时间和原始时区，避免按手机当前时区转换。
private fun JSONObject.putDate(key: String, raw: String?, zone: String) {
    val time = raw?.trim() ?: return
    if (!time.matches(Regex("[0-9]{4}:[0-9]{2}:[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}"))) return
    val offset = optString(zone, optString("OffsetTime"))
        .takeIf { it.matches(Regex("[+-][0-9]{2}:[0-9]{2}")) }.orEmpty()
    put(key, time.take(10).replace(':', '-') + "T" + time.drop(11) + offset)
}

/// 按 Next upload-exif.ts 的字段名称、枚举和数值类型输出。
internal fun Metadata.uploadExif(): JSONObject {
    val data = JSONObject()
    val camera = getFirstDirectoryOfType(ExifIFD0Directory::class.java)
    val exif = getFirstDirectoryOfType(ExifSubIFDDirectory::class.java)
    data.putText("Make", camera?.getString(Tag.TAG_MAKE))
    data.putText("Model", camera?.getString(Tag.TAG_MODEL))
    data.putText("Software", camera?.getString(Tag.TAG_SOFTWARE))
    data.putText("LensMake", exif?.getString(Tag.TAG_LENS_MAKE))
    data.putText("LensModel", exif?.getString(Tag.TAG_LENS_MODEL))
    data.putText("OffsetTime", exif?.getString(Tag.TAG_TIME_ZONE))
    data.putText("OffsetTimeOriginal", exif?.getString(Tag.TAG_TIME_ZONE_ORIGINAL))
    data.putText("OffsetTimeDigitized", exif?.getString(Tag.TAG_TIME_ZONE_DIGITIZED))
    data.putDate("DateTimeOriginal", exif?.getString(Tag.TAG_DATETIME_ORIGINAL), "OffsetTimeOriginal")
    data.putDate("CreateDate", exif?.getString(Tag.TAG_DATETIME_DIGITIZED), "OffsetTimeDigitized")
    for ((tag, key) in numericTags) {
        val value = exif?.getDoubleObject(tag) ?: camera?.getDoubleObject(tag) ?: continue
        if (!value.isFinite()) continue
        if (key == "MaxApertureValue" || key == "ApertureValue") {
            val aperture = 2.0.pow(value / 2)
            if (aperture.isFinite()) data.put(key, aperture)
        } else {
            data.put(key, labels[key]?.get(value.toInt()) ?: value)
        }
    }
    getFirstDirectoryOfType(GpsDirectory::class.java)?.let { gps ->
        gps.geoLocation?.let { location ->
            if (location.latitude.isFinite() && location.longitude.isFinite()) {
                data.put("GPSLatitude", location.latitude)
                data.put("GPSLongitude", location.longitude)
            }
        }
        val altitude = gps.getDoubleObject(GpsDirectory.TAG_ALTITUDE)
        if (altitude != null && altitude.isFinite()) {
            val belowSeaLevel = gps.getInteger(GpsDirectory.TAG_ALTITUDE_REF) == 1
            data.put("GPSAltitude", if (belowSeaLevel) -altitude else altitude)
        }
    }
    // ICC 的 desc 标签保存色彩配置名称。
    val profile = getFirstDirectoryOfType(IccDirectory::class.java)
    data.putText("ProfileDescription", profile?.getDescription(IccDirectory.TAG_TAG_desc))
    return data
}

/// 与 Web 的 ExifTool 枚举文本保持一致，供详情侧栏翻译。
private val labels = mapOf(
    "ExposureProgram" to mapOf(
        0 to "Not Defined",
        1 to "Manual",
        2 to "Program AE",
        3 to "Aperture-priority AE",
        4 to "Shutter speed priority AE",
        5 to "Creative (Slow speed)",
        6 to "Action (High speed)",
        7 to "Portrait",
        8 to "Landscape",
        9 to "Bulb",
    ),
    "ExposureMode" to mapOf(
        0 to "Auto",
        1 to "Manual",
        2 to "Auto bracket",
    ),
    "MeteringMode" to mapOf(
        0 to "Unknown",
        1 to "Average",
        2 to "Center-weighted average",
        3 to "Spot",
        4 to "Multi-spot",
        5 to "Multi-segment",
        6 to "Partial",
        255 to "Other",
    ),
    "WhiteBalance" to mapOf(
        0 to "Auto",
        1 to "Manual",
    ),
    "Flash" to mapOf(
        0x00 to "No Flash",
        0x01 to "Fired",
        0x05 to "Fired, Return not detected",
        0x07 to "Fired, Return detected",
        0x08 to "On, Did not fire",
        0x09 to "On, Fired",
        0x0D to "On, Return not detected",
        0x0F to "On, Return detected",
        0x10 to "Off, Did not fire",
        0x14 to "Off, Did not fire, Return not detected",
        0x18 to "Auto, Did not fire",
        0x19 to "Auto, Fired",
        0x1D to "Auto, Fired, Return not detected",
        0x1F to "Auto, Fired, Return detected",
        0x20 to "No flash function",
        0x30 to "Off, No flash function",
        0x41 to "Fired, Red-eye reduction",
        0x45 to "Fired, Red-eye reduction, Return not detected",
        0x47 to "Fired, Red-eye reduction, Return detected",
        0x49 to "On, Red-eye reduction",
        0x4D to "On, Red-eye reduction, Return not detected",
        0x4F to "On, Red-eye reduction, Return detected",
        0x58 to "Auto, Did not fire, Red-eye reduction",
        0x59 to "Auto, Fired, Red-eye reduction",
        0x5D to "Auto, Fired, Red-eye reduction, Return not detected",
        0x5F to "Auto, Fired, Red-eye reduction, Return detected",
    ),
    "LightSource" to mapOf(
        0 to "Unknown",
        1 to "Daylight",
        2 to "Fluorescent",
        3 to "Tungsten (Incandescent)",
        4 to "Flash",
        9 to "Fine Weather",
        10 to "Cloudy",
        11 to "Shade",
        12 to "Daylight Fluorescent",
        13 to "Day White Fluorescent",
        14 to "Cool White Fluorescent",
        15 to "White Fluorescent",
        16 to "Warm White Fluorescent",
        17 to "Standard Light A",
        18 to "Standard Light B",
        19 to "Standard Light C",
        20 to "D55",
        21 to "D65",
        22 to "D75",
        23 to "D50",
        24 to "ISO Studio Tungsten",
        255 to "Other",
    ),
    "SceneCaptureType" to mapOf(
        0 to "Standard",
        1 to "Landscape",
        2 to "Portrait",
        3 to "Night",
    ),
    "SensingMethod" to mapOf(
        1 to "Not defined",
        2 to "One-chip color area",
        3 to "Two-chip color area",
        4 to "Three-chip color area",
        5 to "Color sequential area",
        7 to "Trilinear",
        8 to "Color sequential linear",
    ),
)
