package com.localservers.panel

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.KeyEvent
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import android.app.DownloadManager

// LocalServers for Android: a small WebView that opens the panel on your phone or VPS.
class MainActivity : Activity() {

    private lateinit var prefs: SharedPreferences
    private lateinit var host: FrameLayout
    private lateinit var title: TextView
    private var web: WebView? = null
    private var pending: ValueCallback<Array<Uri>>? = null

    private val fileReq = 1001
    private val bg = 0xFF0B1220.toInt()
    private val barBg = 0xFF111827.toInt()
    private val muted = 0xFF9CA3AF.toInt()

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        prefs = getSharedPreferences("localservers", MODE_PRIVATE)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bg)
        }
        setContentView(root, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(buildBar(), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        host = FrameLayout(this)
        root.addView(host, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        val url = prefs.getString("url", "").orEmpty()
        if (url.isBlank()) showSetup() else open(url)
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
        title = TextView(this@MainActivity).apply {
            setTextColor(Color.WHITE)
            textSize = 14f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            text = getString(R.string.app_name)
        }
        addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        addView(barButton("\u21bb", "Reload") { web?.reload() })
        addView(barButton("\u2302", "Home") {
            val u = prefs.getString("url", "").orEmpty()
            if (u.isNotBlank()) open(u) else showSetup()
        })
        addView(barButton("\u2699", "Change address") { showSetup() })
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun open(raw: String) {
        val url = normalize(raw)
        prefs.edit().putString("url", url).apply()
        web?.destroy()
        host.removeAllViews()

        val w = WebView(this)
        val s = w.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.databaseEnabled = true
        s.loadWithOverviewMode = true
        s.useWideViewPort = true
        s.setSupportZoom(false)
        s.userAgentString = s.userAgentString + " LocalServersApp/2.0.1"
        w.setBackgroundColor(bg)

        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                val u = req.url
                val here = try {
                    Uri.parse(view.url ?: "")
                } catch (e: Exception) {
                    null
                }
                if ((u.scheme == "http" || u.scheme == "https") && here != null && here.host == u.host) return false
                return openOutside(u)
            }
        }

        w.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView,
                cb: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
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
        title.text = url.substringAfter("://")
        w.loadUrl(url)
    }

    private fun openOutside(u: Uri): Boolean = try {
        startActivity(Intent(Intent.ACTION_VIEW, u))
        true
    } catch (e: Exception) {
        false
    }

    private fun showSetup() {
        host.removeAllViews()
        web?.destroy()
        web = null
        title.text = getString(R.string.app_name)

        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(22), dp(22), dp(22), dp(22))
            setBackgroundColor(bg)
        }
        val head = TextView(this).apply {
            text = getString(R.string.connect_title)
            setTextColor(Color.WHITE)
            textSize = 20f
            gravity = Gravity.CENTER
        }
        val sub = TextView(this).apply {
            text = getString(R.string.connect_hint)
            setTextColor(muted)
            textSize = 13f
            gravity = Gravity.CENTER
        }
        val input = EditText(this).apply {
            hint = "http://192.168.1.10:3000"
            setText(prefs.getString("url", ""))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setTextColor(Color.WHITE)
            setHintTextColor(muted)
            setSingleLine()
            setBackgroundColor(barBg)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        val go = Button(this).apply {
            text = getString(R.string.connect)
            isAllCaps = false
            setBackgroundColor(0xFF2563EB.toInt())
            setTextColor(Color.WHITE)
            setOnClickListener {
                val v = input.text.toString().trim()
                if (v.isBlank()) toast("Enter the panel address") else open(v)
            }
        }
        fun add(v: android.view.View, h: Int, top: Int = 0) {
            val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, h)
            lp.topMargin = dp(top)
            box.addView(v, lp)
        }
        add(head, ViewGroup.LayoutParams.WRAP_CONTENT)
        add(sub, ViewGroup.LayoutParams.WRAP_CONTENT, 8)
        add(input, ViewGroup.LayoutParams.WRAP_CONTENT, 18)
        add(go, dp(46), 12)
        host.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun normalize(raw: String): String {
        var u = raw.trim()
        if (!u.startsWith("http://", true) && !u.startsWith("https://", true)) u = "http://$u"
        while (u.endsWith("/")) u = u.dropLast(1)
        return u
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
