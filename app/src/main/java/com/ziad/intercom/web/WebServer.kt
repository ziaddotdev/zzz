package com.ziad.intercom.web

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.BufferedInputStream
import java.net.InetAddress
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket

/**
 * Embedded TLS 1.2+ HTTP/1.1 server bound to 0.0.0.0:8443 serving assets/web/*
 * and same-origin /api/* routes with strict CSP and no CORS headers (Spec §6, §9.3).
 */
class WebServer(
    private val sslContext: SSLContext,
    private val assets: StaticAssets,
    private val gateway: WebGateway,
    private val scope: CoroutineScope,
    private val port: Int = 8443
) {
    private var serverSocket: SSLServerSocket? = null
    private var acceptJob: Job? = null
    private val activeConnections = AtomicInteger(0)

    fun start() {
        val ss = (sslContext.serverSocketFactory.createServerSocket(port, 8) as SSLServerSocket).apply {
            enabledProtocols = arrayOf("TLSv1.2", "TLSv1.3")
            needClientAuth = false
        }
        serverSocket = ss
        acceptJob = scope.launch(Dispatchers.IO) {
            while (isActive && !ss.isClosed) {
                val socket = runCatching { ss.accept() }.getOrNull() ?: break
                val remoteAddr = socket.inetAddress
                if (!isAllowedLanAddress(remoteAddr) || activeConnections.incrementAndGet() > MAX_CONNS) {
                    activeConnections.decrementAndGet()
                    runCatching { socket.close() }
                    continue
                }
                launch(Dispatchers.IO) {
                    try {
                        socket.soTimeout = 30_000
                        val input = BufferedInputStream(socket.getInputStream())
                        val output = socket.getOutputStream()
                        val remoteIp = remoteAddr.hostAddress ?: "127.0.0.1"
                        while (isActive && !socket.isClosed) {
                            val reqResult = HttpCodec.readRequest(input)
                            if (reqResult.isFailure) {
                                val err = reqResult.exceptionOrNull()
                                val status = if (err is IllegalStateException) 411 else 400
                                HttpCodec.writeResponse(
                                    output,
                                    HttpResponse.json(status, "Error", """{"error":"badrequest"}"""),
                                    false
                                )
                                break
                            }
                            val req = reqResult.getOrNull() ?: break
                            val res = route(req, remoteIp)
                            HttpCodec.writeResponse(output, res, req.keepAlive)
                            if (!req.keepAlive) break
                        }
                    } finally {
                        activeConnections.decrementAndGet()
                        runCatching { socket.close() }
                    }
                }
            }
        }
    }

    fun stop() {
        acceptJob?.cancel()
        runCatching { serverSocket?.close() }
        serverSocket = null
        gateway.killSession()
    }

    private suspend fun route(req: HttpRequest, remoteIp: String): HttpResponse {
        if (req.method == "GET" && (req.path == "/" || req.path == "/index.html" || req.path == "/app.js" || req.path == "/app.css")) {
            if (!assets.has(req.path) && req.path != "/") {
                return HttpResponse(404, "Not Found")
            }
            val entry = assets.get(req.path)
            return HttpResponse(
                status = 200,
                reason = "OK",
                headers = mapOf(
                    "Content-Type" to entry.contentType,
                    "Cache-Control" to "no-store",
                    "Content-Security-Policy" to CSP
                ),
                body = entry.bytes
            )
        }

        if (req.path == "/api/hello" && req.method == "POST") {
            val json = runCatching { JSONObject(req.body.toString(Charsets.UTF_8)) }.getOrNull()
                ?: return HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
            return gateway.handleHello(json)
        }

        if (req.path.startsWith("/api/")) {
            val session = gateway.currentSession
            if (session == null || session.isExpired() || !session.matchesToken(req.headers["x-session"])) {
                return HttpResponse.json(401, "Unauthorized", """{"error":"session"}""")
            }
            return when {
                req.path == "/api/peers" && req.method == "GET" -> gateway.peersResponse()
                req.path == "/api/events" && req.method == "GET" -> {
                    val after = req.query["after"]?.toLongOrNull() ?: 0L
                    val arr = session.poll(after)
                    if (arr.length() == 0) HttpResponse.noContent()
                    else HttpResponse.json(200, "OK", arr.toString())
                }
                req.path == "/api/call" && req.method == "POST" ->
                    parseJson(req.body)?.let { gateway.handleCall(session, it) }
                        ?: HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
                req.path == "/api/answer" && req.method == "POST" -> HttpResponse.noContent()
                req.path == "/api/decline" && req.method == "POST" ->
                    parseJson(req.body)?.let { gateway.handleDecline(it) }
                        ?: HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
                req.path == "/api/hangup" && req.method == "POST" ->
                    parseJson(req.body)?.let { gateway.handleHangup(it) }
                        ?: HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
                req.path == "/api/signal" && req.method == "POST" ->
                    parseJson(req.body)?.let { gateway.handleSignal(it, remoteIp) }
                        ?: HttpResponse.json(400, "Bad Request", """{"error":"badrequest"}""")
                else -> HttpResponse(405, "Method Not Allowed")
            }
        }

        return HttpResponse(404, "Not Found")
    }

    private fun parseJson(bytes: ByteArray): JSONObject? =
        runCatching { JSONObject(bytes.toString(Charsets.UTF_8)) }.getOrNull()

    private fun isAllowedLanAddress(addr: InetAddress?): Boolean {
        if (addr == null) return false
        return addr.isSiteLocalAddress || addr.isLoopbackAddress
    }

    companion object {
        const val MAX_CONNS = 8
        const val CSP =
            "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
                "img-src 'self' data:; media-src 'self' blob:; font-src 'self'; " +
                "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    }
}
