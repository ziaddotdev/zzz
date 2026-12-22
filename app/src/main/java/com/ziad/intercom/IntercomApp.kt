package com.ziad.intercom

import android.app.Application
import java.io.File

/**
 * Catches anything that escapes a thread, writes it to files/last-crash.txt and keeps it on
 * screen, then lets the default handler kill the process as it would have anyway.
 */
class IntercomApp : Application() {
  override fun onCreate() {
    super.onCreate()
    Diagnostics.restore(readCrashFile())
    val previous = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, error ->
      runCatching {
        Diagnostics.record(error, "fatal on thread ${thread.name}")
        writeCrashFile(Diagnostics.text.value)
      }
      previous?.uncaughtException(thread, error)
    }
    Diagnostics.log("app started")
  }

  private fun crashFile(): File = File(filesDir, "last-crash.txt")

  private fun readCrashFile(): String? = runCatching {
    crashFile().takeIf { it.exists() }?.readText()
  }.getOrNull()

  private fun writeCrashFile(text: String) {
    runCatching { crashFile().writeText(text) }
  }
}
