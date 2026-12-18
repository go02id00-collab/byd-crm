package kr.byd.crmlink

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.URL
import java.security.MessageDigest
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

class ApiException(val code: Int, message: String) : Exception(message)

/**
 * HTTPS to the Mac's phone-link port. The Mac uses a self-signed certificate,
 * so the app pins its SHA-256 fingerprint at pairing and refuses any other.
 */
class Api(private val host: String, private val port: Int, private val pin: String?, private val token: String? = null) {
    var seenFingerprint: String? = null
        private set

    private fun connection(path: String, timeoutMs: Int): HttpsURLConnection {
        val trust = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {}
            override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
                val fp = sha256(chain[0].encoded)
                seenFingerprint = fp
                if (pin != null && !fp.equals(pin, ignoreCase = true)) {
                    throw java.security.cert.CertificateException("인증서가 바뀌었습니다")
                }
            }
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        }
        val ctx = SSLContext.getInstance("TLS").apply { init(null, arrayOf(trust), null) }
        val c = URL("https", host, port, path).openConnection() as HttpsURLConnection
        c.sslSocketFactory = ctx.socketFactory
        c.hostnameVerifier = javax.net.ssl.HostnameVerifier { _, _ -> true } // identity comes from the pin
        c.connectTimeout = timeoutMs
        c.readTimeout = maxOf(timeoutMs, 15000)
        token?.let { c.setRequestProperty("Authorization", "Bearer $it") }
        return c
    }

    private fun read(c: HttpURLConnection): JSONObject {
        val code = c.responseCode
        val stream = if (code in 200..299) c.inputStream else c.errorStream
        val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
        val json = try { JSONObject(text) } catch (e: Exception) { JSONObject() }
        if (code !in 200..299) throw ApiException(code, json.optString("error", "요청 실패 ($code)"))
        return json
    }

    fun get(path: String, timeoutMs: Int = 4000): JSONObject {
        val c = connection(path, timeoutMs)
        try { return read(c) } finally { c.disconnect() }
    }

    fun post(path: String, body: JSONObject, timeoutMs: Int = 4000): JSONObject {
        val c = connection(path, timeoutMs)
        try {
            c.requestMethod = "POST"
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            c.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            return read(c)
        } finally { c.disconnect() }
    }

    /** Streams a file body (call recordings) without loading it into memory. */
    fun upload(path: String, headers: Map<String, String>, length: Long, input: java.io.InputStream): JSONObject {
        val c = connection(path, 10000)
        try {
            c.requestMethod = "POST"
            c.doOutput = true
            c.readTimeout = 120000
            c.setFixedLengthStreamingMode(length)
            c.setRequestProperty("Content-Type", "application/octet-stream")
            for ((k, v) in headers) c.setRequestProperty(k, v)
            c.outputStream.use { out -> input.use { it.copyTo(out, 64 * 1024) } }
            return read(c)
        } finally { c.disconnect() }
    }

    companion object {
        fun sha256(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

        fun onWifi(ctx: Context): Boolean {
            val cm = ctx.getSystemService(ConnectivityManager::class.java)
            val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
            return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
        }

        private fun wifiAddress(ctx: Context): Inet4Address? {
            val cm = ctx.getSystemService(ConnectivityManager::class.java)
            val lp = cm.getLinkProperties(cm.activeNetwork) ?: return null
            return lp.linkAddresses.map { it.address }.filterIsInstance<Inet4Address>().firstOrNull { !it.isLoopbackAddress }
        }

        /** Find the Mac again after its Wi-Fi address changed: ask every address on this /24. */
        suspend fun discover(ctx: Context, prefs: Prefs): String? = withContext(Dispatchers.IO) {
            val me = wifiAddress(ctx) ?: return@withContext null
            val b = me.address
            val prefix = "${b[0].toInt() and 255}.${b[1].toInt() and 255}.${b[2].toInt() and 255}."
            val gate = Semaphore(48)
            val found = (1..254).map { n ->
                async {
                    gate.withPermit {
                        val host = prefix + n
                        try {
                            val hello = Api(host, prefs.port, prefs.fingerprint).get("/m/hello", 600)
                            if (hello.optString("server_id") == prefs.serverId) host else null
                        } catch (e: Exception) { null }
                    }
                }
            }.awaitAll().firstOrNull { it != null }
            found
        }
    }
}
