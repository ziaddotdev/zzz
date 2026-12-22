package com.ziad.intercom.web

import org.json.JSONArray
import org.json.JSONObject

/**
 * Translates the /api requests into CallEngine operations and rewrites .local
 * mDNS ICE candidates to the HTTP socket address (Spec §5.3, §5.4, §8.4).
 */
class WebGateway(
    private val selfId: String,
    private val selfName: String,
    private val peersProvider: () -> JSONArray,
    private val onStartCall: (session: WebSession, peerId: String) -> String?,
    private val onHangup: (callId: String) -> Unit,
    private val onDecline: (callId: String) -> Unit,
    private val onOffer: (callId: String, sdp: String) -> Unit,
    private val onIce: (callId: String, candidate: String, sdpMid: String?, sdpMLineIndex: Int) -> Unit,
    private val onSessionChanged: (WebSession?) -> Unit
) {
    @Volatile var currentSession: WebSession? = null
        private set

    fun handleHello(body: JSONObject): HttpResponse {
        val existing = currentSession
        if (existing != null && !existing.isExpired()) {
            return HttpResponse.json(409, "Conflict", """{"error":"busy"}""")
        }
        val name = body.optString("name", "").trim().take(60)
        if (name.isEmpty()) {
            return HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
        }
        val session = WebSession(name)
        currentSession = session
        onSessionChanged(session)

        val resp = JSONObject().apply {
            put("token", session.token)
            put("sessionId", session.sessionId)
            put("self", JSONObject().apply {
                put("id", selfId)
                put("name", selfName)
            })
            put("peers", peersProvider())
        }
        return HttpResponse.json(200, "OK", resp.toString())
    }

    fun killSession() {
        currentSession?.close()
        currentSession = null
        onSessionChanged(null)
    }

    fun handleCall(session: WebSession, body: JSONObject): HttpResponse {
        val peerId = body.optString("peerId", "").trim()
        if (peerId.isEmpty()) {
            return HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
        }
        val callId = onStartCall(session, peerId)
            ?: return HttpResponse.json(409, "Conflict", """{"error":"busy"}""")
        return HttpResponse.json(200, "OK", JSONObject().put("callId", callId).toString())
    }

    fun handleDecline(body: JSONObject): HttpResponse {
        val callId = body.optString("callId", "").trim()
        if (callId.isNotEmpty()) onDecline(callId)
        return HttpResponse.noContent()
    }

    fun handleHangup(body: JSONObject): HttpResponse {
        val callId = body.optString("callId", "").trim()
        if (callId.isNotEmpty()) onHangup(callId)
        return HttpResponse.noContent()
    }

    fun handleSignal(body: JSONObject, remoteIp: String): HttpResponse {
        val callId = body.optString("callId", "").trim()
        val kind = body.optString("kind", "")
        if (callId.isEmpty()) return HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")

        return when (kind) {
            "offer" -> {
                val sdp = body.optString("sdp", "")
                if (sdp.isEmpty()) HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
                else {
                    onOffer(callId, sdp)
                    HttpResponse.noContent()
                }
            }
            "ice" -> {
                val candObj = body.optJSONObject("candidate")
                    ?: return HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
                val raw = candObj.optString("candidate", "")
                val rewritten = rewriteCandidate(raw, remoteIp)
                val sdpMid = if (candObj.isNull("sdpMid")) null else candObj.optString("sdpMid")
                val sdpMLineIndex = candObj.optInt("sdpMLineIndex", 0)
                onIce(callId, rewritten, sdpMid, sdpMLineIndex)
                HttpResponse.noContent()
            }
            else -> HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
        }
    }

    fun peersResponse(): HttpResponse = HttpResponse.json(
        200,
        "OK",
        JSONObject().apply {
            put("self", JSONObject().apply {
                put("id", selfId)
                put("name", selfName)
            })
            put("peers", peersProvider())
        }.toString()
    )

    companion object {
        fun rewriteCandidate(raw: String, remoteIp: String): String {
            // candidate:1 1 udp 2122260223 a4f2c1d8-....local 54321 typ host ...
            val parts = raw.split(" ").toMutableList()
            if (parts.size > 4 && parts[4].endsWith(".local", ignoreCase = true)) {
                parts[4] = remoteIp
            }
            return parts.joinToString(" ")
        }
    }
}
