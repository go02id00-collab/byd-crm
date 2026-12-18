package kr.byd.crmlink

import java.io.ByteArrayOutputStream

/**
 * Builds an MMS m-send-req with one UTF-8 text part (what Korean carriers call LMS),
 * following OMA MMS Encapsulation 1.2 / WAP-230 WSP encoding.
 */
object Lms {
    private fun uintvar(out: ByteArrayOutputStream, value: Int) {
        var v = value
        val bytes = ArrayList<Int>()
        bytes.add(v and 0x7F); v = v ushr 7
        while (v > 0) { bytes.add((v and 0x7F) or 0x80); v = v ushr 7 }
        for (b in bytes.reversed()) out.write(b)
    }

    private fun text(out: ByteArrayOutputStream, s: String) {
        val b = s.toByteArray(Charsets.US_ASCII)
        if (b.isNotEmpty() && (b[0].toInt() and 0xFF) >= 0x80) out.write(0x7F)
        out.write(b); out.write(0)
    }

    private fun encodedUtf8(out: ByteArrayOutputStream, s: String) {
        // Value-length, charset utf-8 (106 → short-integer 0xEA), text-string
        val body = s.toByteArray(Charsets.UTF_8)
        val len = 1 + body.size + 1
        if (len < 31) out.write(len) else { out.write(31); uintvar(out, len) }
        out.write(0xEA); out.write(body); out.write(0)
    }

    fun sendReq(to: String, body: String, subject: String? = null): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(0x8C); out.write(0x80)                              // X-Mms-Message-Type: m-send-req
        out.write(0x98); text(out, "T" + System.currentTimeMillis().toString(16))  // Transaction-Id
        out.write(0x8D); out.write(0x92)                              // MMS-Version 1.2
        out.write(0x89); out.write(0x01); out.write(0x81)             // From: insert-address-token
        out.write(0x97); text(out, to.filter { it.isDigit() || it == '+' } + "/TYPE=PLMN")  // To
        if (!subject.isNullOrBlank()) { out.write(0x96); encodedUtf8(out, subject) }        // Subject
        out.write(0x84); out.write(0xA3)                              // Content-Type: multipart/mixed (0x23)
        // multipart body: one text/plain; charset=utf-8 part
        uintvar(out, 1)
        val headers = ByteArrayOutputStream()
        headers.write(0x03); headers.write(0x83); headers.write(0x81); headers.write(0xEA)  // len, text/plain, Charset utf-8
        headers.write(0x8E); text(headers, "text_0.txt")             // Content-Location
        val data = body.toByteArray(Charsets.UTF_8)
        uintvar(out, headers.size())
        uintvar(out, data.size)
        out.write(headers.toByteArray())
        out.write(data)
        return out.toByteArray()
    }
}
