package com.graphene.app

import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import java.io.File

// Handed to the page as window.grapheneBars: it says which theme the page shows (the Theme setting, not the phone's mode), so the
// status and navigation bars' icons are light on a dark page and dark on a light one
class BarsBridge(private val activity: MainActivity) {
  @JavascriptInterface
  fun setDark(dark: Boolean) = activity.runOnUiThread { activity.setBarsDark(dark) }
}

// Handed to the page as window.grapheneShell: Back with nothing open leaves the app, which puts it in the background. Ending the process
// (the exit command) tears it down under the WebView's threads, and Android logs a crash each time
class ShellBridge(private val activity: MainActivity) {
  @JavascriptInterface
  fun leave() = activity.runOnUiThread { activity.leave() }
}

// Handed to the page as window.grapheneExport: the page has built a zip of a vault in the app's storage, and `save` offers that file to
// the system's "Save as" screen (Downloads, Drive, any app that offers a place), which is how a phone gets a file out of the app. The
// answer comes back as window.__grapheneExportDone("saved" | "cancelled" | "failed")
class ExportBridge(private val activity: MainActivity) {
  @JavascriptInterface
  fun save(path: String, name: String) = activity.runOnUiThread { activity.saveZip(path, name) }
}

class MainActivity : TauriActivity() {
  private var webView: WebView? = null
  // The file waiting for the "Save as" screen's answer
  private var zipToSave: File? = null

  private val createZip = registerForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
    val file = zipToSave
    zipToSave = null
    if (uri == null || file == null) {
      zipSaved("cancelled")
    } else {
      // The copy can take a moment for a big vault: not on the UI thread
      Thread {
        val copied = try {
          contentResolver.openOutputStream(uri, "wt")?.use { out -> file.inputStream().use { it.copyTo(out) } } != null
        } catch (e: Exception) {
          false
        }
        zipSaved(if (copied) "saved" else "failed")
      }.start()
    }
  }

  fun saveZip(path: String, name: String) {
    val file = File(path)
    // Only a file in the app's own storage: the page cannot hand over anything else of the phone's
    val inside = try {
      file.canonicalPath.startsWith(File(applicationInfo.dataDir).canonicalPath + File.separator)
    } catch (e: Exception) {
      false
    }
    if (zipToSave != null || !inside || !file.isFile) return zipSaved("failed")
    zipToSave = file
    try {
      createZip.launch(name)
    } catch (e: Exception) {
      zipToSave = null
      zipSaved("failed")
    }
  }

  private fun zipSaved(result: String) = runOnUiThread {
    webView?.evaluateJavascript("window.__grapheneExportDone && window.__grapheneExportDone('$result')", null)
  }

  // The page's theme once it has said (null before: the phone's night mode decides, as enableEdgeToEdge() does by itself)
  private var barsDark: Boolean? = null

  private fun applyBars() {
    // No scrims: the page paints behind both bars, so the navigation bar is the app's own colour. (enableEdgeToEdge()'s default scrim,
    // drawn behind a 3-button bar, was a white or grey strip against the page; the system adds its own when contrast is enforced)
    val status = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT, this::barsAreDark)
    val navigation = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT, this::barsAreDark)
    enableEdgeToEdge(statusBarStyle = status, navigationBarStyle = navigation)
    window.isNavigationBarContrastEnforced = false
  }

  private fun barsAreDark(resources: android.content.res.Resources): Boolean =
    barsDark ?: ((resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES)

  fun setBarsDark(dark: Boolean) {
    if (barsDark == dark) return
    barsDark = dark
    applyBars()
  }

  fun leave() {
    moveTaskToBack(true)
  }

  // Back while the page is still loading (after that useAndroidLifecycle has it): the default closes the activity, which ends the process
  @Deprecated("Deprecated in Java")
  override fun onBackPressed() = leave()

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    webView.addJavascriptInterface(BarsBridge(this), "grapheneBars")
    webView.addJavascriptInterface(ShellBridge(this), "grapheneShell")
    webView.addJavascriptInterface(ExportBridge(this), "grapheneExport")
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    applyBars()
    super.onCreate(savedInstanceState)
    // Edge-to-edge windows are not resized by the soft keyboard (the WebView only shrinks its visual viewport, and the page pans, so
    // the header and the formatting row scroll off the top). Pad the content by the keyboard's height instead: the WebView, and so
    // the page's window, ends where the keyboard starts.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById<View>(android.R.id.content)) { view, insets ->
      view.updatePadding(bottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
      insets
    }
  }

  // uiMode is in configChanges, so a switch of the system's light or dark mode does not recreate the activity: set the system bars'
  // icon colours again, or they keep the old mode's (dark icons on the dark theme's near-black frame)
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applyBars()
  }
}
