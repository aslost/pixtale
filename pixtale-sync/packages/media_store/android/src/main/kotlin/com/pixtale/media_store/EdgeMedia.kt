package com.pixtale.media_store

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import android.os.Build
import android.util.Size
import com.madebyevan.thumbhash.ThumbHash
import org.json.JSONObject
import org.opencv.android.OpenCVLoader
import org.opencv.android.Utils
import org.opencv.core.Core
import org.opencv.core.Mat
import org.opencv.core.MatOfInt
import org.opencv.imgcodecs.Imgcodecs
import org.opencv.core.Size as CvSize
import org.opencv.imgproc.Imgproc
import java.io.File
import java.io.IOException
import kotlin.math.roundToInt

/// 对齐 Web 的 fit:outside 短边缩放，限制超长全景图的像素预算。
private fun Size.fit(shortEdge: Int): Size {
    require(width > 0 && height > 0)
    val scale = minOf(1.0, shortEdge.toDouble() / minOf(width, height),
        8192.0 / maxOf(width, height))
    return Size(maxOf(1, (width * scale).roundToInt()), maxOf(1, (height * scale).roundToInt()))
}

/// 解码前记录旋转后的原始尺寸，上传的宽高与派生图尺寸独立。
private class Source(val bitmap: Bitmap, val size: Size, val exif: JSONObject)

/// 大图先按整数倍率采样解码，保留高于预览尺寸的像素给 OpenCV 做最终缩放。
private fun Size.decodeSample(): Int {
    val target = fit(1440)
    var sample = 1
    while (width / (sample * 2) > target.width && height / (sample * 2) > target.height) {
        sample *= 2
    }
    return sample
}

/// 系统解码原件并应用方向和色彩空间。
private fun readImage(file: File): Source {
    val tags = readMediaMetadata(file)
    // 个别文件的 EXIF 损坏时仍可上传图片。
    val exif = try { tags.uploadExif() } catch (_: Exception) { JSONObject() }
    if (Build.VERSION.SDK_INT >= 28) {
        lateinit var size: Size
        val bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
            size = info.size
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetSampleSize(size.decodeSample())
            decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
        }
        return Source(bitmap, size, exif)
    }
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, options)
    val size = Size(options.outWidth, options.outHeight)
    options.inJustDecodeBounds = false
    options.inSampleSize = size.decodeSample()
    val raw = BitmapFactory.decodeFile(file.path, options) ?: throw IOException("Cannot decode image")
    val orientation = tags.imageOrientation()
    // EXIF 先水平镜像再旋转，5 和 7 分别对应转置和反转置。
    val rotation = when (orientation) {
        3, 4 -> 180
        6, 7 -> 90
        5, 8 -> 270
        else -> 0
    }
    val matrix = Matrix().apply {
        if (orientation == 2 || orientation == 4 || orientation == 5 || orientation == 7) {
            postScale(-1f, 1f)
        }
        postRotate(rotation.toFloat())
    }
    val bitmap = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, matrix, true)
    if (bitmap !== raw) raw.recycle()
    val oriented = if (rotation % 180 == 0) size else Size(size.height, size.width)
    return Source(bitmap, oriented, exif)
}

/// 只解码视频首帧，复用下游 OpenCV 缩放流程生成封面和缩略图。
private fun readVideo(file: File): Source {
    val reader = MediaMetadataRetriever()
    try {
        reader.setDataSource(file.path)
        val width = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)!!.toInt()
        val height = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)!!.toInt()
        val rotation = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
        val size = if (rotation % 180 == 0) Size(width, height) else Size(height, width)
        // 可选视频标签损坏时仍保留视频时长并继续生成封面。
        val exif = try {
            JSONObject(readVideoExif(file,
                reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE),
                reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_LOCATION)))
        } catch (_: Exception) {
            JSONObject()
        }
        reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()?.let {
            exif.put("Duration", (it / 1000.0).roundToInt())
        }
        // 按索引取帧要求容器提供总帧数，缺少索引或旧系统按起点时间取帧。
        val bitmap = if (Build.VERSION.SDK_INT >= 28 &&
            (reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)
                ?.toLongOrNull() ?: 0L) > 0L
        ) {
            reader.getFrameAtIndex(0)
        } else {
            reader.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST)
        } ?: throw IOException("Cannot decode video cover")
        return Source(bitmap, size, exif)
    } finally {
        reader.release()
    }
}

/// 首次缩放时加载原生库，避免后台同步占满 CPU。
private val openCvReady by lazy {
    OpenCVLoader.initLocal().also { loaded ->
        if (loaded) Core.setNumThreads(1)
    }
}

/// 按作用域释放 OpenCV 原生像素缓冲区。
private inline fun <T> withMat(block: (Mat) -> T): T {
    val mat = Mat()
    try {
        return block(mat)
    } finally {
        mat.release()
    }
}

/// Android 默认预乘透明度，保留预乘值参与面积平均，避免透明边缘产生色边。
private fun Bitmap.readRgba(output: Mat) {
    val source = when (config) {
        Bitmap.Config.ARGB_8888, Bitmap.Config.RGB_565 -> this
        else -> copy(Bitmap.Config.ARGB_8888, false) ?: throw IOException("Cannot convert bitmap")
    }
    try {
        Utils.bitmapToMat(source, output)
    } finally {
        if (source !== this) source.recycle()
    }
}

/// 缩小到指定尺寸，相同尺寸直接复用输入。
private inline fun <T> Mat.scaled(size: Size, use: (Mat) -> T): T {
    if (cols() == size.width && rows() == size.height) return use(this)
    return withMat { scaled ->
        val target = CvSize(size.width.toDouble(), size.height.toDouble())
        Imgproc.resize(this, scaled, target, 0.0, 0.0, Imgproc.INTER_AREA)
        use(scaled)
    }
}

/// OpenCV 编码器使用 BGR/BGRA 通道顺序，直接写入上传临时目录。
private fun Mat.write(file: File, conversion: Int, parameter: Int, quality: Int) {
    withMat { encoded ->
        Imgproc.cvtColor(this, encoded, conversion)
        val params = MatOfInt(parameter, quality)
        try {
            if (!Imgcodecs.imwrite(file.path, encoded, params)) {
                throw IOException("Cannot encode $file")
            }
        } finally {
            params.release()
        }
    }
}

/// 直接用 OpenCV 的 RGBA 字节生成 Next 所需的十六进制 ThumbHash。
private fun Mat.createHash(): String {
    val scale = minOf(1.0, 100.0 / maxOf(cols(), rows()))
    val size = Size(maxOf(1, (cols() * scale).roundToInt()), maxOf(1, (rows() * scale).roundToInt()))
    return scaled(size) { image ->
        val bytes = ByteArray(size.width * size.height * 4)
        image.get(0, 0, bytes)
        ThumbHash.rgbaToThumbHash(size.width, size.height, bytes).hex()
    }
}

/// 只转换一次 Bitmap，复用预览像素生成 WebP，编码前恢复透明图的直通颜色。
internal fun EdgeJob.derive(file: File, directory: File, video: Boolean): Map<String, Any?> {
    check(openCvReady) { "Cannot initialize OpenCV" }
    val source = if (video) readVideo(file) else readImage(file)
    val transparent = source.bitmap.hasAlpha()
    val hash = withMat { input ->
        try {
            checkActive()
            source.bitmap.readRgba(input)
        } finally {
            source.bitmap.recycle()
        }
        input.scaled(source.size.fit(1440)) { preview ->
            if (input !== preview) input.release()
            checkActive()
            preview.write(File(directory, "preview.jpg"), Imgproc.COLOR_RGBA2BGR,
                Imgcodecs.IMWRITE_JPEG_QUALITY, 80)
            checkActive()
            preview.scaled(Size(preview.cols(), preview.rows()).fit(300)) { thumbnail ->
                if (transparent) Imgproc.cvtColor(thumbnail, thumbnail, Imgproc.COLOR_mRGBA2RGBA)
                thumbnail.write(File(directory, "thumbnail.webp"), Imgproc.COLOR_RGBA2BGRA,
                    Imgcodecs.IMWRITE_WEBP_QUALITY, 90)
                checkActive()
                thumbnail.createHash()
            }
        }
    }
    return mapOf("width" to source.size.width, "height" to source.size.height,
        "hash1" to hash, "exif" to source.exif.takeIf { it.length() > 0 }?.toString())
}
