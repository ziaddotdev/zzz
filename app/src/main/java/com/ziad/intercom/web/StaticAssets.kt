package com.ziad.intercom.web

import android.content.Context

/**
 * Reads the files in assets/web once into memory at service startup (Spec §6.3, §10.6).
 */
class StaticAssets(context: Context) {
    private val files: Map<String, AssetEntry>

    data class AssetEntry(
        val contentType: String,
        val bytes: ByteArray
    )

    init {
        val loaded = mutableMapOf<String, AssetEntry>()
        val targets = listOf(
            "index.html" to "text/html; charset=utf-8",
            "app.js" to "text/javascript; charset=utf-8",
            "app.css" to "text/css; charset=utf-8"
        )
        for ((name, mime) in targets) {
            val bytes = runCatching {
                context.assets.open("web/$name").use { it.readBytes() }
            }.getOrNull()
            if (bytes != null && bytes.isNotEmpty()) {
                loaded["/$name"] = AssetEntry(mime, bytes)
            }
        }
        files = loaded
    }

    fun get(path: String): AssetEntry {
        val key = if (path == "/") "/index.html" else path
        return files[key] ?: if (key == "/index.html") {
            AssetEntry(
                "text/plain; charset=utf-8",
                "ملفات واجهة المتصفح غير موجودة في النسخة دي.".toByteArray(Charsets.UTF_8)
            )
        } else {
            AssetEntry("text/plain; charset=utf-8", ByteArray(0))
        }
    }

    fun has(path: String): Boolean {
        val key = if (path == "/") "/index.html" else path
        return files.containsKey(key)
    }
}
