package com.ziad.intercom.web

import org.json.JSONObject

/**
 * SignalLink abstraction decoupling CallEngine from TCP sockets (Spec §5.4).
 */
enum class LinkKind {
    TCP_PEER,
    WEB_CLIENT
}

enum class CallOrigin {
    NATIVE,
    WEB_DIRECT,
    WEB_BRIDGED
}

interface SignalLink {
    val kind: LinkKind
    fun send(message: JSONObject)
    fun close()
}

class WebSignalLink(
    private val session: WebSession,
    private val callId: String
) : SignalLink {
    override val kind: LinkKind = LinkKind.WEB_CLIENT

    override fun send(message: JSONObject) {
        val type = message.optString("type", "")
        when (type) {
            "ringing" -> session.push("ringing") { put("callId", callId) }
            "accept" -> session.push("accepted") { put("callId", callId) }
            "reject" -> session.push("declined") {
                put("callId", callId)
                put("reason", message.optString("reason", "DECLINED"))
            }
            "answer" -> session.push("answer") {
                put("callId", callId)
                put("sdp", message.optString("sdp", ""))
            }
            "ice" -> session.push("ice") {
                put("callId", callId)
                put("candidate", message.optJSONObject("candidate") ?: JSONObject())
            }
            "bye" -> session.push("ended") {
                put("callId", callId)
                put("reason", message.optString("reason", "HANGUP_REMOTE"))
            }
        }
    }

    override fun close() {
        session.push("ended") {
            put("callId", callId)
            put("reason", "HANGUP_REMOTE")
        }
    }
}
