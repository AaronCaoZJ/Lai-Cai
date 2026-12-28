package top.caozhijun.laicai

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.WindowInsets
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/**
 * 来财的外壳：全屏 WebView 打开线上的 caozhijun.top/Lai-Cai/，网页更新不用重装 app。
 * 网页通过 LaiCaiAndroid.postMessage 发两种消息：widget（小组件数据）、save（导出档案，弹「另存为」）。
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSave: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = FrameLayout(this)
        root.setBackgroundColor(getColor(R.color.page_bg))
        web = WebView(this)
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        setContentView(root)
        // Android 11 起自己处理状态栏、导航栏、键盘让出的位置：网页不钻到它们底下
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            root.setOnApplyWindowInsetsListener { v, insets ->
                val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsets.CONSUMED
            }
        }

        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.setSupportZoom(false)

        // 只把 LaiCaiAndroid 放进来财自己的页面（主框架、来源是 caozhijun.top）；市场页沙箱 iframe 的来源是 null，拿不到
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "LaiCaiAndroid", setOf(ORIGIN)) { _, message, origin, isMainFrame, _ ->
                if (isMainFrame && origin.toString() == ORIGIN) onMessage(message.data)
            }
        }

        web.webViewClient = object : WebViewClient() {
            // 来财以外的链接（GitHub、数据来源）交给浏览器打开
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                if (u.scheme == "https" && u.host == HOST && (u.path ?: "").startsWith("/Lai-Cai")) return false
                return try { startActivity(Intent(Intent.ACTION_VIEW, u)); true } catch (e: Exception) { true }
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            // 设置里「导入档案」的选文件
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try { startActivityForResult(params.createIntent(), REQ_FILE); true } catch (e: Exception) { fileCallback = null; false }
            }
        }

        if (savedInstanceState != null) web.restoreState(savedInstanceState) else web.loadUrl(URL)
    }

    private fun onMessage(raw: String?) {
        val o = try { JSONObject(raw ?: return) } catch (e: Exception) { return }
        when (o.optString("type")) {
            "widget" -> EarnWidget.save(applicationContext, o.optString("data"))
            "save" -> {
                pendingSave = o.optString("content")
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json").putExtra(Intent.EXTRA_TITLE, o.optString("name", "laicai.json"))
                try { startActivityForResult(intent, REQ_SAVE) } catch (e: Exception) { pendingSave = null }
            }
        }
    }

    @Deprecated("Activity 的 onActivityResult")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        when (requestCode) {
            REQ_FILE -> { fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data)); fileCallback = null }
            REQ_SAVE -> {
                val uri = data?.data
                val text = pendingSave
                pendingSave = null
                if (resultCode == RESULT_OK && uri != null && text != null) {
                    try {
                        contentResolver.openOutputStream(uri)?.use { it.write(text.toByteArray(Charsets.UTF_8)) }
                        Toast.makeText(this, "已导出", Toast.LENGTH_SHORT).show()
                    } catch (e: Exception) {
                        Toast.makeText(this, "导出失败", Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }
    }

    @Deprecated("Activity 的 onBackPressed")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else @Suppress("DEPRECATION") super.onBackPressed()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onResume() { super.onResume(); web.onResume() }
    override fun onPause() { web.onPause(); super.onPause() }
    override fun onStop() { super.onStop(); EarnWidget.refresh(applicationContext) }

    companion object {
        const val HOST = "caozhijun.top"
        const val ORIGIN = "https://caozhijun.top"
        const val URL = "https://caozhijun.top/Lai-Cai/"
        const val REQ_FILE = 1
        const val REQ_SAVE = 2
    }
}
