plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.plugin.compose")
}

android {
  namespace = "com.ziad.intercom"
  compileSdk { version = release(37) { minorApiLevel = 1 } }

  defaultConfig {
    applicationId = "com.ziad.intercom"
    minSdk = 24
    targetSdk = 37
    versionCode = 1
    versionName = "0.1.0"
  }

  buildTypes {
    release {
      isMinifyEnabled = false
      isShrinkResources = false
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  buildFeatures {
    compose = true
    buildConfig = true
  }

  // BouncyCastle ships the same licence and notice files in each of its three jars, and an
  // OSGI manifest that collides between bcprov and bcpkix. None of them are needed in the APK.
  packaging {
    resources {
      excludes += setOf(
        "META-INF/LICENSE.md",
        "META-INF/LICENSE-notice.md",
        "META-INF/NOTICE.md",
        "META-INF/versions/9/OSGI-INF/MANIFEST.MF",
      )
    }
  }
}

dependencies {
  implementation(platform("androidx.compose:compose-bom:2026.12.00"))
  implementation("androidx.activity:activity-compose:1.13.1")
  implementation("androidx.compose.material3:material3")
  implementation("androidx.compose.ui:ui")
  implementation("androidx.compose.ui:ui-graphics")
  implementation("androidx.core:core-ktx:1.20.0")
  implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.11.0")

  // CertStore.kt builds the per-install leaf certificate with BouncyCastle PKIX.
  implementation("org.bouncycastle:bcpkix-jdk18on:1.87")

  // Qr.kt draws the pairing QR with ZXing core only.
  implementation("com.google.zxing:core:3.5.3")
}
