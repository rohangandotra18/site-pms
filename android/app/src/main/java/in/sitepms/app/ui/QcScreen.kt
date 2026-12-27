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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.EditCalendar
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material3.Button
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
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
import androidx.compose.ui.unit.dp
import `in`.sitepms.app.R
import `in`.sitepms.app.data.Db
import `in`.sitepms.app.data.Task
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

private val STATE_LABEL = mapOf(
    "awaiting_inspection" to R.string.qc_awaiting, "awaiting_repair" to R.string.qc_failed_repair,
    "awaiting_recheck" to R.string.qc_awaiting_recheck, "passed" to R.string.qc_passed,
)
private val STEP_LABEL = mapOf("complete" to R.string.qc_step_complete, "inspection" to R.string.qc_step_inspection, "repair" to R.string.qc_step_repair, "recheck" to R.string.qc_step_recheck)

/** Quality checks: finished tasks waiting for inspection, repair or re-check, and recording each step. */
@Composable
fun QcScreen(vm: AppViewModel, db: Db) {
    val task = db.tasks.find { it.id == vm.qcTask }
    if (task != null) return QcTask(vm, db, task)
    BackHandler { vm.closeQc() }
    vm.queue.collectAsState().value // recompose when queued entries change
    val states = db.tasks.filter { it.qcRequired && it.status == "done" }.map { it to vm.qcOf(it) }
    val groups = listOf(
        "awaiting_repair" to R.string.qc_failed_repair, "awaiting_recheck" to R.string.qc_awaiting_recheck,
        "awaiting_inspection" to R.string.qc_awaiting, "passed" to R.string.qc_recently_passed,
    )

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = vm::closeQc) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) }
                Text(stringResource(R.string.quality_checks), style = MaterialTheme.typography.titleLarge)
            }
            Text(stringResource(R.string.qc_intro), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (states.none { it.second.state != "passed" }) item { Text(stringResource(R.string.qc_nothing_due), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        for ((state, label) in groups) {
            val list = states.filter { it.second.state == state }.let { l -> if (state == "passed") l.sortedByDescending { it.second.lastDate }.take(10) else l.sortedBy { it.second.lastDate } }
            if (list.isEmpty()) continue
            item(key = "h-$state") { Text(stringResource(label) + " (${list.size})", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp)) }
            items(list, key = { "$state-${it.first.id}" }) { (t, q) ->
                ListItem(
                    overlineContent = { Text(t.no) },
                    headlineContent = { Text(t.name) },
                    supportingContent = {
                        Text(
                            stringResource(R.string.qc_since, stringResource(STEP_LABEL[q.steps.last().kind] ?: R.string.qc_step_complete), fmtDate(q.lastDate)) +
                                if (q.failures > 0) " · " + stringResource(R.string.qc_failed_n, q.failures) else "",
                        )
                    },
                    leadingContent = { StateIcon(state) },
                    modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow).clickable { vm.openQcTask(t.id) },
                )
            }
        }
    }
}

@Composable
private fun StateIcon(state: String) = when (state) {
    "passed" -> Icon(Icons.Filled.CheckCircle, null, tint = MaterialTheme.colorScheme.primary)
    "awaiting_repair" -> Icon(Icons.Filled.Build, null, tint = MaterialTheme.colorScheme.error)
    else -> Icon(Icons.Filled.Flag, null)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun QcTask(vm: AppViewModel, db: Db, t: Task) {
    BackHandler { vm.openQcTask(null) }
    val queue by vm.queue.collectAsState()
    val pending = queue.filter { it.ref == "qc:${t.id}" }
    val q = vm.qcOf(t)
    val d = vm.qcDraft
    val people = db.users.associate { it.id to it.name }
    val canInspect = db.can(vm.user?.id, "qc")
    val canRepair = listOf("qc", "sitelog", "schedule").any { db.can(vm.user?.id, it) }
    val allowed = when (q.next) { "inspection", "recheck" -> canInspect; "repair" -> canRepair; else -> false }
    var pickDate by remember { mutableStateOf(false) }

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { vm.openQcTask(null) }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) }
                Column {
                    Text("${t.no} · ${t.name}", style = MaterialTheme.typography.titleLarge)
                    Text(stringResource(STATE_LABEL[q.state] ?: R.string.qc_awaiting), color = if (q.state == "awaiting_repair") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                }
            }
        }
        items(pending, key = { it.id }) { p ->
            ListItem(
                headlineContent = { Text(p.label) },
                supportingContent = { Text(p.rejected ?: stringResource(R.string.waiting_to_send)) },
                trailingContent = { if (p.rejected != null) TextButton(onClick = { vm.discardQueued(p.id) }) { Text(stringResource(R.string.discard)) } },
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(if (p.rejected != null) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer),
            )
        }
        item { Text(stringResource(R.string.qc_history), style = MaterialTheme.typography.titleMedium) }
        items(q.steps.size) { i ->
            val s = q.steps[i]
            val r = s.record
            ListItem(
                leadingContent = {
                    when {
                        r?.result == "pass" -> Icon(Icons.Filled.CheckCircle, null, tint = MaterialTheme.colorScheme.primary)
                        r?.result == "fail" -> Icon(Icons.Filled.Cancel, null, tint = MaterialTheme.colorScheme.error)
                        r?.kind == "repair" -> Icon(Icons.Filled.Build, null)
                        else -> Icon(Icons.Filled.Flag, null)
                    }
                },
                overlineContent = { Text(fmtDate(s.date) + (r?.no?.takeIf { it.isNotEmpty() }?.let { " · $it" } ?: "") + (r?.by?.let { people[it] }?.let { " · $it" } ?: "")) },
                headlineContent = {
                    Text(stringResource(STEP_LABEL[s.kind] ?: R.string.qc_step_complete) + when (r?.result) { "pass" -> " — " + stringResource(R.string.qc_pass); "fail" -> " — " + stringResource(R.string.qc_fail); else -> "" })
                },
                supportingContent = { r?.notes?.takeIf { it.isNotBlank() }?.let { Text(it) } },
            )
        }
        if (q.next != null && d != null && d.taskId == t.id) {
            item {
                Text(
                    stringResource(if (q.next == "repair") R.string.qc_log_repair else if (q.next == "recheck") R.string.qc_record_recheck else R.string.qc_record_inspection),
                    style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp),
                )
                if (!allowed) Text(stringResource(R.string.qc_not_allowed), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (allowed) {
                if (q.next != "repair") item {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        FilterChip(selected = d.result == "pass", onClick = { d.result = "pass" }, label = { Text(stringResource(R.string.qc_pass)) }, leadingIcon = { Icon(Icons.Filled.CheckCircle, null) })
                        FilterChip(selected = d.result == "fail", onClick = { d.result = "fail" }, label = { Text(stringResource(R.string.qc_fail)) }, leadingIcon = { Icon(Icons.Filled.Cancel, null) })
                    }
                }
                item {
                    OutlinedButton(onClick = { pickDate = true }) { Icon(Icons.Filled.EditCalendar, null); Text(fmtDate(d.date), Modifier.padding(start = 8.dp)) }
                }
                item {
                    OutlinedTextField(
                        d.notes, { d.notes = it.take(2000) }, minLines = 2, modifier = Modifier.fillMaxWidth(),
                        label = {
                            Text(stringResource(if (q.next == "repair") R.string.qc_repair_notes else if (d.result == "fail") R.string.qc_fail_notes else R.string.qc_notes))
                        },
                    )
                }
                d.error?.let { e -> item { Text(e, color = MaterialTheme.colorScheme.error) } }
                item { Button(onClick = { vm.saveQc(q) }, modifier = Modifier.fillMaxWidth().padding(bottom = 32.dp)) { Text(stringResource(R.string.save_entry)) } }
            }
        }
    }

    if (pickDate && d != null) {
        val today = LocalDate.now()
        val min = runCatching { LocalDate.parse(q.lastDate) }.getOrNull()
        val state = rememberDatePickerState(
            initialSelectedDateMillis = LocalDate.parse(d.date).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long): Boolean {
                    val day = Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate()
                    return day <= today && (min == null || day >= min)
                }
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
