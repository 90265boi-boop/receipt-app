package com.receiptsim.app

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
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
    // 给前端暴露一个极小的桥接对象：安装更新包、检查/申请「安装未知应用」权限、用浏览器打开下载链接
    webView.addJavascriptInterface(InstallBridge(this), "ReceiptAndroid")
  }
}

/**
 * 应用内更新专用桥接：
 * - installApk：只接受应用自己的 cache / files 目录下的 .apk 文件，交给系统安装器（HyperOS 会弹出「继续安装 → 安装」确认）
 * - canInstallPackages / openInstallPermissionSettings：HyperOS / Android 8+ 默认不允许普通应用安装 APK，
 *   先检查「安装未知应用」开关；未打开时带用户去本应用的授权页，授权后再回来更新
 * - openUrl：下载太慢或被拦截时，用系统浏览器打开下载链接作为兜底（仅允许 https）
 */
class InstallBridge(private val activity: Activity) {
  @JavascriptInterface
  fun canInstallPackages(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      activity.packageManager.canRequestPackageInstalls()
    } else {
      true
    }
  }

  @JavascriptInterface
  fun openInstallPermissionSettings(): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        activity.runOnUiThread {
          val intent =
            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)).apply {
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
          activity.startActivity(intent)
        }
      }
      true
    } catch (e: Exception) {
      false
    }
  }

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

  @JavascriptInterface
  fun openUrl(url: String): Boolean {
    return try {
      val uri = Uri.parse(url)
      if (uri.scheme != "https") return false
      activity.runOnUiThread {
        val intent = Intent(Intent.ACTION_VIEW, uri).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        activity.startActivity(intent)
      }
      true
    } catch (e: Exception) {
      false
    }
  }
}
