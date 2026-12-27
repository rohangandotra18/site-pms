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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.EditCalendar
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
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
import `in`.sitepms.app.data.Measurement
import `in`.sitepms.app.data.Subcontract
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

private fun JsonElement?.dim(): String = (this as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() && it != "null" } ?: ""

/** "2 × 3.2 × 2.9", blanks left out, like the measurement book on the website. */
fun Measurement.dims(): String = listOf(nos.dim(), length.dim(), breadth.dim(), depth.dim()).filter { it.isNotEmpty() }.joinToString(" × ")

/** Subcontracts with their BOQ, the measurement book for one, and the form to add a measurement. */
@Composable
fun MeasurementsScreen(vm: AppViewModel, db: Db) {
    val draft = vm.mbDraft
    if (draft != null) return MeasurementForm(vm, db, draft)
    val sc = db.subcontracts.find { it.id == vm.mbSubcontract }
    if (sc != null) return SubcontractBook(vm, db, sc)
    BackHandler { vm.closeMb() }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = vm::closeMb) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) }
                Text(stringResource(R.string.measurement_book), style = MaterialTheme.typography.titleLarge)
            }
            Text(stringResource(R.string.mb_intro), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val list = db.subcontracts.filter { it.status != "closed" }
        if (list.isEmpty()) item { Text(stringResource(R.string.no_subcontracts), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(list, key = { it.id }) { s ->
            val ms = db.measurements.filter { it.subcontractId == s.id }
            val value = s.boq.sumOf { it.qty * it.rate }
            val done = s.boq.sumOf { b -> ms.filter { it.boqCode == b.code }.sumOf { it.qty } * b.rate }
            ListItem(
                overlineContent = { Text(s.no) },
                headlineContent = { Text(s.name) },
                supportingContent = {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(stringResource(R.string.sc_line, s.boq.size, ms.size))
                        if (value > 0) LinearProgressIndicator(progress = { (done / value).toFloat().coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
                    }
                },
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow).clickable { vm.openSubcontract(s.id) },
            )
        }
    }
}

@Composable
private fun SubcontractBook(vm: AppViewModel, db: Db, sc: Subcontract) {
    BackHandler { vm.openSubcontract(null) }
    val queue by vm.queue.collectAsState()
    val pending = queue.filter { it.ref == "mb:${sc.id}" }
    val queuedQty = vm.pendingMeasured(sc.id)
    val ms = db.measurements.filter { it.subcontractId == sc.id }.sortedByDescending { it.date }
    val canMeasure = db.can(vm.user?.id, "measure")
    val people = db.users.associate { it.id to it.name }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { vm.openSubcontract(null) }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) }
                Column {
                    Text(sc.name, style = MaterialTheme.typography.titleLarge)
                    Text(sc.no, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        if (canMeasure) item {
            Button(onClick = { vm.newMeasurement(sc.id) }, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Filled.Add, null); Text(stringResource(R.string.add_measurement), Modifier.padding(start = 6.dp))
            }
        }
        items(pending, key = { it.id }) { q ->
            ListItem(
                headlineContent = { Text(q.label) },
                supportingContent = { Text(q.rejected ?: stringResource(R.string.waiting_to_send)) },
                trailingContent = { if (q.rejected != null) TextButton(onClick = { vm.discardQueued(q.id) }) { Text(stringResource(R.string.discard)) } },
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(if (q.rejected != null) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer),
            )
        }
        item { Text(stringResource(R.string.boq), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp)) }
        items(sc.boq, key = { "b-${it.code}" }) { b ->
            val measured = ms.filter { it.boqCode == b.code }.sumOf { it.qty } + (queuedQty[b.code] ?: 0.0)
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(b.code, fontFamily = FontFamily.Monospace, color = MaterialTheme.colorScheme.primary)
                    Text(b.description, style = MaterialTheme.typography.bodyMedium)
                }
                if (b.qty > 0) LinearProgressIndicator(progress = { (measured / b.qty).toFloat().coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
                Text(
                    stringResource(R.string.boq_line, round3(measured).fmt(), b.qty.fmt(), b.unit, money(db, b.rate)) +
                        if (measured > b.qty + 1e-9) " · " + stringResource(R.string.over_boq) else "",
                    style = MaterialTheme.typography.bodySmall,
                    color = if (measured > b.qty + 1e-9) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        item { Text(stringResource(R.string.measurements), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp)) }
        if (ms.isEmpty()) item { Text(stringResource(R.string.no_measurements), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(ms, key = { it.id }) { m ->
            val unit = sc.boq.find { it.code == m.boqCode }?.unit ?: ""
            ListItem(
                overlineContent = { Text("${fmtDate(m.date)} · ${m.boqCode}" + if (m.raBillId != null) " · " + stringResource(R.string.billed) else "") },
                headlineContent = { Text(m.location) },
                supportingContent = {
                    Text((if (m.deduct) "− " else "") + "${m.dims()} = ${m.qty.fmt()} $unit" + (people[m.measuredBy]?.let { " · $it" } ?: "") + (if (m.note.isNotBlank()) " · ${m.note}" else ""))
                },
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MeasurementForm(vm: AppViewModel, db: Db, d: MeasurementDraft) {
    BackHandler { vm.closeMeasurement() }
    val sc = db.subcontracts.find { it.id == d.subcontractId } ?: return Text("That subcontract no longer exists.")
    val boq = sc.boq.find { it.code == d.boqCode }
    var pickDate by remember { mutableStateOf(false) }
    val q = d.qty()

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = vm::closeMeasurement) { Icon(Icons.Filled.Close, stringResource(R.string.cancel)) }
                Column {
                    Text(stringResource(R.string.measurement), style = MaterialTheme.typography.titleLarge)
                    Text("${sc.no} · ${sc.name}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        item { Picker(stringResource(R.string.boq_item), d.boqCode, sc.boq.map { Option(it.code, "${it.code} · ${it.description} (${it.unit})") }, onPick = { it?.let { c -> d.boqCode = c } }) }
        item {
            OutlinedButton(onClick = { pickDate = true }) {
                Icon(Icons.Filled.EditCalendar, null); Text(fmtDate(d.date), Modifier.padding(start = 8.dp))
            }
        }
        item {
            OutlinedTextField(
                d.location, { d.location = it.take(200) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.mb_location)) }, placeholder = { Text(stringResource(R.string.mb_location_hint)) },
            )
        }
        item {
            Text(stringResource(R.string.dimensions), style = MaterialTheme.typography.titleSmall)
            Text(stringResource(R.string.dimensions_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Dim(d.nos, { d.nos = it }, stringResource(R.string.nos), Modifier.weight(1f))
                Dim(d.length, { d.length = it }, "L (m)", Modifier.weight(1f))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
                Dim(d.breadth, { d.breadth = it }, "B (m)", Modifier.weight(1f))
                Dim(d.depth, { d.depth = it }, "D / H (m)", Modifier.weight(1f))
            }
        }
        item {
            // The whole row toggles it, not just the small box: easy to hit with a thumb on site.
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp))
                    .toggleable(value = d.deduct, role = Role.Checkbox, onValueChange = { d.deduct = it }),
            ) {
                Checkbox(d.deduct, null)
                Text(stringResource(R.string.deduction))
            }
        }
        item {
            Text(
                if (q == 0.0) "= —" else "= ${q.fmt()} ${boq?.unit ?: ""}" + (boq?.let { " · " + money(db, q * it.rate) } ?: ""),
                style = MaterialTheme.typography.headlineSmall,
                color = if (q < 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
            )
        }
        item {
            OutlinedTextField(d.note, { d.note = it.take(300) }, singleLine = true, modifier = Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.grn_note)) })
        }
        d.error?.let { e -> item { Text(e, color = MaterialTheme.colorScheme.error) } }
        item {
            Button(onClick = vm::saveMeasurement, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.add_to_mb)) }
            TextButton(onClick = vm::saveMeasurementAndNext, modifier = Modifier.fillMaxWidth().padding(bottom = 32.dp)) { Text(stringResource(R.string.add_and_next)) }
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
private fun Dim(value: String, onChange: (String) -> Unit, label: String, modifier: Modifier) {
    OutlinedTextField(
        value, { v -> onChange(v.filter { it.isDigit() || it == '.' }.take(10)) }, singleLine = true, modifier = modifier,
        label = { Text(label) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
    )
}

fun round3(v: Double) = Math.round(v * 1000) / 1000.0
