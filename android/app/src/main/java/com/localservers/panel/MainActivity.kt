package com.localservers.panel

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.text.TextUtils
import android.view.Gravity
import android.view.KeyEvent
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URL

// LocalServers for Android: the phone is the server. The app starts the bundled Node.js
// runtime with the panel's server.js and shows it in a WebView on 127.0.0.1.
class MainActivity : Activity() {

    private lateinit var host: FrameLayout
    private lateinit var title: TextView
    private lateinit var sub: TextView
    private var web: WebView? = null
    private var pending: ValueCallback<Array<Uri>>? = null
    private var loaded = false

    private val fileReq = 1001
    private val bg = 0xFF0B1220.toInt()
    private val barBg = 0xFF111827.toInt()

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bg)
        }
        setContentView(root, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(buildBar(), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        host = FrameLayout(this)
        root.addView(host, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        askNotificationPermission()
        startPanel()
        showStarting()
        waitForPanel()
    }

    private fun barButton(text: String, tip: String, onClick: () -> Unit): Button = Button(this).apply {
        this.text = text
        contentDescription = tip
        textSize = 16f
        isAllCaps = false
        minWidth = 0
        minimumWidth = 0
        setPadding(dp(12), dp(4), dp(12), dp(4))
        setTextColor(Color.WHITE)
        setBackgroundColor(Color.TRANSPARENT)
        setOnClickListener { onClick() }
    }

    private fun buildBar(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(14), dp(4), dp(4), dp(4))
        setBackgroundColor(barBg)
        val texts = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL }
        title = TextView(this@MainActivity).apply {
            setTextColor(Color.WHITE)
            textSize = 14f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            text = getString(R.string.app_name)
        }
        sub = TextView(this@MainActivity).apply {
            setTextColor(0xFF9CA3AF.toInt())
            textSize = 11f
            maxLines = 1
            text = getString(R.string.starting)
        }
        texts.addView(title)
        texts.addView(sub)
        addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        addView(barButton("\u21bb", "Reload") { web?.reload() ?: waitForPanel() })
        addView(barButton("\u2139", "Info, log and addresses") { showInfo() })
    }

    private fun startPanel() {
        val i = Intent(this, PanelService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(i) else startService(i)
    }

    private fun askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf("android.permission.POST_NOTIFICATIONS"), 44)
        }
    }

    private fun showStarting() {
        host.removeAllViews()
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(24), dp(24), dp(24), dp(24))
            setBackgroundColor(bg)
        }
        box.addView(TextView(this).apply {
            text = getString(R.string.starting)
            setTextColor(Color.WHITE)
            textSize = 16f
            gravity = Gravity.CENTER
        })
        box.addView(TextView(this).apply {
            text = getString(R.string.starting_hint)
            setTextColor(0xFF9CA3AF.toInt())
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, 0)
        })
        host.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    // Waits for the panel to answer on 127.0.0.1, then shows it. No remote server is used.
    private fun waitForPanel() {
        Thread {
            var ok = false
            for (i in 0 until 60) {
                if (panelAnswers()) {
                    ok = true
                    break
                }
                Thread.sleep(500)
            }
            runOnUiThread {
                if (ok) {
                    open(PanelRuntime.URL)
                } else {
                    showStarting()
                    sub.text = getString(R.string.not_running)
                    toast("Panel did not start. Open info for the log.")
                }
            }
        }.start()
    }

    private fun panelAnswers(): Boolean = try {
        val c = URL(PanelRuntime.URL + "/").openConnection() as HttpURLConnection
        c.connectTimeout = 800
        c.readTimeout = 800
        val code = c.responseCode
        c.disconnect()
        code in 200..499
    } catch (e: Exception) {
        false
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun open(url: String) {
        if (loaded && web != null) {
            web?.loadUrl(url)
            return
        }
        host.removeAllViews()
        val w = WebView(this)
        val s = w.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.loadWithOverviewMode = true
        s.useWideViewPort = true
        s.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        s.setSupportZoom(false)
        s.userAgentString = s.userAgentString + " LocalServersApp/${BuildConfig.VERSION_NAME}"
        w.setBackgroundColor(bg)

        w.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, u: String?) {
                loaded = true
                sub.text = getString(R.string.running_on, urlLabel())
            }
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView,
                cb: ValueCallback<Array<Uri>>,
                params: android.webkit.WebChromeClient.FileChooserParams,
            ): Boolean {
                pending?.onReceiveValue(null)
                pending = cb
                return try {
                    val i = params.createIntent()
                    i.addCategory(Intent.CATEGORY_OPENABLE)
                    startActivityForResult(i, fileReq)
                    true
                } catch (e: Exception) {
                    pending = null
                    false
                }
            }
        }
        w.setDownloadListener { link, _, _, mime, _ ->
            try {
                val name = link.substringAfterLast('/').substringBefore('?').ifBlank { "download" }
                val req = DownloadManager.Request(Uri.parse(link))
                req.setTitle(name)
                req.setMimeType(mime)
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
                (getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
                toast("Downloading $name")
            } catch (e: Exception) {
                toast("Cannot download this file")
            }
        }
        host.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        web = w
        w.loadUrl(url)
    }

    private fun urlLabel(): String = "127.0.0.1:${PanelRuntime.PORT}"

    private fun lanAddresses(): List<String> = try {
        NetworkInterface.getNetworkInterfaces().toList()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses.toList() }
            .filterIsInstance<Inet4Address>()
            .map { "http://${it.hostAddress}:${PanelRuntime.PORT}" }
    } catch (e: Exception) {
        emptyList()
    }

    private fun showInfo() {
        val alive = PanelRuntime.alive()
        val msg = buildString {
            append(getString(if (alive) R.string.running else R.string.stopped))
            append("\n\n")
            append("Panel: ${PanelRuntime.URL}\n")
            val lan = lanAddresses()
            if (lan.isNotEmpty()) append("Network: " + lan.joinToString("\n") + "\n")
            if (PanelRuntime.lastError.isNotBlank()) append("\nLast error: ${PanelRuntime.lastError}\n")
            append("\nNode.js, files and servers run inside this app. Minecraft and Python eggs need Termux, because Java and Python are not part of the APK.\n")
            val log = PanelRuntime.logText()
            if (log.isNotBlank()) {
                append("\n--- panel log ---\n")
                append(log.takeLast(1500))
            }
        }
        val d = AlertDialog.Builder(this)
            .setTitle(getString(R.string.app_name))
            .setMessage(msg)
            .setPositiveButton("Close", null)
            .setNeutralButton("Restart panel") { _, _ ->
                PanelRuntime.stop()
                startPanel()
                loaded = false
                web?.destroy()
                web = null
                showStarting()
                waitForPanel()
            }
        if (alive) {
            d.setNegativeButton("Stop") { _, _ ->
                PanelRuntime.stop()
                loaded = false
                web?.destroy()
                web = null
                showStarting()
                sub.text = getString(R.string.stopped)
            }
        }
        d.show()
    }

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == fileReq) {
            val cb = pending
            pending = null
            if (cb != null) {
                var uris: Array<Uri>? = null
                if (resultCode == RESULT_OK && data != null) {
                    val one = data.data
                    val many = data.clipData
                    uris = when {
                        many != null -> Array(many.itemCount) { many.getItemAt(it).uri }
                        one != null -> arrayOf(one)
                        else -> null
                    }
                }
                cb.onReceiveValue(uris)
            }
            return
        }
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            val w = web
            if (w != null && w.canGoBack()) {
                w.goBack()
                return true
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onDestroy() {
        web?.destroy()
        web = null
        super.onDestroy()
    }
}
