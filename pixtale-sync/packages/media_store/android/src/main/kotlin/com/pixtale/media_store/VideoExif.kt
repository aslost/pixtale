package com.pixtale.media_store

import com.drew.metadata.mov.QuickTimeDirectory
import com.drew.metadata.mov.metadata.QuickTimeMetadataDirectory as QuickTimeTags
import com.drew.metadata.mp4.Mp4Directory
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

// Android 常用紧凑 UTC 日期，QuickTime 还会使用带时区的 ISO 日期。
private val videoDate = Regex(
    """(\d{4})-?(\d{2})-?(\d{2})[T ](\d{2}):?(\d{2}):?(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?"""
)
private val videoLocation = Regex(
    """([+-]\d{1,2}(?:\.\d+)?)([+-]\d{1,3}(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/?"""
)

/// 将视频拍摄时间转换为带原始偏移量的 ISO 日期，排除空的容器时间戳。
private fun videoTimestamp(raw: String?): String? {
    val parts = videoDate.matchEntire(raw?.trim() ?: return null)?.groupValues ?: return null
    val date = parts[1] + "-" + parts[2] + "-" + parts[3]
    if (date <= "1904-01-01") return null
    val time = date + "T" + parts[4] + ":" + parts[5] + ":" + parts[6]
    val parser = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).apply {
        isLenient = false
        timeZone = TimeZone.getTimeZone("UTC")
    }
    if (parser.parse(time, java.text.ParsePosition(0)) == null) return null
    val fraction = parts[7].takeIf { it.isNotEmpty() }?.let { "." + it.take(3) }.orEmpty()
    val zone = parts[8]
    val offset = if (zone.length == 5) zone.take(3) + ":" + zone.takeLast(2) else zone
    return time + fraction + offset
}

/// MP4 和 MOV 的创建时间以 UTC 记录，零时间戳对应 1904 年。
private fun creationTimestamp(date: Date?): String? {
    if (date == null || date.time <= 0) return null
    return SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
        timeZone = TimeZone.getTimeZone("UTC")
    }.format(date)
}

/// 读取 ISO 6709 的十进制度坐标及可选海拔，保留南纬和西经的负号。
private fun MutableMap<String, Any>.putLocation(raw: String?) {
    val parts = videoLocation.matchEntire(raw?.trim() ?: return)?.groupValues ?: return
    val latitude = parts[1].toDoubleOrNull() ?: return
    val longitude = parts[2].toDoubleOrNull() ?: return
    if (latitude !in -90.0..90.0 || longitude !in -180.0..180.0) return
    put("GPSLatitude", latitude)
    put("GPSLongitude", longitude)
    parts[3].toDoubleOrNull()?.takeIf { it.isFinite() }?.let { put("GPSAltitude", it) }
}

/// 优先使用视频容器元数据，缺失时复用 Android 抽帧读取器提供的日期与位置。
internal fun readVideoExif(file: File, date: String?, location: String?): Map<String, Any> {
    val data = mutableMapOf<String, Any>()
    val metadata = readMediaMetadata(file)
    val mp4 = metadata.getFirstDirectoryOfType(Mp4Directory::class.java)
    val movie = metadata.getFirstDirectoryOfType(QuickTimeDirectory::class.java)
    val tags = metadata.getFirstDirectoryOfType(QuickTimeTags::class.java)
    val cameraFields = mapOf(
        QuickTimeTags.TAG_MAKE to "Make",
        QuickTimeTags.TAG_MODEL to "Model",
        QuickTimeTags.TAG_SOFTWARE to "Software",
    )
    for ((tag, key) in cameraFields) {
        tags?.getString(tag)?.trim()?.takeIf { it.isNotEmpty() }?.let { data[key] = it }
    }
    val recorded = videoTimestamp(tags?.getString(QuickTimeTags.TAG_CREATION_DATE))
    val created = creationTimestamp(mp4?.getDate(Mp4Directory.TAG_CREATION_TIME)
        ?: movie?.getDate(QuickTimeDirectory.TAG_CREATION_TIME)) ?: videoTimestamp(date)
    if (recorded != null) data["DateTimeOriginal"] = recorded
    if (created != null) data["CreateDate"] = created

    data.putLocation(tags?.getString(QuickTimeTags.TAG_LOCATION_ISO6709))
    val latitude = mp4?.getDoubleObject(Mp4Directory.TAG_LATITUDE)
    val longitude = mp4?.getDoubleObject(Mp4Directory.TAG_LONGITUDE)
    if (latitude != null && longitude != null && latitude in -90.0..90.0 && longitude in -180.0..180.0) {
        data["GPSLatitude"] = latitude
        data["GPSLongitude"] = longitude
    }
    if ("GPSLatitude" !in data) data.putLocation(location)
    return data
}
