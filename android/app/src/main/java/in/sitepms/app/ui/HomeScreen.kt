package `in`.sitepms.app.ui

import android.content.Intent
import android.net.Uri
import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.EditNote
import androidx.compose.material.icons.filled.LocalShipping
import androidx.compose.material.icons.filled.FactCheck
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Straighten
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Today
import androidx.compose.material.icons.filled.Translate
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.TextButton
import androidx.compose.runtime.collectAsState
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.os.LocaleListCompat
import `in`.sitepms.app.R
import `in`.sitepms.app.data.Db

private data class Tab(val label: Int, val icon: ImageVector)
private val TABS = listOf(
    Tab(R.string.divisions, Icons.Filled.GridView),
    Tab(R.string.capture, Icons.Filled.CameraAlt),
    Tab(R.string.diary, Icons.Filled.EditNote),
    Tab(R.string.my_day, Icons.Filled.Today),
    Tab(R.string.menu, Icons.Filled.Menu),
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(vm: AppViewModel) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val db = vm.db
    Scaffold(
        topBar = {
            TopAppBar(
                title = { ProjectPicker(vm) },
                actions = { IconButton(onClick = vm::refresh, enabled = !vm.busy) { Icon(Icons.Filled.Refresh, stringResource(R.string.refresh)) } },
            )
        },
        bottomBar = {
            NavigationBar {
                TABS.forEachIndexed { i, t ->
                    NavigationBarItem(selected = tab == i && !vm.showDeliveries && !vm.showMb && !vm.showLabour && !vm.showQc, onClick = { tab = i; vm.closeDeliveries(); vm.closeMb(); vm.closeLabour(); vm.closeQc() }, icon = { Icon(t.icon, null) }, label = { Text(stringResource(t.label)) })
                }
            }
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            if (vm.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (vm.offline) Banner(stringResource(R.string.offline_saved))
            vm.error?.let { Banner(it) }
            when {
                db == null -> Box(Modifier.fillMaxSize().padding(24.dp)) { Text(stringResource(R.string.loading)) }
                vm.showDeliveries -> DeliveriesScreen(vm, db)
                vm.showMb -> MeasurementsScreen(vm, db)
                vm.showLabour -> LabourScreen(vm, db)
                vm.showQc -> QcScreen(vm, db)
                tab == 0 -> DivisionsScreen(vm, db)
                tab == 1 -> CaptureScreen(vm, db)
                tab == 2 -> DiaryScreen(vm, db)
                tab == 3 -> MyDayScreen(vm, db)
                else -> MenuTab(vm)
            }
        }
    }
}

@Composable
private fun ProjectPicker(vm: AppViewModel) {
    val db = vm.db
    var open by remember { mutableStateOf(false) }
    Box {
        Row(Modifier.clickable(enabled = (db?.projectList?.size ?: 0) > 1) { open = true }) {
            Text(db?.project?.name ?: stringResource(R.string.app_name), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            if ((db?.projectList?.size ?: 0) > 1) Icon(Icons.Filled.ArrowDropDown, stringResource(R.string.project))
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            db?.projectList?.filter { !it.archived }?.forEach { p ->
                DropdownMenuItem(text = { Text(p.name) }, onClick = { open = false; vm.switchProject(p.id) })
            }
        }
    }
}

@Composable
private fun Banner(text: String) {
    Text(
        text, style = MaterialTheme.typography.bodySmall,
        modifier = Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.secondaryContainer).padding(horizontal = 16.dp, vertical = 8.dp),
    )
}

@Composable
private fun MenuTab(vm: AppViewModel) {
    val ctx = LocalContext.current
    Column {
        vm.user?.let { ListItem(headlineContent = { Text(it.name) }, supportingContent = { Text(stringResource(R.string.signed_in_as, it.email ?: "")) }) }
        vm.db?.let { db ->
            if (listOf("qc", "sitelog", "schedule").any { db.can(vm.user?.id, it) }) {
                vm.queue.collectAsState().value
                val due = db.tasks.count { it.qcRequired && it.status == "done" && vm.qcOf(it).next != null }
                ListItem(
                    headlineContent = { Text(stringResource(R.string.quality_checks)) },
                    supportingContent = { Text(stringResource(R.string.qc_due_n, due)) },
                    leadingContent = { Icon(Icons.Filled.FactCheck, null) },
                    modifier = Modifier.clickable { vm.openQc() },
                )
            }
            if (listOf("receive", "inventory", "purchasing").any { db.can(vm.user?.id, it) }) {
                val due = db.purchaseOrders.count { it.open }
                ListItem(
                    headlineContent = { Text(stringResource(R.string.deliveries)) },
                    supportingContent = { Text(stringResource(R.string.orders_due, due)) },
                    leadingContent = { Icon(Icons.Filled.LocalShipping, null) },
                    modifier = Modifier.clickable { vm.openDeliveries() },
                )
            }
            if (db.can(vm.user?.id, "measure") || db.can(vm.user?.id, "billing")) {
                ListItem(
                    headlineContent = { Text(stringResource(R.string.measurement_book)) },
                    supportingContent = { Text(stringResource(R.string.subcontracts_n, db.subcontracts.count { it.status != "closed" })) },
                    leadingContent = { Icon(Icons.Filled.Straighten, null) },
                    modifier = Modifier.clickable { vm.openMb() },
                )
            }
            if (db.can(vm.user?.id, "workforce")) {
                ListItem(
                    headlineContent = { Text(stringResource(R.string.labour_contractors)) },
                    supportingContent = { Text(stringResource(R.string.labour_menu_hint)) },
                    leadingContent = { Icon(Icons.Filled.Groups, null) },
                    modifier = Modifier.clickable { vm.openLabour() },
                )
            }
        }
        ListItem(
            headlineContent = { Text(stringResource(R.string.open_dashboard)) },
            leadingContent = { Icon(Icons.Filled.OpenInBrowser, null) },
            modifier = Modifier.clickable { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(vm.serverUrl))) },
        )
        ListItem(
            headlineContent = { Text(stringResource(R.string.language) + ": English / हिन्दी") },
            leadingContent = { Icon(Icons.Filled.Translate, null) },
            modifier = Modifier.clickable {
                val hindi = AppCompatDelegate.getApplicationLocales().toLanguageTags().startsWith("hi")
                AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(if (hindi) "en" else "hi"))
            },
        )
        val waiting = vm.queue.collectAsState().value.size
        var confirm by remember { mutableStateOf(false) }
        ListItem(
            headlineContent = { Text(stringResource(R.string.sign_out)) },
            leadingContent = { Icon(Icons.AutoMirrored.Filled.Logout, null) },
            modifier = Modifier.clickable { if (waiting > 0) confirm = true else vm.signOut() },
        )
        if (confirm) AlertDialog(
            onDismissRequest = { confirm = false },
            text = { Text(stringResource(R.string.sign_out_waiting, waiting)) },
            confirmButton = { TextButton(onClick = { confirm = false; vm.signOut() }) { Text(stringResource(R.string.sign_out_anyway)) } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text(stringResource(R.string.cancel)) } },
        )
    }
}
