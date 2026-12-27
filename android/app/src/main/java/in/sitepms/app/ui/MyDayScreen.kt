package `in`.sitepms.app.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import `in`.sitepms.app.R
import `in`.sitepms.app.data.ActionItem
import `in`.sitepms.app.data.Db
import `in`.sitepms.app.data.Task
import `in`.sitepms.app.data.TaskPlan
import `in`.sitepms.app.data.WorkOrder
import java.time.LocalDate
import java.time.temporal.ChronoUnit

// ---- Priority: the same order as My work on the website ----
//   late (latest first) → running → ready to start → on hold → waiting on other work (soonest first),
//   with critical-path work ahead of the rest inside each group.

private fun rankOf(t: Task, p: TaskPlan?): Int = when {
    p?.overdue == true -> 0
    t.status == "in_progress" -> 1
    p?.state == "ready" -> 2
    t.status == "on_hold" -> 3
    else -> 4
}

/** Open tasks, most urgent first. Finished tasks are left out. */
fun rankTasks(tasks: List<Task>, plan: Map<String, TaskPlan>): List<Task> =
    tasks.filter { it.status != "done" }.sortedWith(
        compareBy<Task> { rankOf(it, plan[it.id]) }
            .thenBy { if (plan[it.id]?.overdue == true) plan[it.id]?.baselineFinish ?: "" else "" }
            .thenBy { if (plan[it.id]?.critical == true) 0 else 1 }
            .thenBy { plan[it.id]?.start ?: "9999" }
            .thenBy { it.no },
    )

private val PRIORITY = mapOf("urgent" to 0, "high" to 1, "normal" to 2, "low" to 3)
private fun actionOrder(today: String) = compareBy<ActionItem> { if (it.dueDate.isNotBlank() && it.dueDate < today) 0 else 1 }
    .thenBy { it.dueDate.ifBlank { "9999" } }
    .thenBy { PRIORITY[it.priority] ?: 2 }
    .thenBy { it.dueTime ?: "99" }

private fun daysBetween(from: String?, to: String): Long =
    runCatching { ChronoUnit.DAYS.between(LocalDate.parse(from), LocalDate.parse(to)) }.getOrDefault(0)

/** Why a task sits where it does, in a few words, and whether that's bad news. */
@Composable
private fun reasonFor(db: Db, t: Task, p: TaskPlan?, today: String): Pair<String, Boolean> {
    val base = when {
        p?.overdue == true -> stringResource(R.string.late_by, daysBetween(p.baselineFinish, today).coerceAtLeast(1).toInt(), fmtDate(p.baselineFinish ?: "")) to true
        t.status == "in_progress" -> (if (p?.finish != null) stringResource(R.string.running_pct, t.progress.toInt(), fmtDate(p.finish)) else stringResource(R.string.running_pct_only, t.progress.toInt())) to false
        t.status == "on_hold" -> stringResource(R.string.on_hold) to true
        p?.state == "ready" -> (p.lagUntil?.let { stringResource(R.string.can_start_on, fmtDate(it)) } ?: stringResource(R.string.ready_to_start)) to false
        p != null && p.blockedBy.isNotEmpty() -> {
            val first = db.tasks.find { it.id == p.blockedBy.first() }?.no ?: "…"
            val who = if (p.blockedBy.size > 1) "$first +${p.blockedBy.size - 1}" else first
            stringResource(R.string.waiting_on, who, fmtDate(p.start ?: "")) to false
        }
        p?.start != null -> stringResource(R.string.starts_on, fmtDate(p.start)) to false
        else -> statusLabel(t.status) to false
    }
    return if (p?.critical == true && t.status != "done") (base.first + " · " + stringResource(R.string.critical)) to base.second else base
}

@Composable
private fun statusLabel(s: String) = stringResource(
    when (s) { "in_progress" -> R.string.st_running; "on_hold" -> R.string.st_on_hold; "done" -> R.string.st_done; else -> R.string.st_not_started },
)

/** One task: number and place, name, why it matters now. Tap to see its dates and what it waits on. */
@Composable
fun TaskRow(db: Db, t: Task, plan: Map<String, TaskPlan>, today: String, showPhase: Boolean = true) {
    var open by rememberSaveable(t.id) { mutableStateOf(false) }
    val p = plan[t.id]
    val (why, bad) = reasonFor(db, t, p, today)
    val done = t.status == "done"
    val where = listOfNotNull(
        t.no,
        db.locations.find { it.id == t.locationId }?.label,
        if (showPhase) db.phases.find { it.id == t.phaseId }?.name else null,
    ).joinToString(" · ")
    ListItem(
        modifier = Modifier.clickable { open = !open }.animateContentSize(),
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        overlineContent = { Text(where, fontFamily = FontFamily.Monospace, maxLines = 1) },
        headlineContent = { Text(t.name, color = if (done) MaterialTheme.colorScheme.onSurfaceVariant else Color.Unspecified) },
        supportingContent = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(if (done) statusLabel("done") else why, color = if (bad && !done) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                if (t.status == "in_progress") LinearProgressIndicator(progress = { (t.progress / 100).toFloat().coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
                if (open) {
                    if (p?.start != null && p.finish != null) Text(stringResource(R.string.plan_dates, fmtDate(p.start), fmtDate(p.finish)), style = MaterialTheme.typography.bodySmall)
                    if (p?.baselineFinish != null && !done) Text(stringResource(R.string.due_on, fmtDate(p.baselineFinish)), style = MaterialTheme.typography.bodySmall)
                    db.users.find { it.id == t.ownerId }?.let { Text(stringResource(R.string.owner_is, it.name), style = MaterialTheme.typography.bodySmall) }
                    p?.blockedBy?.takeIf { it.isNotEmpty() && !done }?.let { ids ->
                        Text(stringResource(R.string.waits_for), style = MaterialTheme.typography.labelMedium)
                        ids.mapNotNull { id -> db.tasks.find { it.id == id } }.forEach { b ->
                            Text("${b.no} · ${b.name} · ${statusLabel(b.status)}", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        },
        trailingContent = { if (!done && t.progress > 0) Text("${t.progress.toInt()}%", style = MaterialTheme.typography.labelLarge) },
    )
}

private fun LazyListScope.header(title: String, count: Int? = null, sub: String? = null) {
    item(key = "h:$title") {
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 20.dp, bottom = 4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                if (count != null) Text("$count", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
            }
            sub?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
}

private sealed interface Top {
    data class Act(val a: ActionItem) : Top
    data class Tsk(val t: Task, val mine: Boolean) : Top
    data class Wo(val w: WorkOrder) : Top
}

@Composable
fun MyDayScreen(vm: AppViewModel, db: Db) {
    vm.queue.collectAsState().value // redraw when something is queued or sent
    val ctx = LocalContext.current
    val str: (Int) -> String = { ctx.getString(it) }
    val me = vm.user?.id
    val plan = vm.plan.plan
    val today = vm.plan.today.ifBlank { LocalDate.now().toString() }
    val doneHere = vm.queuedDone()

    val myActions = db.actions.filter { it.assigneeId == me && it.status == "open" && it.id !in doneHere }.sortedWith(actionOrder(today))
    val myTasks = rankTasks(db.tasks.filter { it.ownerId == me }, plan)
    val myWos = db.workOrders.filter { it.open && it.supervisorId == me }.sortedBy { it.dueDate.ifBlank { "9999" } }
    val canQc = db.can(me, "qc")
    val myQc = db.tasks.filter { it.qcRequired && it.status == "done" }
        .map { it to vm.qcOf(it) }
        .filter { (t, q) -> q.next != null && (if (q.next == "repair") t.ownerId == me else canQc) }
    val unread = if (vm.notesReadQueued) emptyList() else db.notifications.filter { !it.read }
    val site = rankTasks(db.tasks, plan)
    val mineCount = myActions.size + myTasks.size + myWos.size + myQc.size

    val lateAction = myActions.firstOrNull { it.dueDate.isNotBlank() && it.dueDate < today }
    val top: Top? = lateAction?.let { Top.Act(it) }
        ?: myTasks.firstOrNull { plan[it.id]?.overdue == true || it.status == "in_progress" }?.let { Top.Tsk(it, true) }
        ?: myActions.firstOrNull()?.let { Top.Act(it) }
        ?: myTasks.firstOrNull()?.let { Top.Tsk(it, true) }
        ?: myWos.firstOrNull()?.let { Top.Wo(it) }
        ?: site.firstOrNull()?.let { Top.Tsk(it, false) }

    var allSite by rememberSaveable { mutableStateOf(false) }
    var allMine by rememberSaveable { mutableStateOf(false) }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item(key = "hello") {
            Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 16.dp)) {
                Text(vm.user?.name?.let { stringResource(R.string.hello_name, it.substringBefore(' ')) } ?: stringResource(R.string.my_day), style = MaterialTheme.typography.headlineSmall)
                Text(fmtDate(today) + " · " + stringResource(R.string.my_counts, mineCount, site.count { plan[it.id]?.overdue == true }), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }

        // The one thing to do first.
        if (top != null) item(key = "top") {
            Card(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    val mine = top !is Top.Tsk || top.mine
                    Text(stringResource(R.string.top_priority) + " · " + stringResource(if (mine) R.string.your_work else R.string.on_site), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onPrimaryContainer)
                    when (top) {
                        is Top.Act -> {
                            Text(top.a.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                            Text(actionWhen(top.a, today), color = if (top.a.dueDate < today) MaterialTheme.colorScheme.error else Color.Unspecified)
                            TextButton(onClick = { vm.markActionDone(top.a) }) { Icon(Icons.Filled.Check, null); Text(" " + stringResource(R.string.mark_done)) }
                        }
                        is Top.Tsk -> {
                            Text(top.t.name, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                            Text(listOfNotNull(top.t.no, db.locations.find { it.id == top.t.locationId }?.label).joinToString(" · "), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                            val (why, bad) = reasonFor(db, top.t, plan[top.t.id], today)
                            Text(why, color = if (bad) MaterialTheme.colorScheme.error else Color.Unspecified)
                        }
                        is Top.Wo -> {
                            Text(top.w.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                            Text(top.w.no + " · " + stringResource(R.string.due_on, fmtDate(top.w.dueDate)))
                        }
                    }
                }
            }
        }

        // ---- My own work ----
        if (mineCount == 0) item(key = "none") {
            Text(stringResource(R.string.nothing_mine), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
        }
        if (myActions.isNotEmpty()) {
            header(str(R.string.my_action_items), myActions.size)
            items(myActions, key = { "a:" + it.id }) { a ->
                ListItem(
                    overlineContent = { Text(a.no + if ((PRIORITY[a.priority] ?: 2) < 2) " · " + a.priority.uppercase() else "", fontFamily = FontFamily.Monospace) },
                    headlineContent = { Text(a.title) },
                    supportingContent = {
                        Column {
                            Text(actionWhen(a, today), color = if (a.dueDate.isNotBlank() && a.dueDate < today) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                            if (a.createdBy != null && a.createdBy != me) db.users.find { it.id == a.createdBy }?.let { Text(stringResource(R.string.from_person, it.name), style = MaterialTheme.typography.bodySmall) }
                        }
                    },
                    trailingContent = { IconButton(onClick = { vm.markActionDone(a) }) { Icon(Icons.Filled.Check, stringResource(R.string.mark_done)) } },
                )
            }
        }
        if (myTasks.isNotEmpty()) {
            header(str(R.string.tasks_i_own), myTasks.size, str(R.string.finished_hidden))
            items(if (allMine) myTasks else myTasks.take(8), key = { "m:" + it.id }) { TaskRow(db, it, plan, today) }
            if (myTasks.size > 8) item(key = "m:more") { ShowMore(allMine, myTasks.size) { allMine = !allMine } }
        }
        if (myWos.isNotEmpty()) {
            header(str(R.string.wos_i_supervise), myWos.size)
            items(myWos, key = { "w:" + it.id }) { w ->
                val late = w.dueDate.isNotBlank() && w.dueDate < today
                ListItem(
                    overlineContent = { Text(w.no, fontFamily = FontFamily.Monospace) },
                    headlineContent = { Text(w.title) },
                    supportingContent = { Text(stringResource(if (late) R.string.overdue_was_due else R.string.due_on, fmtDate(w.dueDate)), color = if (late) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall) },
                )
            }
        }
        if (myQc.isNotEmpty()) {
            header(str(R.string.quality_checks), myQc.size)
            items(myQc.take(8), key = { "q:" + it.first.id }) { (t, q) ->
                ListItem(
                    modifier = Modifier.clickable { vm.openQc(); vm.openQcTask(t.id) },
                    overlineContent = { Text(t.no, fontFamily = FontFamily.Monospace) },
                    headlineContent = { Text(t.name) },
                    supportingContent = { Text(stringResource(if (q.next == "repair") R.string.qc_log_repair else if (q.next == "recheck") R.string.qc_record_recheck else R.string.qc_record_inspection), style = MaterialTheme.typography.bodySmall) },
                )
            }
            if (myQc.size > 8) item(key = "q:more") { TextButton(onClick = vm::openQc, modifier = Modifier.padding(horizontal = 8.dp)) { Text(stringResource(R.string.show_all_n, myQc.size)) } }
        }
        if (unread.isNotEmpty()) {
            item(key = "n:head") {
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.unread_notifications), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    TextButton(onClick = vm::markNotesRead) { Text(stringResource(R.string.mark_all_read)) }
                }
            }
            items(unread.take(6), key = { "n:" + it.id }) { n ->
                ListItem(headlineContent = { Text(n.text, style = MaterialTheme.typography.bodyMedium) }, supportingContent = { Text(n.at.take(10).let(::fmtDate), style = MaterialTheme.typography.bodySmall) })
            }
        }

        // ---- Everything open on the project, most urgent first ----
        header(str(R.string.priority_on_site), site.size, str(R.string.priority_on_site_hint))
        if (site.isEmpty()) item(key = "s:none") { Text(stringResource(R.string.all_finished), modifier = Modifier.padding(16.dp)) }
        items(if (allSite) site else site.take(10), key = { "s:" + it.id }) { TaskRow(db, it, plan, today) }
        if (site.size > 10) item(key = "s:more") { ShowMore(allSite, site.size) { allSite = !allSite } }
    }
}

@Composable
private fun ShowMore(expanded: Boolean, total: Int, onClick: () -> Unit) {
    TextButton(onClick = onClick, modifier = Modifier.padding(horizontal = 8.dp)) {
        Icon(if (expanded) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, null)
        Text(if (expanded) stringResource(R.string.show_less) else stringResource(R.string.show_all_n, total))
    }
}

@Composable
private fun actionWhen(a: ActionItem, today: String): String = when {
    a.dueDate.isBlank() -> stringResource(R.string.no_due_date)
    a.dueDate < today -> stringResource(R.string.overdue_was_due, fmtDate(a.dueDate))
    a.dueDate == today -> stringResource(R.string.due_today) + (a.dueTime?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: "")
    else -> stringResource(R.string.due_on, fmtDate(a.dueDate))
}

// ---- Divisions: each work type with its open tasks; finished work tucked away ----

@Composable
fun DivisionsScreen(vm: AppViewModel, db: Db) {
    val plan = vm.plan.plan
    val today = vm.plan.today.ifBlank { LocalDate.now().toString() }
    val byPhase = db.tasks.groupBy { it.phaseId }
    val phases = db.phases.sortedBy { it.order }.filter { byPhase[it.id]?.isNotEmpty() == true }
    if (phases.isEmpty()) return Box(Modifier.padding(24.dp)) { Text(stringResource(R.string.no_tasks)) }
    val (finished, active) = phases.partition { ph -> byPhase[ph.id].orEmpty().all { it.status == "done" } }
    var showFinished by rememberSaveable { mutableStateOf(false) }
    var openPhase by rememberSaveable { mutableStateOf<String?>(null) }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        items(active + if (showFinished) finished else emptyList(), key = { it.id }) { ph ->
            val tasks = byPhase[ph.id].orEmpty()
            val done = tasks.count { it.status == "done" }
            val late = tasks.count { plan[it.id]?.overdue == true }
            val running = tasks.count { it.status == "in_progress" }
            val progress = (tasks.sumOf { it.progress.coerceIn(0.0, 100.0) } / tasks.size / 100).toFloat()
            val expanded = openPhase == ph.id
            Card(Modifier.fillMaxWidth().animateContentSize()) {
                Column(Modifier.clickable { openPhase = if (expanded) null else ph.id }.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(ph.code, fontFamily = FontFamily.Monospace, color = MaterialTheme.colorScheme.primary)
                        Text(ph.name, style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                        Icon(if (expanded) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, null)
                    }
                    LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth())
                    Text(
                        listOfNotNull(
                            "${(progress * 100).toInt()}%",
                            stringResource(R.string.open_n, tasks.size - done),
                            if (running > 0) stringResource(R.string.running_n, running) else null,
                            if (late > 0) stringResource(R.string.late_n, late) else null,
                            stringResource(R.string.done_of, done, tasks.size),
                        ).joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall,
                        color = if (late > 0) MaterialTheme.colorScheme.error else Color.Unspecified,
                    )
                }
                if (expanded) PhaseTasks(db, tasks, plan, today)
            }
        }
        if (finished.isNotEmpty()) item(key = "finished") {
            TextButton(onClick = { showFinished = !showFinished }) {
                Icon(if (showFinished) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, null)
                Text(if (showFinished) stringResource(R.string.hide_finished) else stringResource(R.string.divisions_finished_n, finished.size))
            }
        }
    }
}

@Composable
private fun PhaseTasks(db: Db, tasks: List<Task>, plan: Map<String, TaskPlan>, today: String) {
    val open = rankTasks(tasks, plan)
    val done = tasks.filter { it.status == "done" }.sortedByDescending { it.actualEnd ?: "" }
    var showDone by rememberSaveable { mutableStateOf(false) }
    var all by rememberSaveable { mutableStateOf(false) }
    Column {
        HorizontalDivider()
        if (open.isEmpty()) Text(stringResource(R.string.all_finished), modifier = Modifier.padding(16.dp))
        (if (all) open else open.take(12)).forEach { TaskRow(db, it, plan, today, showPhase = false) }
        if (open.size > 12) ShowMore(all, open.size) { all = !all }
        if (done.isNotEmpty()) {
            TextButton(onClick = { showDone = !showDone }, modifier = Modifier.padding(horizontal = 8.dp)) {
                Text(if (showDone) stringResource(R.string.hide_finished) else stringResource(R.string.show_finished_n, done.size))
            }
            if (showDone) done.forEach { TaskRow(db, it, plan, today, showPhase = false) }
        }
    }
}
