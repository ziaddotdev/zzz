package com.ziad.intercom.web

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.OutputStream
import java.net.URLDecoder

/**
 * Minimal HTTP/1.1 parser & writer for WebServer (Spec §6.4).
 * Caps headers at 8 KB and body at 64 KB. Rejects chunked transfer-encoding with 411.
 */
data class HttpRequest(
    val method: String,
    val path: String,
    val query: Map<String, String>,
    val headers: Map<String, String>,
    val body: ByteArray,
    val keepAlive: Boolean
)

data class HttpResponse(
    val status: Int,
    val reason: String,
    val headers: Map<String, String> = emptyMap(),
    val body: ByteArray = ByteArray(0)
) {
    companion object {
        fun json(status: Int, reason: String, jsonText: String): HttpResponse =
            HttpResponse(
                status = status,
                reason = reason,
                headers = mapOf(
                    "Content-Type" to "application/json; charset=utf-8",
                    "Cache-Control" to "no-store"
                ),
                body = jsonText.toByteArray(Charsets.UTF_8)
            )

        fun noContent(): HttpResponse = HttpResponse(204, "No Content")
    }
}

object HttpCodec {
    private const val MAX_HEADERS_BYTES = 8 * 1024
    const val MAX_BODY_BYTES = 64 * 1024

    fun readRequest(input: BufferedInputStream): Result<HttpRequest?> {
        val headerBuf = ByteArrayOutputStream()
        var matched = 0
        while (true) {
            val b = input.read()
            if (b == -1) return Result.success(null)
            headerBuf.write(b)
            if (headerBuf.size() > MAX_HEADERS_BYTES) {
                return Result.failure(IllegalArgumentException("header_too_large"))
            }
            matched = when {
                matched == 0 && b == '\r'.code -> 1
                matched == 1 && b == '\n'.code -> 2
                matched == 2 && b == '\r'.code -> 3
                matched == 3 && b == '\n'.code -> 4
                b == '\r'.code -> 1
                else -> 0
            }
            if (matched == 4) break
        }

        val headerText = headerBuf.toString(Charsets.ISO_8859_1.name())
        val lines = headerText.split("\r\n").filter { it.isNotEmpty() }
        if (lines.isEmpty()) return Result.success(null)

        val requestParts = lines[0].split(" ")
        if (requestParts.size < 3) return Result.failure(IllegalArgumentException("bad_request"))
        val method = requestParts[0].uppercase()
        val rawTarget = requestParts[1]
        val version = requestParts[2]

        val headers = linkedMapOf<String, String>()
        for (i in 1 until lines.size) {
            val idx = lines[i].indexOf(':')
            if (idx <= 0) continue
            headers[lines[i].substring(0, idx).trim().lowercase()] = lines[i].substring(idx + 1).trim()
        }

        val te = headers["transfer-encoding"]
        if (te != null && te.lowercase().contains("chunked")) {
            return Result.failure(IllegalStateException("chunked_not_allowed"))
        }

        val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
        if (contentLength < 0 || contentLength > MAX_BODY_BYTES) {
            return Result.failure(IllegalArgumentException("body_too_large"))
        }

        val body = ByteArray(contentLength)
        var offset = 0
        while (offset < contentLength) {
            val read = input.read(body, offset, contentLength - offset)
            if (read == -1) break
            offset += read
        }

        val qIdx = rawTarget.indexOf('?')
        val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
        val query = if (qIdx >= 0) parseQuery(rawTarget.substring(qIdx + 1)) else emptyMap()
        val conn = headers["connection"]?.lowercase()
        val keepAlive = if (conn != null) conn != "close" else version == "HTTP/1.1"

        return Result.success(HttpRequest(method, path, query, headers, body, keepAlive))
    }

    fun writeResponse(output: OutputStream, response: HttpResponse, keepAlive: Boolean) {
        val sb = StringBuilder()
        sb.append("HTTP/1.1 ").append(response.status).append(' ').append(response.reason).append("\r\n")
        sb.append("X-Content-Type-Options: nosniff\r\n")
        sb.append("Referrer-Policy: no-referrer\r\n")
        sb.append("Connection: ").append(if (keepAlive) "keep-alive" else "close").append("\r\n")
        for ((k, v) in response.headers) {
            sb.append(k).append(": ").append(v).append("\r\n")
        }
        if (response.status != 204) {
            sb.append("Content-Length: ").append(response.body.size).append("\r\n")
        }
        sb.append("\r\n")
        output.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
        if (response.status != 204 && response.body.isNotEmpty()) {
            output.write(response.body)
        }
        output.flush()
    }

    private fun parseQuery(raw: String): Map<String, String> {
        val map = linkedMapOf<String, String>()
        for (pair in raw.split('&')) {
            if (pair.isEmpty()) continue
            val idx = pair.indexOf('=')
            if (idx > 0) {
                val k = URLDecoder.decode(pair.substring(0, idx), "UTF-8")
                val v = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
                map[k] = v
            }
        }
        return map
    }
}
