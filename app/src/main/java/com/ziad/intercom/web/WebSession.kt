package com.ziad.intercom.web

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID

/**
 * Single browser session with token, monotonic bounded event queue (max 200),
 * long-poll waiters (25 s max), and 10 min idle timeout (Spec §5.7, §6.2).
 */
class WebSession(val displayName: String) {
    val token: String = ByteArray(24).let {
        SecureRandom().nextBytes(it)
        Base64.getUrlEncoder().withoutPadding().encodeToString(it)
    }
    val sessionId: String = "web:${UUID.randomUUID()}"
    @Volatile var lastActivityMs: Long = System.currentTimeMillis()
        private set

    private val lock = Any()
    private val events = ArrayDeque<Pair<Long, JSONObject>>()
    private val waiters = mutableListOf<CompletableDeferred<Unit>>()
    private var nextSeq = 1L

    fun matchesToken(provided: String?): Boolean {
        if (provided == null) return false
        val ok = MessageDigest.isEqual(
            token.toByteArray(Charsets.UTF_8),
            provided.toByteArray(Charsets.UTF_8)
        )
        if (ok) lastActivityMs = System.currentTimeMillis()
        return ok
    }

    fun isExpired(nowMs: Long = System.currentTimeMillis()): Boolean {
        val idleLimitMs = 10L * 60 * 1000L
        return nowMs - lastActivityMs > idleLimitMs
    }

    fun push(type: String, fill: JSONObject.() -> Unit = {}) {
        synchronized(lock) {
            val seq = nextSeq++
            val obj = JSONObject().apply {
                put("seq", seq)
                put("type", type)
                fill()
            }
            events.addLast(seq to obj)
            while (events.size > MAX_EVENTS) events.removeFirst()
            waiters.forEach { it.complete(Unit) }
            waiters.clear()
        }
    }

    suspend fun poll(afterSeq: Long, timeoutMs: Long = 25_000L): JSONArray {
        lastActivityMs = System.currentTimeMillis()
        val immediate = snapshotAfter(afterSeq)
        if (immediate.length() > 0) return immediate

        val signal = CompletableDeferred<Unit>()
        synchronized(lock) { waiters.add(signal) }
        withTimeoutOrNull(timeoutMs) { signal.await() }
        synchronized(lock) { waiters.remove(signal) }
        lastActivityMs = System.currentTimeMillis()
        return snapshotAfter(afterSeq)
    }

    fun close() {
        synchronized(lock) {
            events.clear()
            waiters.forEach { it.complete(Unit) }
            waiters.clear()
        }
    }

    private fun snapshotAfter(afterSeq: Long): JSONArray = synchronized(lock) {
        JSONArray().apply {
            events.forEach { (seq, obj) ->
                if (seq > afterSeq) put(obj)
            }
        }
    }

    companion object {
        const val MAX_EVENTS = 200
    }
}
