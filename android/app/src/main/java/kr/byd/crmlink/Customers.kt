package kr.byd.crmlink

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class Customer(
    val id: String,
    val name: String,
    val phone: String,
    val status: String,
    val model: String,
    val lastConsultation: String,
    val deliveredModel: String,
    val kind: String = "customer",
) {
    /** One line for the caller card: name · car · status · last consultation. */
    fun summary(): String = listOf(
        deliveredModel.ifBlank { model },
        if (deliveredModel.isNotBlank()) "출고고객" else status,
        if (lastConsultation.isNotBlank()) "최근 상담 " + lastConsultation.replace('-', '.') else "",
    ).filter { it.isNotBlank() }.joinToString(" · ")
}

fun normalizeNumber(raw: String?): String {
    val digits = raw.orEmpty().filter { it.isDigit() }
    return if (digits.startsWith("82") && digits.length >= 11) "0" + digits.substring(2) else digits
}

/** Minimal customer copy, AES-GCM encrypted with a key that never leaves the phone's keystore. */
object Customers {
    private const val ALIAS = "crmlink-cache"
    @Volatile private var byNumber: Map<String, Customer>? = null
    @Volatile private var excluded: Set<String> = emptySet()

    private fun file(ctx: Context) = File(ctx.filesDir, "customers.bin")

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    fun save(ctx: Context, json: JSONObject) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val data = cipher.doFinal(json.toString().toByteArray(Charsets.UTF_8))
        val tmp = File(ctx.filesDir, "customers.tmp")
        tmp.writeBytes(cipher.iv + data)
        tmp.renameTo(file(ctx))
        parse(json)
    }

    private fun load(ctx: Context) {
        val f = file(ctx)
        if (!f.exists()) { byNumber = emptyMap(); return }
        try {
            val bytes = f.readBytes()
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
            val plain = cipher.doFinal(bytes, 12, bytes.size - 12)
            parse(JSONObject(String(plain, Charsets.UTF_8)))
        } catch (e: Exception) {
            byNumber = emptyMap()
        }
    }

    private fun parse(json: JSONObject) {
        val arr = json.optJSONArray("contacts") ?: JSONArray()
        val map = HashMap<String, Customer>()
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val c = Customer(
                o.optString("id"), o.optString("name"), normalizeNumber(o.optString("phone")),
                o.optString("status"), o.optString("model"), o.optString("last_consultation"), o.optString("delivered_model"),
                o.optString("kind", "customer"),
            )
            if (c.phone.isNotBlank()) map[c.phone] = c
        }
        val ex = json.optJSONArray("excluded") ?: JSONArray()
        excluded = (0 until ex.length()).map { normalizeNumber(ex.getString(it)) }.toSet()
        byNumber = map
    }

    fun find(ctx: Context, number: String?): Customer? {
        if (byNumber == null) load(ctx)
        return byNumber?.get(normalizeNumber(number))
    }

    fun isExcluded(ctx: Context, number: String?): Boolean {
        if (byNumber == null) load(ctx)
        return normalizeNumber(number) in excluded
    }

    /** Own customers only (not family or contract parties): id and name, for contact-name hints. */
    fun owners(ctx: Context): List<Customer> {
        if (byNumber == null) load(ctx)
        return byNumber?.values?.filter { it.kind == "customer" && it.name.length >= 2 }.orEmpty()
    }

    /** Own customers (not family or contract parties) for bulk texts. */
    fun all(ctx: Context): List<Customer> {
        if (byNumber == null) load(ctx)
        return byNumber?.values?.filter { it.kind == "customer" && it.phone.length >= 10 && it.phone !in excluded }
            ?.sortedBy { it.name }.orEmpty()
    }

    fun count(ctx: Context): Int {
        if (byNumber == null) load(ctx)
        return byNumber?.size ?: 0
    }

    fun wipe(ctx: Context) {
        file(ctx).delete()
        byNumber = emptyMap()
        excluded = emptySet()
    }
}
