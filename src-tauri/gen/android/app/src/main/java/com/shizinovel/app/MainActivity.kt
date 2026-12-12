package com.shizinovel.app

import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat.Type
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      // Keep the camera cutout safe even when the reader hides the status bar.
      val safe = insets.getInsets(Type.systemBars() or Type.displayCutout() or Type.ime())
      view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
      insets.inset(safe.left, safe.top, safe.right, safe.bottom)
    }
    ViewCompat.requestApplyInsets(content)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
    val origins = mutableSetOf("http://tauri.localhost", "https://tauri.localhost")
    if (BuildConfig.DEBUG) origins.add("http://localhost:1420")
    WebViewCompat.addWebMessageListener(webView, "ShiziSystemBars", origins) { _, message, _, mainFrame, _ ->
      if (!mainFrame) return@addWebMessageListener
      val options = runCatching { JSONObject(message.data!!) }.getOrNull() ?: return@addWebMessageListener
      val dark = options.optBoolean("dark")
      val content = findViewById<View>(android.R.id.content)
      content.setBackgroundColor(Color.parseColor(if (dark) "#202124" else "#FFFEFA"))
      val controller = WindowCompat.getInsetsController(window, content)
      controller.isAppearanceLightStatusBars = !dark
      controller.isAppearanceLightNavigationBars = !dark
      if (options.optBoolean("hidden")) {
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(Type.statusBars())
      } else {
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_DEFAULT
        controller.show(Type.statusBars())
      }
    }
  }
}
