package com.ziad.intercom

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.ziad.intercom.Diagnostics
import com.ziad.intercom.web.Qr
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The one screen: start and stop the LAN server and show the address the laptop opens, with a
 * QR code for it. Everything user-visible is Arabic, as the spec asks.
 */
class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContent {
      MaterialTheme {
        Surface(modifier = Modifier.fillMaxSize()) {
          HomeScreen()
        }
      }
    }
  }
}

@Composable
private fun HomeScreen() {
  val context = LocalContext.current
  val state by IntercomWebService.state.collectAsState()
  val diagnostics by Diagnostics.text.collectAsState()

  // The microphone is needed for a call and notifications for the foreground service notice.
  // Asking here, before anything starts, keeps both out of the call path.
  val permissionLauncher = rememberLauncherForActivityResult(
    ActivityResultContracts.RequestMultiplePermissions()
  ) { granted ->
    granted.forEach { (name, ok) -> Diagnostics.log("permission $name granted=$ok") }
  }
  LaunchedEffect(Unit) {
    val missing = buildList {
      if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) !=
        PackageManager.PERMISSION_GRANTED
      ) {
        add(Manifest.permission.RECORD_AUDIO)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED
      ) {
        add(Manifest.permission.POST_NOTIFICATIONS)
      }
    }
    if (missing.isNotEmpty()) permissionLauncher.launch(missing.toTypedArray())
  }
  val url = state.url
  val qr by produceState<ImageBitmap?>(initialValue = null, url) {
    value = url?.let { target ->
      withContext(Dispatchers.Default) { runCatching { Qr.encodeUrl(target) }.getOrNull() }
    }
  }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(24.dp),
    verticalArrangement = Arrangement.spacedBy(16.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(
      text = stringResource(R.string.home_title),
      style = MaterialTheme.typography.headlineMedium,
    )
    Text(
      text = stringResource(R.string.home_subtitle),
      style = MaterialTheme.typography.bodyMedium,
      textAlign = TextAlign.Center,
    )
    Text(
      text = when {
        state.error != null -> stringResource(R.string.home_state_error, state.error.orEmpty())
        state.running -> stringResource(R.string.home_state_running, url.orEmpty())
        else -> stringResource(R.string.home_state_stopped)
      },
      style = MaterialTheme.typography.titleSmall,
    )

    if (url != null) {
      Text(
        text = stringResource(R.string.home_url_label),
        style = MaterialTheme.typography.bodySmall,
        textAlign = TextAlign.Center,
      )
      Text(
        text = url,
        fontFamily = FontFamily.Monospace,
        style = MaterialTheme.typography.titleMedium,
      )
      qr?.let { bitmap ->
        Image(
          bitmap = bitmap,
          contentDescription = null,
          modifier = Modifier.size(220.dp),
        )
        Text(
          text = stringResource(R.string.home_qr_hint),
          style = MaterialTheme.typography.bodySmall,
        )
      }
    }

    Button(
      onClick = { IntercomWebService.start(context) },
      enabled = !state.running,
      modifier = Modifier.fillMaxWidth(),
    ) {
      Text(text = stringResource(R.string.home_start))
    }
    OutlinedButton(
      onClick = { IntercomWebService.stop(context) },
      enabled = state.running,
      modifier = Modifier.fillMaxWidth(),
    ) {
      Text(text = stringResource(R.string.home_stop))
    }

    Text(
      text = stringResource(R.string.home_engine_missing),
      style = MaterialTheme.typography.bodySmall,
      textAlign = TextAlign.Center,
    )

    if (diagnostics.isNotBlank()) {
      Text(
        text = stringResource(R.string.home_log_title),
        style = MaterialTheme.typography.titleSmall,
      )
      Text(
        text = diagnostics.takeLast(4000),
        fontFamily = FontFamily.Monospace,
        style = MaterialTheme.typography.bodySmall,
      )
      Text(
        text = stringResource(R.string.home_log_hint),
        style = MaterialTheme.typography.bodySmall,
        textAlign = TextAlign.Center,
      )
    }
  }
}
