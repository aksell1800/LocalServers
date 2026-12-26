package com.localservers.panel

import android.content.Context
import android.system.Os
import java.io.File

// Runs the LocalServers panel (server.js) on the phone itself with the bundled Node.js runtime.
object PanelRuntime {

    const val PORT = 3000
    const val URL = "http://127.0.0.1:$PORT"

    @Volatile
    var running = false
        private set

    @Volatile
    var lastError = ""
        private set

    private val log = StringBuilder()
    private var process: Process? = null
    private var reader: Thread? = null

    fun logText(): String = synchronized(log) { log.toString() }

    fun append(s: String) = synchronized(log) {
        log.append(s)
        if (log.length > 80000) log.delete(0, log.length - 80000)
    }

    private fun nodeBinary(ctx: Context): File =
        File(ctx.applicationInfo.nativeLibraryDir, "libnodert.so")

    // /data/app is the only place Android 10+ still allows exec(), so `node` is a symlink
    // from the app folder to that binary. Server startup commands use PATH, so this works.
    private fun makeNodeOnPath(ctx: Context): File {
        val binDir = File(ctx.filesDir, "bin").apply { mkdirs() }
        val link = File(binDir, "node")
        val target = nodeBinary(ctx)
        try {
            if (link.exists() || isSymlink(link)) link.delete()
            Os.symlink(target.absolutePath, link.absolutePath)
        } catch (e: Exception) {
            append("[app] cannot link node: ${e.message}\n")
        }
        return binDir
    }

    private fun isSymlink(f: File): Boolean = try {
        Os.lstat(f.absolutePath).st_mode and 0xF000 == 0xA000
    } catch (e: Exception) {
        false
    }

    /** Copies the panel from the APK assets into the app folder. Server data in data/ is kept. */
    fun install(ctx: Context) {
        val panel = File(ctx.filesDir, "panel").apply { mkdirs() }
        val marker = File(panel, ".version")
        val want = "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"
        val have = try {
            marker.readText()
        } catch (e: Exception) {
            ""
        }
        if (have == want) return
        panel.listFiles()?.filter { it.name != "data" }?.forEach { it.deleteRecursively() }
        copyAsset(ctx, "panel", panel)
        marker.writeText(want)
        append("[app] panel files installed\n")
    }

    private fun copyAsset(ctx: Context, src: String, dst: File) {
        val children = ctx.assets.list(src) ?: emptyArray()
        if (children.isEmpty()) {
            dst.parentFile?.mkdirs()
            ctx.assets.open(src).use { input ->
                dst.outputStream().use { output -> input.copyTo(output) }
            }
            return
        }
        dst.mkdirs()
        for (name in children) copyAsset(ctx, "$src/$name", File(dst, name))
    }

    @Synchronized
    fun start(ctx: Context): Boolean {
        if (running && process?.isAlive == true) return true
        lastError = ""
        install(ctx)
        val node = nodeBinary(ctx)
        if (!node.exists()) {
            lastError = "The Node.js runtime is missing from this APK (${node.absolutePath})."
            append("[app] $lastError\n")
            return false
        }
        node.setExecutable(true, false)
        val panel = File(ctx.filesDir, "panel")
        val binDir = makeNodeOnPath(ctx)
        return try {
            val pb = ProcessBuilder(node.absolutePath, "server.js")
            pb.directory(panel)
            pb.redirectErrorStream(true)
            val env = pb.environment()
            env["HOME"] = ctx.filesDir.absolutePath
            env["TMPDIR"] = ctx.cacheDir.absolutePath
            env["PATH"] = "${binDir.absolutePath}:/system/bin:/system/xbin"
            env["LD_LIBRARY_PATH"] = ctx.applicationInfo.nativeLibraryDir
            env["PORT"] = PORT.toString()
            env["PHONE_ROOT"] = "/sdcard"
            env["TERM"] = "dumb"
            val p = pb.start()
            process = p
            running = true
            append("[app] panel starting (node ${BuildConfig.VERSION_NAME})\n")
            reader = Thread {
                try {
                    p.inputStream.bufferedReader().forEachLine { append("$it\n") }
                } catch (e: Exception) {
                    append("[app] ${e.message}\n")
                }
            }.apply { isDaemon = true; start() }
            true
        } catch (e: Exception) {
            running = false
            lastError = e.message ?: "Cannot start the panel"
            append("[app] $lastError\n")
            false
        }
    }

    @Synchronized
    fun stop() {
        val p = process ?: return
        try {
            p.destroy()
        } catch (e: Exception) {
            // ignore
        }
        try {
            reader?.join(800)
        } catch (e: Exception) {
            // ignore
        }
        process = null
        reader = null
        running = false
        append("[app] panel stopped\n")
    }

    fun alive(): Boolean = running && process?.isAlive == true
}
