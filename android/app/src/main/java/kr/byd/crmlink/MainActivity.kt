package kr.byd.crmlink

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val Navy = Color(0xFF142A45)
private val Blue = Color(0xFF2563EB)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Blue, secondary = Navy)) {
                Surface(Modifier.fillMaxSize()) { Screen() }
            }
        }
    }
}

private val basicPermissions = buildList {
    add(Manifest.permission.READ_CALL_LOG)
    add(Manifest.permission.READ_SMS)
    add(Manifest.permission.SEND_SMS)
    add(Manifest.permission.READ_PHONE_STATE)
    add(Manifest.permission.READ_CONTACTS)
    add(if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE)
    if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
}.toTypedArray()

@Composable
private fun Screen() {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val prefs = remember { Prefs(ctx) }
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }   // bump to re-read state
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) tick++ }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }

    val askPermissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { tick++ }

    val granted = remember(tick) { basicPermissions.associateWith { ctx.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED } }

    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text("CRM 링크", fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Navy)
        Text("고객과의 통화·문자를 BYD CRM에 남기고, 고객 전화가 오면 이름을 보여줍니다.", color = Color.DarkGray)

        Section("1. 권한") {
            Item("통화기록", granted[Manifest.permission.READ_CALL_LOG] == true)
            Item("문자 읽기", granted[Manifest.permission.READ_SMS] == true)
            Item("문자 보내기", granted[Manifest.permission.SEND_SMS] == true)
            Item("전화 상태", granted[Manifest.permission.READ_PHONE_STATE] == true)
            Item("연락처 (고객 가족·지인 찾기)", granted[Manifest.permission.READ_CONTACTS] == true)
            Item("오디오 (통화 녹음 찾기)", granted[if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE] == true)
            if (Build.VERSION.SDK_INT >= 33) Item("알림", granted[Manifest.permission.POST_NOTIFICATIONS] == true)
            if (granted.values.any { !it }) {
                Button(onClick = { askPermissions.launch(basicPermissions) }, Modifier.fillMaxWidth()) { Text("권한 허용하기") }
                Text(
                    "'제한된 설정' 창이 뜨거나 허용 버튼이 회색이면: 아래 '앱 정보 열기' → 오른쪽 위 ⋮ → '제한된 설정 허용'을 누른 뒤 다시 '권한 허용하기'를 누르세요.",
                    fontSize = 13.sp, color = Color.DarkGray,
                )
                OutlinedButton(onClick = {
                    ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName)))
                }, Modifier.fillMaxWidth()) { Text("앱 정보 열기") }
            }
            Text("고객 전화가 오면 위쪽에 고객 이름 알림이 뜹니다. T전화 등 쓰시던 전화 앱은 그대로 쓰시면 됩니다.", fontSize = 13.sp, color = Color.DarkGray)
            OutlinedButton(onClick = {
                ctx.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }, Modifier.fillMaxWidth()) { Text("배터리 최적화에서 제외하기") }
            Text("목록에서 'CRM 링크'를 찾아 '최적화 안 함'으로 바꾸면 기록이 빠지지 않습니다.", fontSize = 13.sp, color = Color.DarkGray)
        }

        if (!prefs.paired) {
            PairSection(prefs, onPaired = { tick++; message = "연결됐어요. 첫 동기화를 시작합니다." })
        } else {
            Section("2. 연결 상태") {
                Line("맥 주소", "${prefs.host}:${prefs.port}")
                Line("고객 수", "${Customers.count(ctx)}명")
                Line("마지막 동기화", if (prefs.lastSync == 0L) "아직 없음" else SimpleDateFormat("M월 d일 HH:mm", Locale.KOREA).format(Date(prefs.lastSync)))
                val notes = prefs.pendingNotes().size
                if (notes > 0) Line("보낼 메모", "${notes}건 (맥 와이파이에서 전송)")
                prefs.lastError?.let { Text(it, color = Color(0xFFB42318), fontSize = 14.sp) }
                Text("맥과 같은 와이파이에 있으면 15분마다, 그리고 통화·문자가 생기면 바로 동기화합니다.", fontSize = 13.sp, color = Color.DarkGray)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(enabled = !busy, onClick = {
                        busy = true
                        scope.launch {
                            val r = Sync.run(ctx)
                            busy = false; tick++
                            message = if (r == "완료") "동기화 완료" else if (r == "와이파이 아님") "와이파이에 연결되면 동기화합니다." else prefs.lastError ?: r
                        }
                    }) { Text(if (busy) "동기화 중…" else "지금 동기화") }
                    TextButton(onClick = {
                        prefs.clearConnection(); Customers.wipe(ctx); tick++
                    }) { Text("연결 해제") }
                }
            }
        }
        if (prefs.paired) OutboxSection(granted[Manifest.permission.SEND_SMS] == true, tick) { message = it; tick++ }
        if (prefs.paired) BulkSection(granted[Manifest.permission.SEND_SMS] == true) { message = it }
        SendSection(granted[Manifest.permission.SEND_SMS] == true) { message = it; tick++ }
        message?.let { Text(it, color = Navy, fontWeight = FontWeight.SemiBold) }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun PairSection(prefs: Prefs, onPaired: () -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    var address by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var days by remember { mutableIntStateOf(90) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf<Pair<String, Int>?>(null) }
    var fingerprint by remember { mutableStateOf("") }

    fun parse(): Pair<String, Int>? {
        val t = address.trim().removePrefix("https://")
        val host = t.substringBefore(':').trim()
        val port = t.substringAfter(':', "8766").toIntOrNull() ?: 8766
        return if (host.isBlank()) null else host to port
    }

    Section("2. 맥 CRM과 연결") {
        Text("맥 CRM → 설정 → 휴대폰 연결 → '연결 코드 받기'를 누르면 나오는 맥 주소와 연결 코드를 입력하세요. 폰과 맥이 같은 와이파이에 있어야 합니다.", fontSize = 14.sp)
        OutlinedTextField(address, { address = it }, label = { Text("맥 주소 (예: 192.168.0.10:8766)") }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri), modifier = Modifier.fillMaxWidth())
        OutlinedTextField(code, { code = it.filter(Char::isDigit).take(6) }, label = { Text("연결 코드 6자리") }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword), modifier = Modifier.fillMaxWidth())
        Text("처음 가져올 지난 기록", fontSize = 14.sp)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(30 to "30일", 90 to "90일", 365 to "1년").forEach { (d, label) ->
                FilterChip(selected = days == d, onClick = { days = d }, label = { Text(label) })
            }
        }
        error?.let { Text(it, color = Color(0xFFB42318), fontSize = 14.sp) }
        Button(enabled = !busy && code.length == 6, modifier = Modifier.fillMaxWidth(), onClick = {
            val target = parse() ?: run { error = "맥 주소를 입력하세요."; return@Button }
            busy = true; error = null
            scope.launch {
                try {
                    val fp = withContext(Dispatchers.IO) {
                        val api = Api(target.first, target.second, null)
                        api.get("/m/hello", 4000)
                        api.seenFingerprint ?: throw IllegalStateException()
                    }
                    fingerprint = fp
                    confirm = target
                } catch (e: Exception) {
                    error = "맥에 연결하지 못했습니다. 주소와 와이파이를 확인하세요."
                } finally { busy = false }
            }
        }) { Text(if (busy) "확인 중…" else "연결") }
    }

    confirm?.let { target ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text("보안 확인값이 같나요?") },
            text = {
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.widthIn(max = 360.dp)) {
                    Text(fingerprint.take(8).uppercase(), fontSize = 30.sp, fontWeight = FontWeight.Bold, color = Navy)
                    Text("맥 CRM 화면의 '보안 확인값'과 같을 때만 '같아요'를 누르세요.", fontSize = 14.sp)
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    confirm = null; busy = true
                    scope.launch {
                        try {
                            val r = withContext(Dispatchers.IO) {
                                Api(target.first, target.second, fingerprint)
                                    .post("/m/pair", JSONObject().put("code", code).put("device_name", Build.MODEL))
                            }
                            prefs.host = target.first; prefs.port = target.second
                            prefs.fingerprint = fingerprint
                            prefs.serverId = r.getString("server_id"); prefs.token = r.getString("token")
                            prefs.historySince = System.currentTimeMillis() - days * 86_400_000L
                            prefs.callCursor = 0; prefs.smsCursor = 0
                            Sync.schedule(ctx); Sync.now(ctx)
                            onPaired()
                        } catch (e: ApiException) {
                            error = e.message
                        } catch (e: Exception) {
                            error = "연결하지 못했습니다. 다시 시도하세요."
                        } finally { busy = false }
                    }
                }) { Text("같아요") }
            },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("달라요") } },
        )
    }
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = Navy)
            content()
        }
    }
}

@Composable
private fun Item(label: String, ok: Boolean) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label)
        Text(if (ok) "허용됨" else "필요", color = if (ok) Color(0xFF1F7A4D) else Color(0xFFB42318), fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun Line(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, color = Color.DarkGray)
        Text(value, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun SendSection(allowed: Boolean, onDone: (String) -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    var number by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    val digits = normalizeNumber(number)
    val who = remember(digits) { if (digits.length >= 9) Customers.find(ctx, digits) else null }
    val bytes = TextSender.bytes(text)
    Section("문자 보내기") {
        Text("이 폰 번호로 문자가 나갑니다. 보낸 문자는 다음 동기화 때 CRM 고객 기록에 남습니다.", fontSize = 13.sp, color = Color.DarkGray)
        OutlinedTextField(number, { number = it.filter { c -> c.isDigit() || c == '-' }.take(16) }, label = { Text("받는 번호") }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
        if (who != null) Text("${who.name} 고객", color = Navy, fontWeight = FontWeight.SemiBold)
        OutlinedTextField(text, { text = it.take(1000) }, label = { Text("내용") }, minLines = 3, modifier = Modifier.fillMaxWidth())
        Text(if (bytes <= 90) "단문(SMS) ${bytes}/90바이트" else "장문(LMS) ${bytes}바이트", fontSize = 13.sp, color = Color.DarkGray)
        if (!allowed) Text("위 '권한 허용하기'에서 문자 보내기를 허용하세요.", color = Color(0xFFB42318), fontSize = 13.sp)
        Button(enabled = allowed && !sending && digits.length >= 9 && text.isNotBlank(), onClick = { confirm = true }, modifier = Modifier.fillMaxWidth()) {
            Text(if (sending) "보내는 중…" else "보내기")
        }
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("이 문자를 보낼까요?") },
            text = { Text("받는 사람: ${who?.name?.let { "$it 고객 · " } ?: ""}$number\n\n$text") },
            confirmButton = {
                TextButton(onClick = {
                    confirm = false; sending = true
                    scope.launch {
                        if (TextSender.needsMessagesApp(text.trim())) {
                            TextSender.openInMessages(ctx, digits, text.trim()); sending = false; text = ""; onDone("메시지 앱에서 전송을 누르세요."); return@launch
                        }
                        val err = TextSender.send(ctx, digits, text.trim())
                        sending = false
                        if (err == null) { text = ""; onDone("문자를 보냈습니다."); Sync.now(ctx) } else onDone(err)
                    }
                }) { Text("보내기") }
            },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("취소") } },
        )
    }
}

@Composable
private fun OutboxSection(allowed: Boolean, tick: Int, onDone: (String) -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    var version by remember { mutableIntStateOf(0) }
    val items = remember(tick, version) { Outbox.items(ctx) }
    var sending by remember { mutableStateOf<String?>(null) }
    var confirmAll by remember { mutableStateOf(false) }
    if (items.isEmpty()) return
    suspend fun sendOne(o: JSONObject): Boolean {
        val id = o.optString("id")
        sending = id
        if (TextSender.needsMessagesApp(o.optString("body"))) {
            TextSender.openInMessages(ctx, o.optString("phone"), o.optString("body"))
            Outbox.finish(ctx, id, true, null)
            sending = null; version++
            return true
        }
        val err = TextSender.send(ctx, o.optString("phone"), o.optString("body"))
        Outbox.finish(ctx, id, err == null, err)
        sending = null; version++
        if (err != null) onDone("${o.optString("name")} 고객: $err")
        return err == null
    }
    Section("보낼 문자 ${items.size}건") {
        Text("맥 CRM에서 준비한 문자입니다. 내용을 확인하고 보내기를 누르세요. 긴 문자(장문)는 메시지 앱에 내용이 채워져 열리니, 거기서 전송을 누르세요.", fontSize = 13.sp, color = Color.DarkGray)
        if (!allowed) Text("위 '권한 허용하기'에서 문자 보내기를 허용하세요.", color = Color(0xFFB42318), fontSize = 13.sp)
        for (o in items) {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("${o.optString("name")} 고객 · ${o.optString("phone").let { if (it.length >= 4) "…" + it.takeLast(4) else it }}", fontWeight = FontWeight.SemiBold, color = Navy)
                    Text(o.optString("body"))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(enabled = allowed && sending == null, onClick = {
                            scope.launch { if (sendOne(o)) onDone("${o.optString("name")} 고객에게 보냈습니다."); Sync.now(ctx) }
                        }) { Text(if (sending == o.optString("id")) "보내는 중…" else if (TextSender.needsMessagesApp(o.optString("body"))) "메시지 앱에서 보내기" else "보내기") }
                        TextButton(enabled = sending == null, onClick = {
                            Outbox.finish(ctx, o.optString("id"), false, "cancelled"); version++; Sync.now(ctx)
                        }) { Text("보내지 않기") }
                    }
                }
            }
        }
        if (items.size > 1 && items.none { TextSender.needsMessagesApp(it.optString("body")) }) OutlinedButton(enabled = allowed && sending == null, onClick = { confirmAll = true }, modifier = Modifier.fillMaxWidth()) {
            Text("${items.size}건 모두 보내기")
        }
    }
    if (confirmAll) {
        AlertDialog(
            onDismissRequest = { confirmAll = false },
            title = { Text("${items.size}건을 모두 보낼까요?") },
            text = { Text(items.joinToString("\n") { "· " + it.optString("name") + " 고객" }) },
            confirmButton = {
                TextButton(onClick = {
                    confirmAll = false
                    val list = items.toList()
                    scope.launch {
                        var ok = 0
                        for ((i, o) in list.withIndex()) { if (sendOne(o)) ok++; if (i < list.size - 1) kotlinx.coroutines.delay(3000) }
                        onDone("${ok}건 보냈습니다."); Sync.now(ctx)
                    }
                }) { Text("모두 보내기") }
            },
            dismissButton = { TextButton(onClick = { confirmAll = false }) { Text("취소") } },
        )
    }
}
