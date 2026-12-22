package com.ziad.intercom

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.content.ContextCompat
import com.ziad.intercom.web.CertStore
import com.ziad.intercom.web.StaticAssets
import com.ziad.intercom.web.WebGateway
import com.ziad.intercom.web.WebServer
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.net.Inet4Address
import java.net.NetworkInterface
import java.security.SecureRandom

/**
 * Hosts the HTTPS server that serves the browser client in app/src/main/assets/web.
 *
 * There is no call engine in this repository yet. [WebGateway] needs a peer list and four call
 * callbacks, so it is wired here to an empty peer list and no-op handlers: the page loads and can
 * pair, but it will show no devices and a call request is answered with 409. That is the one
 * stub in the app, and it goes away when the engine from the build spec lands.
 */
class IntercomWebService : Service() {

  data class State(
    val running: Boolean = false,
    val url: String? = null,
    val error: String? = null,
  )

  private val crashHandler = CoroutineExceptionHandler { _, error ->
    Diagnostics.record(error, "uncaught in the server scope")
  }

  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO + crashHandler)
  private var server: WebServer? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    createChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    Diagnostics.log("service started")
    try {
      startForeground(NOTIFICATION_ID, buildNotification(getString(R.string.home_state_starting)))
    } catch (error: Throwable) {
      // Android 12+ can refuse a foreground service type. Losing the notification is bad, but
      // losing the app is worse: keep serving and show why on screen.
      Diagnostics.record(error, "startForeground refused; running without it")
    }
    if (server == null) startServer()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    Diagnostics.log("service stopping")
    server?.stop()
    server = null
    scope.cancel()
    super.onDestroy()
  }

  private fun startServer() {
    scope.launch {
      val started = runCatching {
        Diagnostics.log("looking for a LAN address")
        val address = lanAddress() ?: error(getString(R.string.home_no_address))
        Diagnostics.log("LAN address $address; loading the certificate")
        val sslContext = withContext(Dispatchers.IO) {
          CertStore(applicationContext) { tlsPassword() }.loadOrGenerate(address)
        }
        val gateway = WebGateway(
          selfId = SELF_ID,
          selfName = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android",
          peersProvider = { JSONArray() },
          onStartCall = { _, _ -> null },
          onHangup = {},
          onDecline = {},
          onOffer = { _, _ -> },
          onIce = { _, _, _, _ -> },
          onSessionChanged = {},
        )
        val running = WebServer(
          sslContext = sslContext,
          assets = StaticAssets(applicationContext),
          gateway = gateway,
          scope = scope,
          port = PORT,
        )
        running.start()
        server = running
        Diagnostics.log("listening on https://$address:$PORT")
        "https://" + address + ":" + PORT
      }
      started
        .onSuccess { url ->
          _state.value = State(running = true, url = url)
          notify(getString(R.string.notification_text, url))
        }
        .onFailure { failure ->
          Diagnostics.record(failure, "server did not start")
          val message = failure.message ?: failure.javaClass.simpleName
          _state.value = State(running = false, error = message)
          notify(getString(R.string.home_state_error, message))
        }
    }
  }

  /**
   * The password that protects the generated PKCS12 file. It guards nothing from a rooted
   * device; it is here so the key on disk is not naked, which is what the spec asks for.
   */
  private fun tlsPassword(): CharArray {
    val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val stored = prefs.getString(KEY_TLS_PASSWORD, null)
    if (stored != null) return stored.toCharArray()
    val bytes = ByteArray(32)
    SecureRandom().nextBytes(bytes)
    val created = bytes.joinToString(separator = "") { byte -> "%02x".format(byte) }
    prefs.edit().putString(KEY_TLS_PASSWORD, created).apply()
    return created.toCharArray()
  }

  private fun lanAddress(): String? {
    val interfaces = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
    for (candidate in interfaces) {
      if (!candidate.isUp || candidate.isLoopback) continue
      val addresses = candidate.inetAddresses.toList()
      for (address in addresses) {
        if (address is Inet4Address && address.isSiteLocalAddress) {
          return address.hostAddress
        }
      }
    }
    return null
  }

  private fun createChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    val channel = NotificationChannel(
      CHANNEL_ID,
      getString(R.string.notification_channel_name),
      NotificationManager.IMPORTANCE_LOW,
    )
    manager.createNotificationChannel(channel)
  }

  @Suppress("DEPRECATION")
  private fun buildNotification(text: String): Notification {
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      Notification.Builder(this)
    }
    return builder
      .setContentTitle(getString(R.string.notification_title))
      .setContentText(text)
      .setSmallIcon(R.drawable.ic_stat_intercom)
      .setOngoing(true)
      .build()
  }

  private fun notify(text: String) {
    val manager = getSystemService(NotificationManager::class.java) ?: return
    manager.notify(NOTIFICATION_ID, buildNotification(text))
  }

  companion object {
    private const val CHANNEL_ID = "intercom_web"
    private const val NOTIFICATION_ID = 42
    private const val PREFS = "intercom"
    private const val KEY_TLS_PASSWORD = "web_tls_password"
    private const val PORT = 8443
    private const val SELF_ID = "android"

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    fun start(context: Context) {
      ContextCompat.startForegroundService(context, Intent(context, IntercomWebService::class.java))
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, IntercomWebService::class.java))
    }
  }
}
