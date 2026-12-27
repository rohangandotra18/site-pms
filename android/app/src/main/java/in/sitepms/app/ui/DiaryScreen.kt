package `in`.sitepms.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.EditCalendar
import androidx.compose.material.icons.filled.ReportProblem
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material3.Button
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import `in`.sitepms.app.R
import `in`.sitepms.app.data.Db
import `in`.sitepms.app.data.OutboxItem
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

val CONDITIONS = listOf(
    "clear" to R.string.w_clear, "cloudy" to R.string.w_cloudy, "rain" to R.string.w_rain, "heavy_rain" to R.string.w_heavy_rain,
    "frost" to R.string.w_frost, "wind" to R.string.w_wind, "heat" to R.string.w_heat,
)

fun fmtDate(iso: String): String = runCatching { LocalDate.parse(iso).format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)) }.getOrDefault(iso)

@Composable
fun DiaryScreen(vm: AppViewModel, db: Db) {
    val draft = vm.diaryDraft
    if (draft != null) return DiaryForm(vm, db, draft)

    val queue by vm.queue.collectAsState()
    val pending = queue.filter { it.ref?.startsWith("dailyLogs:") == true }
    val logs = remember(db) { db.logs() }
    val today = LocalDate.now().toString()
    val canWrite = db.can(vm.user?.id, "sitelog")
    val todayDone = logs.any { it.date == today } || pending.any { it.ref == "dailyLogs:$today" && it.rejected == null }
    val people = db.users.associateBy { it.id }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (canWrite) item {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (!todayDone) Button(onClick = { vm.newDiary(today) }, modifier = Modifier.weight(1f)) {
                    Icon(Icons.Filled.Add, null); Text(stringResource(R.string.write_today), Modifier.padding(start = 6.dp))
                }
                OutlinedButton(onClick = { vm.newDiary(null) }, modifier = Modifier.weight(1f)) {
                    Icon(Icons.Filled.EditCalendar, null); Text(stringResource(R.string.write_past_day), Modifier.padding(start = 6.dp))
                }
            }
        }
        items(pending, key = { it.id }) { q -> PendingRow(vm, q) }
        if (logs.isEmpty() && pending.isEmpty()) item { Text(stringResource(R.string.no_diary_yet), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(logs, key = { it.id }) { l ->
            val onSite = l.attendance.size + l.headcount.sumOf { it.count }
            val cond = CONDITIONS.find { it.first == l.weather.condition }?.second ?: R.string.w_clear
            ListItem(
                overlineContent = { Text(LocalDate.parse(l.date).dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, java.util.Locale.getDefault())) },
                headlineContent = { Text(fmtDate(l.date)) },
                supportingContent = {
                    Column {
                        Text(
                            stringResource(R.string.diary_line, onSite, l.attendance.sumOf { it.hours }.fmt(), stringResource(cond)) +
                                (if (l.hoursLost > 0) " · " + stringResource(R.string.hours_lost_n, l.hoursLost.fmt()) else ""),
                        )
                        if (l.notes.isNotBlank()) Text(l.notes, maxLines = 2, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    }
                },
                trailingContent = { Text(people[l.authorId]?.name ?: "", style = MaterialTheme.typography.labelSmall) },
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow)
                    .clickable(enabled = canWrite) { vm.editDiary(l.id) },
            )
        }
    }
}

@Composable
private fun PendingRow(vm: AppViewModel, q: OutboxItem) {
    ListItem(
        leadingContent = {
            if (q.rejected == null) Icon(Icons.Filled.CloudUpload, null) else Icon(Icons.Filled.ReportProblem, null, tint = MaterialTheme.colorScheme.error)
        },
        headlineContent = { Text(q.label) },
        supportingContent = { Text(q.rejected ?: stringResource(R.string.waiting_to_send)) },
        trailingContent = { if (q.rejected != null) TextButton(onClick = { vm.discardQueued(q.id) }) { Text(stringResource(R.string.discard)) } },
        modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.secondaryContainer),
    )
}

fun Double.fmt(): String = if (this % 1.0 == 0.0) toLong().toString() else toString()

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DiaryForm(vm: AppViewModel, db: Db, d: DiaryDraft) {
    BackHandler { vm.closeDiary() }
    var pickDate by remember { mutableStateOf(false) }
    val tasks = db.tasks
    val taskOptions = buildList {
        add(Option(null, stringResource(R.string.general_site)))
        val groups = listOf(
            R.string.running to tasks.filter { it.status == "in_progress" },
            R.string.other_open to tasks.filter { it.status != "in_progress" && it.status != "done" },
            R.string.done to tasks.filter { it.status == "done" },
        )
        for ((label, list) in groups) if (list.isNotEmpty()) {
            add(Option(null, stringResource(label), header = true))
            list.forEach { add(Option(it.id, "${it.no} · ${it.name}")) }
        }
    }
    val forecast = db.weather?.daily?.find { it.date == d.date }
    val crews = db.workers.filter { it.status != "inactive" || d.attendance.containsKey(it.id) }.groupBy { it.crew ?: "—" }.toSortedMap()
    val contractors = db.labourContractors.filter { c -> c.status == "active" || d.heads.any { it.key?.startsWith("${c.id}|") == true } }
    val running = tasks.filter { it.status == "in_progress" }
    val num = KeyboardOptions(keyboardType = KeyboardType.Decimal)

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = vm::closeDiary) { Icon(Icons.Filled.Close, stringResource(R.string.cancel)) }
                Text(
                    if (d.logId == null) stringResource(R.string.new_diary) else stringResource(R.string.diary_for, fmtDate(d.date)),
                    style = MaterialTheme.typography.titleLarge,
                )
            }
        }
        item {
            OutlinedButton(onClick = { pickDate = true }) {
                Icon(Icons.Filled.EditCalendar, null); Text(fmtDate(d.date), Modifier.padding(start = 8.dp))
            }
        }
        // Weather
        item { Section(stringResource(R.string.weather_on_site)) }
        if (forecast != null && d.logId == null) item {
            TextButton(onClick = { d.fillFromForecast(forecast) }) { Icon(Icons.Filled.WbSunny, null); Text(stringResource(R.string.fill_forecast), Modifier.padding(start = 6.dp)) }
        }
        item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                CONDITIONS.take(4).forEach { (k, label) -> FilterChip(selected = d.condition == k, onClick = { d.condition = k }, label = { Text(stringResource(label)) }) }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                CONDITIONS.drop(4).forEach { (k, label) -> FilterChip(selected = d.condition == k, onClick = { d.condition = k }, label = { Text(stringResource(label)) }) }
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NumField(d.tempMax, { d.tempMax = it }, stringResource(R.string.high_c), Modifier.weight(1f), signed = true)
                NumField(d.tempMin, { d.tempMin = it }, stringResource(R.string.low_c), Modifier.weight(1f), signed = true)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                NumField(d.rainMm, { d.rainMm = it }, stringResource(R.string.rain_mm), Modifier.weight(1f))
                NumField(d.windKmh, { d.windKmh = it }, stringResource(R.string.wind_kmh), Modifier.weight(1f))
                NumField(d.hoursLost, { d.hoursLost = it }, stringResource(R.string.hours_lost), Modifier.weight(1f))
            }
        }
        // Attendance
        if (crews.isNotEmpty()) item { Section(stringResource(R.string.attendance), stringResource(R.string.attendance_hint)) }
        crews.forEach { (crew, people) ->
            item(key = "crew-$crew") { Text(crew, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary) }
            items(people, key = { "w-${it.id}" }) { w ->
                val row = d.attendance[w.id] ?: AttRow()
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("${w.name} · ${w.trade}" + if (w.status == "on_leave") " · " + stringResource(R.string.on_leave) else "", style = MaterialTheme.typography.bodyMedium)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        NumField(row.hours, { d.attendance[w.id] = row.copy(hours = it) }, stringResource(R.string.hours), Modifier.width(96.dp))
                        Picker(stringResource(R.string.task), row.taskId, taskOptions, onPick = { d.attendance[w.id] = row.copy(taskId = it) })
                    }
                }
            }
        }
        // Contractor headcount
        if (contractors.isNotEmpty()) {
            item { Section(stringResource(R.string.contractor_labour), d.headsCopiedFrom?.let { stringResource(R.string.copied_from, fmtDate(it)) }) }
            val catOptions = contractors.flatMap { c ->
                listOf(Option(null, c.name, header = true)) + c.rates.map { r -> Option("${c.id}|${r.category}", "${r.category} — ${money(db, r.rate)}/" + "day") }
            }
            items(d.heads.size, key = { "h-${d.heads[it].uid}" }) { i ->
                val h = d.heads[i]
                LineCard(onRemove = { d.heads.removeAt(i) }) {
                    Picker(stringResource(R.string.contractor_category), h.key, catOptions, onPick = { d.heads[i] = h.copy(key = it) })
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        NumField(h.count, { d.heads[i] = h.copy(count = it.filter(Char::isDigit)) }, stringResource(R.string.heads), Modifier.width(96.dp), whole = true)
                        Picker(stringResource(R.string.task), h.taskId, taskOptions, onPick = { d.heads[i] = h.copy(taskId = it) })
                    }
                }
            }
            item { TextButton(onClick = { d.heads.add(HeadRow()) }) { Icon(Icons.Filled.Add, null); Text(stringResource(R.string.add_category)) } }
        }
        // Materials
        item { Section(stringResource(R.string.materials_used), stringResource(R.string.materials_hint)) }
        val itemOptions = db.items.map { Option(it.id, "${it.name} (${it.onHand.fmt()} ${it.unit} " + "in stock)") }
        items(d.mats.size, key = { "m-${d.mats[it].uid}" }) { i ->
            val m = d.mats[i]
            val unit = db.items.find { it.id == m.itemId }?.unit ?: ""
            LineCard(onRemove = { d.mats.removeAt(i) }) {
                Picker(stringResource(R.string.material), m.itemId, itemOptions, onPick = { d.mats[i] = m.copy(itemId = it) })
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    NumField(m.qty, { d.mats[i] = m.copy(qty = it) }, stringResource(R.string.qty) + if (unit.isNotEmpty()) " ($unit)" else "", Modifier.width(120.dp))
                    Picker(stringResource(R.string.used_on), m.taskId, taskOptions, onPick = { d.mats[i] = m.copy(taskId = it) })
                }
            }
        }
        item { TextButton(onClick = { d.mats.add(MatRow()) }) { Icon(Icons.Filled.Add, null); Text(stringResource(R.string.add_material)) } }
        // Progress
        if (running.isNotEmpty()) {
            item { Section(stringResource(R.string.progress_running), stringResource(R.string.progress_hint)) }
            items(running, key = { "p-${it.id}" }) { t ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Column(Modifier.weight(1f)) {
                        Text("${t.no} · ${t.name}", style = MaterialTheme.typography.bodyMedium)
                        Text(stringResource(R.string.now_pct, t.progress.toInt()), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    NumField(d.progress[t.id] ?: "", { d.progress[t.id] = it.filter(Char::isDigit).take(3) }, "%", Modifier.width(88.dp), whole = true)
                }
            }
        }
        item {
            OutlinedTextField(
                value = d.notes, onValueChange = { d.notes = it.take(4000) }, minLines = 3, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.diary_notes)) },
            )
        }
        d.error?.let { e -> item { Text(e, color = MaterialTheme.colorScheme.error) } }
        item {
            Button(onClick = { vm.saveDiary() }, modifier = Modifier.fillMaxWidth().padding(bottom = 32.dp)) {
                Text(stringResource(if (d.logId == null) R.string.save_diary else R.string.save_entry))
            }
        }
    }

    if (pickDate) {
        val today = LocalDate.now()
        val state = rememberDatePickerState(
            initialSelectedDateMillis = LocalDate.parse(d.date).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) = Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate() <= today
            },
        )
        DatePickerDialog(
            onDismissRequest = { pickDate = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { d.date = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString() }
                    pickDate = false
                }) { Text("OK") }
            },
            dismissButton = { TextButton(onClick = { pickDate = false }) { Text(stringResource(R.string.cancel)) } },
        ) { DatePicker(state) }
    }
}

@Composable
private fun Section(title: String, hint: String? = null) {
    Column(Modifier.padding(top = 8.dp)) {
        HorizontalDivider()
        Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 12.dp))
        hint?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

@Composable
private fun LineCard(onRemove: () -> Unit, content: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow).padding(10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) { content() }
        IconButton(onClick = onRemove) { Icon(Icons.Filled.Close, stringResource(R.string.remove)) }
    }
}

@Composable
private fun NumField(value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, signed: Boolean = false, whole: Boolean = false) {
    OutlinedTextField(
        value = value, singleLine = true, modifier = modifier,
        onValueChange = { v -> onChange(v.filter { it.isDigit() || (!whole && it == '.') || (signed && it == '-') }.take(8)) },
        label = { Text(label, maxLines = 1) },
        keyboardOptions = KeyboardOptions(keyboardType = if (whole) KeyboardType.Number else KeyboardType.Decimal),
        textStyle = MaterialTheme.typography.bodyLarge.copy(fontFamily = FontFamily.Default),
    )
}

fun money(db: Db, v: Double): String {
    val inr = db.project.currency == "INR"
    val f = java.text.NumberFormat.getNumberInstance(if (inr) java.util.Locale("en", "IN") else java.util.Locale.US).apply { maximumFractionDigits = 0 }
    return (if (v < 0) "−" else "") + (if (inr) "₹" else if (db.project.currency == "USD") "$" else "") + f.format(kotlin.math.abs(v))
}
