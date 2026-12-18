package kr.byd.crmlink

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Bulk text from the phone: pick customers by car, write once with {이름}, review, then send one by one. */
object BulkLog {
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("bulk", Context.MODE_PRIVATE)
    fun key(template: String) = "sent_" + template.trim().hashCode()
    fun sent(ctx: Context, template: String): Set<String> = prefs(ctx).getStringSet(key(template), emptySet()).orEmpty()
    fun mark(ctx: Context, template: String, phone: String) {
        val p = prefs(ctx); val k = key(template)
        p.edit().putStringSet(k, p.getStringSet(k, emptySet()).orEmpty() + phone).apply()
    }
}

private val navy = Color(0xFF16233A)

private fun carOf(c: Customer, deliveredOnly: Boolean): String =
    if (deliveredOnly) c.deliveredModel else c.deliveredModel.ifBlank { c.model }

private fun family(model: String): String = model.trim().split(' ').firstOrNull().orEmpty().uppercase()

fun personalize(template: String, c: Customer): String = template.replace("{이름}", c.name).trim()

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BulkSection(allowed: Boolean, onDone: (String) -> Unit) {
    val ctx = LocalContext.current
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val customers = remember { Customers.all(ctx) }
    var deliveredOnly by remember { mutableStateOf(true) }
    var model by remember { mutableStateOf("") }
    var template by remember { mutableStateOf("") }
    val unchecked = remember { mutableStateListOf<String>() }
    var confirm by remember { mutableStateOf(false) }
    var job by remember { mutableStateOf<Job?>(null) }
    var done by remember { mutableIntStateOf(0) }
    var failed by remember { mutableIntStateOf(0) }
    var total by remember { mutableIntStateOf(0) }
    var status by remember { mutableStateOf<String?>(null) }
    var showList by remember { mutableStateOf(false) }

    val models = customers.map { family(carOf(it, deliveredOnly)) }.filter { it.isNotBlank() }.groupingBy { it }.eachCount()
        .entries.sortedByDescending { it.value }
    val already = remember(template, done) { BulkLog.sent(ctx, template) }
    val targets = customers.filter { model.isNotBlank() && family(carOf(it, deliveredOnly)) == model }
    val chosen = targets.filter { it.phone !in unchecked && it.phone !in already }
    val sending = job?.isActive == true

    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("단체 문자", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = navy)
            Text("차종으로 고객을 고르고, 내용에 {이름}을 넣으면 고객마다 이름이 바뀌어 들어갑니다. 한 명씩 몇 초 간격으로 이 폰 번호로 보냅니다.", fontSize = 13.sp, color = Color.DarkGray)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(deliveredOnly, { deliveredOnly = true; model = "" }, label = { Text("출고 고객") })
                FilterChip(!deliveredOnly, { deliveredOnly = false; model = "" }, label = { Text("출고 + 관심 고객") })
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((m, n) in models) FilterChip(model == m, { model = m; unchecked.clear() }, label = { Text("$m ${n}명") })
            }
            if (models.isEmpty()) Text("고객 차종 정보가 없습니다. 먼저 동기화하세요.", fontSize = 13.sp, color = Color.DarkGray)
            OutlinedTextField(template, { template = it.take(1000) }, label = { Text("내용 ({이름} 사용 가능)") }, minLines = 4,
                modifier = Modifier.fillMaxWidth(), enabled = !sending)
            if (model.isNotBlank()) {
                val sample = chosen.firstOrNull() ?: targets.firstOrNull()
                Text("받는 사람 ${chosen.size}명" + (if (already.isNotEmpty()) " (이 내용으로 이미 보낸 ${targets.count { it.phone in already }}명 제외)" else ""),
                    fontWeight = FontWeight.SemiBold, color = navy)
                if (sample != null && template.isNotBlank()) {
                    val text = personalize(template, sample)
                    val b = TextSender.bytes(text)
                    Text("미리보기 (${sample.name}):", fontSize = 13.sp, color = Color.DarkGray)
                    Text(text, modifier = Modifier.fillMaxWidth().padding(8.dp))
                    Text(if (b <= 90) "단문(SMS) ${b}/90바이트" else "장문(LMS) ${b}바이트", fontSize = 13.sp, color = Color.DarkGray)
                    if (b > 90) Text("지금은 장문을 한 번에 여러 명에게 보낼 수 없습니다(통신사가 여러 조각으로 나눠 보냄). 90바이트 이하 단문으로 줄여 주세요. 장문 단체 발송은 준비 중입니다.", fontSize = 13.sp, color = Color(0xFFB42318))
                }
                TextButton(onClick = { showList = !showList }) { Text(if (showList) "명단 접기" else "명단 보기 · 빼기") }
                if (showList) {
                    for (c in targets) {
                        val sent = c.phone in already
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(checked = !sent && c.phone !in unchecked, enabled = !sent && !sending, onCheckedChange = {
                                if (it) unchecked.remove(c.phone) else unchecked.add(c.phone)
                            })
                            Text("${c.name} · ${carOf(c, deliveredOnly)}" + if (sent) " · 보냄" else "", fontSize = 14.sp)
                        }
                    }
                }
            }
            if (!allowed) Text("위 '권한 허용하기'에서 문자 보내기를 허용하세요.", color = Color(0xFFB42318), fontSize = 13.sp)
            if (sending || status != null) {
                if (total > 0) LinearProgressIndicator(progress = { (done + failed).toFloat() / total }, modifier = Modifier.fillMaxWidth())
                Text(status ?: "", color = navy, fontWeight = FontWeight.SemiBold)
            }
            if (sending) {
                OutlinedButton(onClick = { job?.cancel() }, modifier = Modifier.fillMaxWidth()) { Text("멈추기") }
            } else {
                Button(enabled = allowed && chosen.isNotEmpty() && template.isNotBlank() && chosen.none { TextSender.bytes(personalize(template, it)) > 90 }, onClick = { confirm = true }, modifier = Modifier.fillMaxWidth()) {
                    Text("${chosen.size}명에게 보내기")
                }
            }
        }
    }

    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("${chosen.size}명에게 보낼까요?") },
            text = { Text("$model ${if (deliveredOnly) "출고 고객" else "출고·관심 고객"}에게 아래 내용을 보냅니다. 보내는 동안 이 화면을 켜 두세요.\n\n${personalize(template, chosen.first())}") },
            confirmButton = {
                TextButton(onClick = {
                    confirm = false
                    val list = chosen.toList(); val body = template
                    total = list.size; done = 0; failed = 0
                    view.keepScreenOn = true
                    job = scope.launch {
                        try {
                            for ((i, c) in list.withIndex()) {
                                status = "보내는 중 ${i + 1}/${list.size} · ${c.name}"
                                val err = TextSender.send(ctx, c.phone, personalize(body, c))
                                if (err == null) { done++; BulkLog.mark(ctx, body, c.phone) } else failed++
                                if (i < list.size - 1) delay(4000)
                            }
                            status = "완료: ${done}명 보냄" + if (failed > 0) ", ${failed}명 실패" else ""
                        } finally {
                            view.keepScreenOn = false
                            if (status?.startsWith("완료") != true) status = "멈춤: ${done}명 보냄. 다시 누르면 남은 분께만 보냅니다."
                            onDone(status ?: "")
                            Sync.now(ctx)
                        }
                    }
                }) { Text("보내기 시작") }
            },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("취소") } },
        )
    }
}
