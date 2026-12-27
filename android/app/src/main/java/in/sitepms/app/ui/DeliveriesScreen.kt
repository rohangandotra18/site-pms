package `in`.sitepms.app.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.EditCalendar
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material3.Button
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import `in`.sitepms.app.R
import `in`.sitepms.app.data.Db
import `in`.sitepms.app.data.PurchaseOrder
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** Deliveries: open purchase orders to receive against, and recent goods received notes. */
@Composable
fun DeliveriesScreen(vm: AppViewModel, db: Db) {
    val draft = vm.grnDraft
    if (draft != null) return GrnForm(vm, db, draft)
    BackHandler { vm.closeDeliveries() }

    val queue by vm.queue.collectAsState()
    val pending = queue.filter { it.ref?.startsWith("grn:") == true || (it.kind == "photo" && it.refType == "purchaseOrders") }
    val vendors = db.vendors.associate { it.id to it.name }
    val items = db.items.associateBy { it.id }
    val today = LocalDate.now().toString()
    val open = db.purchaseOrders.filter { it.open }.sortedBy { it.expectedDate ?: "9999" }
    val canReceive = db.can(vm.user?.id, "receive")
    val recent = db.purchaseOrders.flatMap { po -> po.receipts.map { po to it } }.sortedByDescending { it.second.no }.take(10)

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = vm::closeDeliveries) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.back)) }
                Text(stringResource(R.string.deliveries), style = MaterialTheme.typography.titleLarge)
            }
            Text(stringResource(if (canReceive) R.string.deliveries_hint else R.string.deliveries_no_perm), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        items(pending, key = { it.id }) { q ->
            ListItem(
                headlineContent = { Text(q.label) },
                supportingContent = { Text(q.rejected ?: stringResource(R.string.waiting_to_send)) },
                trailingContent = { if (q.rejected != null) TextButton(onClick = { vm.discardQueued(q.id) }) { Text(stringResource(R.string.discard)) } },
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(if (q.rejected != null) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer),
            )
        }
        item { Text(stringResource(R.string.due_in), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp)) }
        if (open.isEmpty()) item { Text(stringResource(R.string.nothing_due), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(open, key = { it.id }) { po ->
            val late = (po.expectedDate ?: "9999") < today
            // Less what this phone has already queued, so the list and the form agree while offline.
            val queued = vm.pendingReceived(po.id)
            val due = po.lines.map { it to it.qty - it.receivedQty - (queued[it.itemId] ?: 0.0) }.filter { it.second > 1e-9 }
            ListItem(
                overlineContent = { Text("${po.no} · ${vendors[po.vendorId] ?: ""}") },
                headlineContent = {
                    Text(due.joinToString(", ") { (l, left) -> val it = items[l.itemId]; "${left.fmt()} ${it?.unit ?: ""} ${it?.name ?: ""}".trim() }, maxLines = 2)
                },
                supportingContent = {
                    Text(
                        stringResource(R.string.expected_on, po.expectedDate?.let(::fmtDate) ?: "—") + if (late) " · " + stringResource(R.string.late) else "",
                        color = if (late) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                },
                trailingContent = { if (canReceive) Text(stringResource(R.string.receive), color = MaterialTheme.colorScheme.primary) },
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow)
                    .clickable(enabled = canReceive) { vm.receive(po.id) },
            )
        }
        if (recent.isNotEmpty()) item { Text(stringResource(R.string.recently_received), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp)) }
        items(recent, key = { "g-${it.second.id}" }) { (po, g) ->
            ListItem(
                overlineContent = { Text("${g.no} · ${po.no} · ${fmtDate(g.date)}") },
                headlineContent = {
                    Text(g.lines.joinToString(", ") { l -> val it = items[l.itemId]; "${l.qty.fmt()} ${it?.unit ?: ""} ${it?.name ?: ""}".trim() }.ifBlank { stringResource(R.string.nothing_accepted) })
                },
                supportingContent = {
                    Text(
                        stringResource(R.string.challan_vehicle, g.challanNo, g.vehicleNo) +
                            if (g.rejected.isNotEmpty()) " · " + stringResource(R.string.rejected_n, g.rejected.size) else "",
                    )
                },
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GrnForm(vm: AppViewModel, db: Db, d: GrnDraft) {
    BackHandler { vm.closeGrn() }
    val ctx = LocalContext.current
    val po: PurchaseOrder = db.purchaseOrders.find { it.id == d.poId } ?: return Text("That order is no longer open.")
    val vendor = db.vendors.find { it.id == po.vendorId }?.name ?: ""
    val items = db.items.associateBy { it.id }
    val pendingQty = vm.pendingReceived(po.id)
    var pickDate by remember { mutableStateOf(false) }
    var cameraFile by rememberSaveable { mutableStateOf<String?>(null) }
    val canPhoto = db.can(vm.user?.id, "inventory") || db.can(vm.user?.id, "purchasing")
    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val f = cameraFile?.let(::File)
        if (ok && f != null && f.length() > 0) d.photos.add(Uri.fromFile(f)) else f?.delete()
        cameraFile = null
    }
    val pickPhotos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { d.photos.addAll(it) }
    val value = po.lines.sumOf { l -> (d.lines[l.itemId]?.accepted?.toDoubleOrNull() ?: 0.0) * l.unitPrice * (1 + l.gstRate / 100) }
    val threshold = db.project.ewayThreshold ?: 0.0

    LazyColumn(Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = vm::closeGrn) { Icon(Icons.Filled.Close, stringResource(R.string.cancel)) }
                Column {
                    Text(stringResource(R.string.goods_received), style = MaterialTheme.typography.titleLarge)
                    Text("${po.no} · $vendor", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        item {
            OutlinedTextField(
                d.challanNo, { d.challanNo = it.take(60) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.challan_no)) }, placeholder = { Text(stringResource(R.string.challan_hint)) },
            )
        }
        item {
            OutlinedButton(onClick = { pickDate = true }) {
                Icon(Icons.Filled.EditCalendar, null); Text(stringResource(R.string.challan_date) + ": " + fmtDate(d.challanDate), Modifier.padding(start = 8.dp))
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    d.vehicleNo, { d.vehicleNo = it.uppercase().take(20) }, singleLine = true, modifier = Modifier.weight(1f),
                    label = { Text(stringResource(R.string.vehicle_no)) }, placeholder = { Text("MH12AB1234 / HAND") },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false),
                )
                OutlinedTextField(
                    d.ewayBill, { d.ewayBill = it.filter(Char::isDigit).take(12) }, singleLine = true, modifier = Modifier.weight(1f),
                    label = { Text(stringResource(R.string.eway_bill)) },
                    placeholder = { Text(stringResource(if (threshold > 0 && value > threshold) R.string.eway_needed else R.string.eway_digits)) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
            }
        }
        item {
            Column(Modifier.padding(top = 4.dp)) {
                HorizontalDivider()
                Text(stringResource(R.string.quantities), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 12.dp))
                Text(stringResource(R.string.quantities_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        val due = po.lines.filter { it.qty - it.receivedQty - (pendingQty[it.itemId] ?: 0.0) > 1e-9 }
        items(due, key = { it.itemId }) { l ->
            val it = items[l.itemId]
            val left = d.remaining(l, pendingQty)
            val row = d.lines[l.itemId] ?: GrnRow()
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerLow).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(it?.name ?: l.itemId, style = MaterialTheme.typography.titleSmall)
                Text(stringResource(R.string.still_due, left.fmt(), it?.unit ?: ""), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    QtyField(row.accepted, { d.lines[l.itemId] = row.copy(accepted = it) }, stringResource(R.string.accepted), Modifier.weight(1f))
                    QtyField(row.rejected, { d.lines[l.itemId] = row.copy(rejected = it) }, stringResource(R.string.rejected), Modifier.weight(1f))
                }
                if ((row.rejected.toDoubleOrNull() ?: 0.0) > 0) OutlinedTextField(
                    row.reason, { d.lines[l.itemId] = row.copy(reason = it.take(200)) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    label = { Text(stringResource(R.string.reason)) }, placeholder = { Text(stringResource(R.string.reason_hint)) },
                )
            }
        }
        item {
            Text(
                stringResource(R.string.value_accepted, money(db, value)) + if (threshold > 0 && value > threshold) " — " + stringResource(R.string.eway_above, money(db, threshold)) else "",
                style = MaterialTheme.typography.bodySmall,
                color = if (threshold > 0 && value > threshold && d.ewayBill.isBlank()) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        item {
            OutlinedTextField(
                d.note, { d.note = it.take(500) }, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(R.string.grn_note)) }, placeholder = { Text(stringResource(R.string.grn_note_hint)) },
            )
        }
        if (canPhoto) item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.challan_photos, d.photos.size), style = MaterialTheme.typography.titleSmall)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OutlinedButton(onClick = {
                        val dir = File(ctx.cacheDir, "camera").apply { mkdirs() }
                        val f = File.createTempFile("grn-", ".jpg", dir)
                        cameraFile = f.path
                        takePicture.launch(FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", f))
                    }, modifier = Modifier.weight(1f)) { Icon(Icons.Filled.CameraAlt, null); Text(stringResource(R.string.take_photo), Modifier.padding(start = 6.dp)) }
                    OutlinedButton(
                        onClick = { pickPhotos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                        modifier = Modifier.weight(1f),
                    ) { Icon(Icons.Filled.PhotoLibrary, null); Text(stringResource(R.string.from_gallery), Modifier.padding(start = 6.dp)) }
                }
            }
        }
        d.error?.let { e -> item { Text(e, color = MaterialTheme.colorScheme.error) } }
        item {
            Button(onClick = vm::saveGrn, modifier = Modifier.fillMaxWidth().padding(bottom = 32.dp)) { Text(stringResource(R.string.record_grn)) }
        }
    }

    if (pickDate) {
        val today = LocalDate.now()
        val state = rememberDatePickerState(
            initialSelectedDateMillis = LocalDate.parse(d.challanDate).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) = Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate() <= today
            },
        )
        DatePickerDialog(
            onDismissRequest = { pickDate = false },
            confirmButton = {
                TextButton(onClick = {
                    state.selectedDateMillis?.let { d.challanDate = Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString() }
                    pickDate = false
                }) { Text("OK") }
            },
            dismissButton = { TextButton(onClick = { pickDate = false }) { Text(stringResource(R.string.cancel)) } },
        ) { DatePicker(state) }
    }
}

@Composable
private fun QtyField(value: String, onChange: (String) -> Unit, label: String, modifier: Modifier) {
    OutlinedTextField(
        value, { v -> onChange(v.filter { it.isDigit() || it == '.' }.take(10)) }, singleLine = true, modifier = modifier,
        label = { Text(label) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
    )
}
