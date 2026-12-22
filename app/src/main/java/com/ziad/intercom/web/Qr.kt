package com.ziad.intercom.web

import android.graphics.Bitmap
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter

/**
 * Generates a QR bitmap for the HTTPS LAN URL using ZXing core (Spec §3.3, §10.2).
 */
object Qr {
    fun encodeUrl(url: String, sizePx: Int = 512): ImageBitmap {
        val matrix = QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, sizePx, sizePx)
        val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
        for (x in 0 until sizePx) {
            for (y in 0 until sizePx) {
                bitmap.setPixel(x, y, if (matrix.get(x, y)) 0xFF111827.toInt() else 0xFFFFFFFF.toInt())
            }
        }
        return bitmap.asImageBitmap()
    }
}
