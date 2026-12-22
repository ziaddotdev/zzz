package com.ziad.intercom.web

import android.content.Context
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.asn1.x509.BasicConstraints
import org.bouncycastle.asn1.x509.ExtendedKeyUsage
import org.bouncycastle.asn1.x509.Extension
import org.bouncycastle.asn1.x509.GeneralName
import org.bouncycastle.asn1.x509.GeneralNames
import org.bouncycastle.asn1.x509.KeyPurposeId
import org.bouncycastle.asn1.x509.KeyUsage
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.cert.X509Certificate
import java.security.spec.ECGenParameterSpec
import java.util.Date
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext

/**
 * Generates, stores, and rotates a self-signed EC P-256 leaf TLS certificate
 * per Spec §9. Uses BouncyCastle PKIX Jca* builders without registering the BC provider.
 */
class CertStore(
    private val context: Context,
    private val passwordProvider: () -> CharArray
) {
    private val certFile: File
        get() = File(File(context.filesDir, "web").apply { mkdirs() }, "tls.p12")

    fun loadOrGenerate(currentLanIp: String): SSLContext {
        val password = passwordProvider()
        val ks = KeyStore.getInstance("PKCS12")
        val existing = runCatching {
            if (!certFile.exists()) return@runCatching null
            FileInputStream(certFile).use { ks.load(it, password) }
            ks.getCertificate("intercom") as? X509Certificate
        }.getOrNull()

        val needsRotate = existing == null || isExpiringSoon(existing) || !sanContainsIp(existing, currentLanIp)
        if (needsRotate) {
            val (cert, key) = generate(currentLanIp)
            ks.load(null, password)
            ks.setKeyEntry("intercom", key, password, arrayOf(cert))
            FileOutputStream(certFile).use { ks.store(it, password) }
        }

        val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm())
        kmf.init(ks, password)
        return SSLContext.getInstance("TLS").apply {
            init(kmf.keyManagers, null, null)
        }
    }

    private fun isExpiringSoon(cert: X509Certificate): Boolean {
        val thirtyDaysMs = 30L * 24 * 60 * 60 * 1000L
        return cert.notAfter.time - System.currentTimeMillis() < thirtyDaysMs
    }

    private fun sanContainsIp(cert: X509Certificate, ip: String): Boolean {
        val sans = cert.subjectAlternativeNames ?: return false
        return sans.any { entry ->
            entry.size >= 2 && (entry[0] as? Int) == 7 && entry[1]?.toString() == ip
        }
    }

    fun generate(ip: String): Pair<X509Certificate, PrivateKey> {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"))
        val kp = kpg.generateKeyPair()

        val now = System.currentTimeMillis()
        val notBefore = Date(now - 24 * 60 * 60 * 1000L)
        val notAfter = Date(now + 397L * 24 * 60 * 60 * 1000L)
        val subject = X500Name("CN=Intercom Local")

        val builder = JcaX509v3CertificateBuilder(
            subject,
            BigInteger(64, SecureRandom()),
            notBefore,
            notAfter,
            subject,
            kp.publicKey
        )
        builder.addExtension(
            Extension.subjectAlternativeName,
            false,
            GeneralNames(
                arrayOf(
                    GeneralName(GeneralName.iPAddress, ip),
                    GeneralName(GeneralName.dNSName, "intercom.local"),
                    GeneralName(GeneralName.dNSName, "localhost")
                )
            )
        )
        builder.addExtension(Extension.basicConstraints, true, BasicConstraints(false))
        builder.addExtension(Extension.keyUsage, true, KeyUsage(KeyUsage.digitalSignature))
        builder.addExtension(
            Extension.extendedKeyUsage,
            false,
            ExtendedKeyUsage(KeyPurposeId.id_kp_serverAuth)
        )

        val signer = JcaContentSignerBuilder("SHA256withECDSA").build(kp.private)
        val cert = JcaX509CertificateConverter().getCertificate(builder.build(signer))
        return cert to kp.private
    }
}
