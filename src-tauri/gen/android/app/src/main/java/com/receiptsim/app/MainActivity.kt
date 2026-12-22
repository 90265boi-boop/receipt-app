package com.receiptsim.app

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import java.io.File

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // 小票机始终是浅色界面：状态栏 / 导航栏都使用浅色样式（深色图标、透明底）。
    // 这样在 HyperOS / MIUI 开启系统深色模式或三键导航时，图标依然清晰、内容延伸到导航栏后面。
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    // 给前端暴露一个极小的桥接对象，用于把下载好的更新包交给系统安装器
    webView.addJavascriptInterface(InstallBridge(this), "ReceiptAndroid")
  }
}

/**
 * 应用内更新专用桥接：只暴露 installApk 一个方法，
 * 且只接受应用自己的 cache / files 目录下的 .apk 文件。
 * 调起系统安装器后，HyperOS 会弹出「继续安装 → 安装」确认，由用户决定是否更新。
 */
class InstallBridge(private val activity: Activity) {
  @JavascriptInterface
  fun installApk(path: String): Boolean {
    return try {
      val file = File(path).canonicalFile
      val inAppDir =
        file.path.startsWith(activity.cacheDir.canonicalPath) ||
          file.path.startsWith(activity.filesDir.canonicalPath)
      if (!inAppDir || !file.name.endsWith(".apk") || !file.isFile) return false
      activity.runOnUiThread {
        val uri: Uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
        val intent =
          Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
          }
        activity.startActivity(intent)
      }
      true
    } catch (e: Exception) {
      false
    }
  }
}
