package com.ziad.intercom

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * The only place the app writes what it is doing, kept small and in memory, plus a file for a
 * crash so it survives the process dying. There is no adb here: the home screen shows this text,
 * so a failure can be read off the phone instead of guessed at.
 */
object Diagnostics {
  private const val MAX_LINES = 300

  private val lock = Any()
  private val lines = ArrayDeque<String>()
  private val _text = MutableStateFlow("")
  val text: StateFlow<String> = _text.asStateFlow()

  private val stamp = SimpleDateFormat("HH:mm:ss", Locale.US)

  fun log(message: String) {
    append("${stamp.format(Date())}  $message")
  }

  fun record(error: Throwable, note: String? = null) {
    if (note != null) log(note)
    append("${stamp.format(Date())}  ${error.javaClass.name}: ${error.message}")
    error.stackTrace.take(12).forEach { frame -> append("        at $frame") }
    val cause = error.cause
    if (cause != null) {
      append("        caused by ${cause.javaClass.name}: ${cause.message}")
      cause.stackTrace.take(8).forEach { frame -> append("        at $frame") }
    }
  }

  /** Reads a crash written by a previous run, so the screen is not blank after a hard crash. */
  fun restore(previous: String?) {
    if (previous.isNullOrBlank()) return
    append("---- crash from the previous run ----")
    previous.lineSequence().take(60).forEach { append("  $it") }
    append("-------------------------------------")
  }

  fun clear() {
    synchronized(lock) {
      lines.clear()
      _text.value = ""
    }
  }

  private fun append(line: String) {
    synchronized(lock) {
      lines.addLast(line)
      while (lines.size > MAX_LINES) lines.removeFirst()
      _text.value = lines.joinToString("\n")
    }
  }
}
