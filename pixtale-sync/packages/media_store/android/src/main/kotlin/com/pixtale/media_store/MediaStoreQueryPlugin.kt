package com.pixtale.media_store

import android.content.Context
import android.database.Cursor
import android.provider.MediaStore
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.common.MethodChannel.MethodCallHandler
import io.flutter.plugin.common.MethodChannel.Result

/// 一次查询一批 MediaStore 资产的字节数，或一次扫出带最新修改时间的相册。
class MediaStoreQueryPlugin : FlutterPlugin, MethodCallHandler {
    private lateinit var channel: MethodChannel
    private var context: Context? = null
    private val uploads = EdgeJobs()

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        context = binding.applicationContext
        channel = MethodChannel(binding.binaryMessenger, "pixtale_sync/media_store")
        channel.setMethodCallHandler(this)
    }

    override fun onMethodCall(call: MethodCall, result: Result) {
        when (call.method) {
            "sha1", "derive", "cancelMedia" -> uploads.handle(call, result)
            "querySizes" -> querySizes(call, result)
            "queryAlbums" ->
                Thread {
                    try {
                        result.success(queryAlbums())
                    } catch (error: Exception) {
                        result.error("query_failed", error.message, null)
                    }
                }.start()
            else -> result.notImplemented()
        }
    }

    private fun querySizes(call: MethodCall, result: Result) {
        val ids = call.argument<List<String>>("ids").orEmpty()
        if (ids.isEmpty()) {
            result.success(emptyMap<String, Long>())
            return
        }
        val resolver = context?.contentResolver
        if (resolver == null) {
            result.error("no_context", "MediaStore query is missing app context", null)
            return
        }
        val placeholders = ids.joinToString(",") { "?" }
        val sizes = HashMap<String, Long>(ids.size)
        resolver.query(
            MediaStore.Files.getContentUri("external"),
            arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.SIZE),
            "${MediaStore.MediaColumns._ID} IN ($placeholders)",
            ids.toTypedArray(),
            null,
        )?.use { cursor ->
            val idIndex = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
            val sizeIndex = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
            while (cursor.moveToNext()) {
                sizes[cursor.getLong(idIndex).toString()] = cursor.getLong(sizeIndex)
            }
        }
        result.success(sizes)
    }

    /// 只为有图片或视频的具名相册建记录，同一次查询统计数量和最新修改时间。
    private fun queryAlbums(): List<Map<String, Any>> {
        val resolver = context?.contentResolver
            ?: throw IllegalStateException("MediaStore query is missing app context")
        val albums = LinkedHashMap<String, AlbumRow>()
        // 与 PhotoService.albumFilter 的 photo_manager 默认条件一致，按有效媒体行建相册。
        val type = MediaStore.Files.FileColumns.MEDIA_TYPE
        val width = MediaStore.MediaColumns.WIDTH
        val height = MediaStore.MediaColumns.HEIGHT
        val duration = MediaStore.Video.VideoColumns.DURATION
        val selection = """
            ${MediaStore.MediaColumns.BUCKET_ID} IS NOT NULL
            AND ${MediaStore.MediaColumns.BUCKET_DISPLAY_NAME} != ''
            AND ${MediaStore.MediaColumns.DATE_ADDED} BETWEEN 0 AND ?
            AND (
                ($type = ? AND $width BETWEEN 1 AND 100000 AND $height BETWEEN 1 AND 100000)
                OR ($type = ? AND $width BETWEEN 0 AND 100000 AND $height BETWEEN 0 AND 100000
                    AND $duration BETWEEN 0 AND 86400000)
            )
        """.trimIndent()
        resolver.query(
            MediaStore.Files.getContentUri("external"),
            arrayOf(
                MediaStore.MediaColumns.BUCKET_ID,
                MediaStore.MediaColumns.BUCKET_DISPLAY_NAME,
                MediaStore.MediaColumns.DATE_MODIFIED,
            ),
            selection,
            arrayOf(
                (System.currentTimeMillis() / 1000).toString(),
                MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE.toString(),
                MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO.toString(),
            ),
            null,
        )?.use { cursor ->
            val idIndex = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.BUCKET_ID)
            val nameIndex =
                cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
            val modifiedIndex =
                cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED)
            while (cursor.moveToNext()) {
                val id = cursor.bucketId(idIndex)
                if (id.isEmpty()) continue
                val name = cursor.getString(nameIndex)
                if (name.isNullOrBlank()) continue
                val modified =
                    if (cursor.isNull(modifiedIndex)) 0L else cursor.getLong(modifiedIndex)
                val album = albums.getOrPut(id) { AlbumRow(id, name, modified) }
                album.count++
                if (modified > album.modified) {
                    album.name = name
                    album.modified = modified
                }
            }
        }
        return albums.values
            .sortedWith(compareByDescending<AlbumRow> { it.modified }.thenBy { it.id })
            .map { album ->
                mapOf(
                    "id" to album.id,
                    "name" to album.name,
                    "modified" to album.modified,
                    "count" to album.count,
                )
            }
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        uploads.close()
        channel.setMethodCallHandler(null)
        context = null
    }

    private class AlbumRow(
        val id: String,
        var name: String,
        var modified: Long,
        var count: Int = 0,
    )
}

private fun Cursor.bucketId(index: Int): String {
    return when (getType(index)) {
        Cursor.FIELD_TYPE_INTEGER -> getLong(index).toString()
        Cursor.FIELD_TYPE_NULL -> ""
        else -> getString(index).orEmpty()
    }
}
