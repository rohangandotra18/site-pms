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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material.icons.filled.EditCalendar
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import `in`.sitepms.app.R
import `in`.sitepms.app.data.Db
import `in`.sitepms.app.data.LabourContractor
import `in`.sitepms.app.data.ledgerPosition
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

val PAY_METHODS = listOf("cash" to R.string.m_cash, "upi" to R.string.m_upi, "bank" to R.string.m_bank)

/** Labour contractors: where each stands (earned from the diary, less advances), their ledger, and paying an advance. */
@Composable
fun LabourScreen(vm: AppViewModel, db: Db) {
    val draft = vm.advanceDraft
    if (draft != null) return AdvanceForm(vm, db, draft)
    val lc = db.labourContractors.find { it.id == vm.lcOpen }
    if (lc != null) return ContractorLedger(vm, db, lc)
    BackHandler { vm.closeLabour() }
    val today = LocalDate.now().toString()

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = vm::closeLabour) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) }
                Text(stringResource(R.string.labour_contractors), style = MaterialTheme.typography.titleLarge)
            }
            Text(stringResource(R.string.labour_intro), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val list = db.labourContractors.filter { it.status == "active" }
        if (list.isEmpty()) item { Text(stringResource(R.string.no_contractors), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(list, key = { it.id }) { c ->
            val pos = ledgerPosition(db, c.id, today, vm.queuedAdvances(c.id))
            ListItem(
                overlineContent = { Text(c.no) },
                headlineContent = { Text(c.name) },
                supportingContent = { Text(c.rates.joinToString(" · ") { "${it.category} ${money(db, it.rate)}" }) },
                trailingContent = { NetLabel(db, pos.net) },
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow).clickable { vm.openContractor(c.id) },
            )
        }
    }
}

@Composable
private fun NetLabel(db: Db, net: Double) {
    when {
        net > 0 -> Column(horizontalAlignment = Alignment.End) {
            Text(money(db, net), fontWeight = FontWeight.SemiBold)
            Text(stringResource(R.string.due_to_them), style = MaterialTheme.typography.labelSmall)
        }
        net < 0 -> Column(horizontalAlignment = Alignment.End) {
            Text(money(db, -net))
            Text(stringResource(R.string.advance_ahead), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        else -> Text("—")
    }
}

@Composable
private fun ContractorLedger(vm: AppViewModel, db: Db, c: LabourContractor) {
    BackHandler { vm.openContractor(null) }
    val queue by vm.queue.collectAsState()
    val pending = queue.filter { it.ref == "lp:${c.id}" }
    val today = LocalDate.now().toString()
    val pos = ledgerPosition(db, c.id, today, vm.queuedAdvances(c.id))
    val canPay = db.can(vm.user?.id, "workforce")
    val pays = db.labourPayments.filter { it.contractorId == c.id }.sortedWith(compareByDescending<`in`.sitepms.app.data.LabourPayment> { it.date }.thenByDescending { it.no })
    val methods = PAY_METHODS.toMap()

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { vm.openContractor(null) }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) }
                Column {
                    Text(c.name, style = MaterialTheme.typography.titleLarge)
                    Text(c.no + if (c.phone.isNotBlank()) " · ${c.phone}" else "", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        item {
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow).padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Line(stringResource(R.string.earned_since, if (pos.through.isEmpty()) stringResource(R.string.the_start) else fmtDate(pos.through)), money(db, pos.earned) + " · " + stringResource(R.string.mandays_n, pos.mandays))
                Line(stringResource(R.string.advances_to_deduct), "− " + money(db, pos.advanceTotal) + " · " + pos.advances.size)
                Line(stringResource(if (pos.net >= 0) R.string.net_due else R.string.advance_ahead), money(db, kotlin.math.abs(pos.net)), bold = true)
                Text(stringResource(R.string.settle_on_web), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (canPay) item {
            Button(onClick = { vm.newAdvance(c.id) }, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Filled.Payments, null); Text(stringResource(R.string.pay_advance), Modifier.padding(start = 6.dp))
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
        item { Text(stringResource(R.string.ledger), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp)) }
        if (pays.isEmpty()) item { Text(stringResource(R.string.no_payments), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(pays, key = { it.id }) { p ->
            val how = methods[p.method]?.let { stringResource(it) } ?: p.method
            if (p.type == "settlement") ListItem(
                overlineContent = { Text("${p.no} · ${fmtDate(p.date)}") },
                headlineContent = { Text(stringResource(R.string.settlement_period, fmtDate(p.periodFrom ?: ""), fmtDate(p.periodTo ?: ""))) },
                supportingContent = { Text(stringResource(R.string.settlement_line, money(db, p.earned), money(db, p.advancesDeducted), how)) },
                trailingContent = { Text(money(db, p.amount), fontWeight = FontWeight.SemiBold) },
            ) else ListItem(
                overlineContent = { Text("${p.no} · ${fmtDate(p.date)}" + if (p.settlementId != null) " · " + stringResource(R.string.deducted) else "") },
                headlineContent = { Text(stringResource(R.string.advance_word) + " · " + how + if (p.reference.isNotBlank()) " · ${p.reference}" else "") },
                supportingContent = { if (p.note.isNotBlank()) Text(p.note) },
                trailingContent = { Text(money(db, p.amount)) },
            )
        }
    }
}

@Composable
private fun Line(label: String, value: String, bold: Boolean = false) {
    Row(Modifier.fillMaxWidth()) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        Text(value, style = if (bold) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium, fontWeight = if (bold) FontWeight.SemiBold else null)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AdvanceForm(vm: AppViewModel, db: Db, d: AdvanceDraft) {
    BackHandler { vm.closeAdvance() }
    val c = db.labourContractors.find { it.id == d.contractorId } ?: return Text("That contractor no longer exists.")
    var pickDate by remember { mutableStateOf(false) }

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = vm::closeAdvance) { Icon(Icons.Filled.Close, stringResource(R.string.cancel)) }
                Column {
                    Text(stringResource(R.string.advance_to, c.name), style = MaterialTheme.typography.titleLarge)
                    Text(stringResource(R.string.advance_note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        item {
            OutlinedButton(onClick = { pickDate = true }) {
                Icon(Icons.Filled.EditCalendar, null); Text(fmtDate(d.date), Modifier.padding(start = 8.dp))
            }
        }
        item {
            OutlinedTextField(
                d.amount, { v -> d.amount = v.filter { it.isDigit() || it == '.' }.take(10) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.amount)) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                supportingText = { d.amount.toDoubleOrNull()?.let { Text(money(db, it)) } },
            )
        }
        item {
            Text(stringResource(R.string.paid_by), style = MaterialTheme.typography.titleSmall)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PAY_METHODS.forEach { (k, label) -> FilterChip(selected = d.method == k, onClick = { d.method = k }, label = { Text(stringResource(label)) }) }
            }
        }
        item {
            OutlinedTextField(
                d.reference, { d.reference = it.take(100) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.reference)) }, placeholder = { Text(stringResource(R.string.reference_hint)) },
            )
        }
        item {
            OutlinedTextField(
                d.note, { d.note = it.take(500) }, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.grn_note)) }, placeholder = { Text(stringResource(R.string.advance_note_hint)) },
            )
        }
        d.error?.let { e -> item { Text(e, color = MaterialTheme.colorScheme.error) } }
        item { Button(onClick = vm::saveAdvance, modifier = Modifier.fillMaxWidth().padding(bottom = 32.dp)) { Text(stringResource(R.string.record_advance)) } }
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
