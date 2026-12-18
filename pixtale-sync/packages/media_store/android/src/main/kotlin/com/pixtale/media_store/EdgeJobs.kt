package com.pixtale.media_store

import android.os.Process
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel.Result
import java.io.File
import java.io.InterruptedIOException
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/// 每个 Flutter 引擎独立管理串行媒体处理任务。
internal class EdgeJobs {
    private val media = Executors.newSingleThreadExecutor()
    private val jobs = ConcurrentHashMap.newKeySet<EdgeJob>()

    /// 在平台线程登记任务，使排队中的文件也能收到停止信号。
    fun handle(call: MethodCall, result: Result) {
        if (call.method == "cancelMedia") {
            jobs.forEach { it.cancel() }
            result.success(null)
            return
        }
        val job = EdgeJob()
        jobs.add(job)
        media.execute {
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
            try {
                job.checkActive()
                val file = File(requireNotNull(call.argument<String>("path")))
                val value = when (call.method) {
                    "sha1" -> job.checksum(file)
                    "derive" -> job.derive(file, File(call.argument<String>("directory")!!),
                        call.argument<Boolean>("video") == true)
                    else -> return@execute result.notImplemented()
                }
                result.success(value)
            } catch (error: Exception) {
                result.error(call.method, error.message, null)
            } finally {
                jobs.remove(job)
            }
        }
    }

    /// 引擎退出时取消计算并释放线程。
    fun close() {
        jobs.forEach { it.cancel() }
        media.shutdown()
    }
}

internal class EdgeJob {
    @Volatile private var cancelled = false

    /// 标记正在计算或排队的任务已取消。
    fun cancel() {
        cancelled = true
    }

    /// 在文件分块和编解码步骤间检查停止信号。
    fun checkActive() {
        if (cancelled) throw InterruptedIOException("Upload cancelled")
    }

    /// 按上传原件的字节流计算 SHA-1。
    fun checksum(file: File): String {
        val digest = MessageDigest.getInstance("SHA-1")
        val buffer = ByteArray(256 * 1024)
        file.inputStream().use { input ->
            while (true) {
                checkActive()
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().hex()
    }
}

/// Next 的 SHA-1 和 ThumbHash 都使用小写十六进制。
internal fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
