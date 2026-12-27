package `in`.sitepms.app.ui

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import `in`.sitepms.app.PmsApp
import `in`.sitepms.app.data.ApiException
import `in`.sitepms.app.data.Db
import `in`.sitepms.app.data.User
import kotlinx.coroutines.launch
import java.io.IOException

sealed interface Screen {
    data object Starting : Screen
    data object SignIn : Screen
    data object Home : Screen
}

class AppViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as PmsApp
    private val api get() = app.api
    private val store get() = app.store

    val serverUrl: String get() = api.baseUrl

    var screen by mutableStateOf<Screen>(Screen.Starting); private set
    var user by mutableStateOf<User?>(null); private set
    var db by mutableStateOf<Db?>(null); private set
    /** The server's schedule for the tasks in db: dates, ready / blocked, overdue. Empty until it loads. */
    var plan by mutableStateOf(`in`.sitepms.app.data.PlanResponse()); private set
    var offline by mutableStateOf(false); private set
    var busy by mutableStateOf(false); private set
    var error by mutableStateOf<String?>(null); private set

    val queue get() = app.outbox.items

    init {
        // When queued photos finish sending, reload so they show under "My recent photos".
        viewModelScope.launch {
            var last = app.outbox.items.value.count { it.rejected == null }
            app.outbox.items.collect { list ->
                val waiting = list.count { it.rejected == null }
                if (waiting < last && screen == Screen.Home) refresh()
                last = waiting
            }
        }
        viewModelScope.launch {
            if (store.token == null) {
                screen = Screen.SignIn
                return@launch
            }
            // Open straight away on saved data if there is any, then refresh from the server.
            store.projectId?.let { pid -> store.loadCache(pid)?.let { runCatching { db = api.parseDb(it) } }; loadCachedPlan(pid) }
            screen = Screen.Home
            refresh()
        }
    }

    fun signIn(email: String, password: String) {
        if (busy) return
        busy = true
        error = null
        viewModelScope.launch {
            try {
                user = api.signIn(email, password)
                screen = Screen.Home
                refresh()
                app.outbox.kick() // photos waiting from before the session ended
            } catch (e: ApiException) {
                error = e.message
            } catch (e: IOException) {
                error = "Couldn't reach the server. Check the connection and try again."
            } finally {
                busy = false
            }
        }
    }

    fun refresh() {
        viewModelScope.launch {
            busy = true
            try {
                if (user == null) user = api.me()
                val (fresh, raw) = api.loadDb()
                db = fresh
                store.projectId = fresh.currentProject
                store.saveCache(fresh.currentProject, raw)
                // The schedule is extra: an older server without it, or a failure here, still leaves the data usable.
                runCatching { api.loadPlan() }.onSuccess { text ->
                    plan = text?.let { runCatching { api.parsePlan(it) }.getOrNull() } ?: `in`.sitepms.app.data.PlanResponse()
                    text?.let { store.saveCache("${fresh.currentProject}-plan", it) }
                }
                offline = false
                error = null
                // The server is reachable: send anything waiting now, instead of at the next scheduled retry.
                if (app.outbox.items.value.any { it.rejected == null }) app.outbox.kick()
            } catch (e: ApiException) {
                if (e.status == 401) return@launch forceSignOut(e.message)
                error = e.message
            } catch (e: IOException) {
                offline = true
            } finally {
                busy = false
            }
        }
    }

    fun switchProject(id: String) {
        if (id == db?.currentProject) return
        store.projectId = id
        store.loadCache(id)?.let { runCatching { db = api.parseDb(it) } }
        loadCachedPlan(id)
        refresh()
    }

    // ---- Capture ----
    var capPhase by mutableStateOf(store.pref("capPhase")); private set
    var capFloor by mutableStateOf(store.pref("capFloor")); private set
    var capTask by mutableStateOf(store.pref("capTask")); private set
    var addGps by mutableStateOf(store.pref("gps") == "1"); private set
    var captureMsg by mutableStateOf<String?>(null); private set

    fun pickPhase(id: String?) { capPhase = id; capFloor = null; capTask = null; rememberCapture() }
    fun pickFloor(id: String?) {
        capFloor = id
        if (id != null && db?.tasks?.find { it.id == capTask }?.locationId != id) capTask = null
        rememberCapture()
    }
    fun pickTask(id: String?) { capTask = id; rememberCapture() }
    fun setGps(on: Boolean) { addGps = on; rememberCapture() }
    private fun rememberCapture() {
        store.setPref("capPhase", capPhase); store.setPref("capFloor", capFloor); store.setPref("capTask", capTask)
        store.setPref("gps", if (addGps) "1" else null)
    }

    /** Queue photos for the chosen task. They're on the phone (encrypted) before this returns, and go when there's signal. */
    fun queuePhotos(uris: List<android.net.Uri>, caption: String, category: String, lat: Double?, lon: Double?, onDone: () -> Unit) {
        val d = db ?: return
        val task = d.tasks.find { it.id == capTask } ?: return
        if (uris.isEmpty()) return
        if (d.project.uploadRules.photos.requireCaption && caption.isBlank()) {
            captureMsg = "caption"
            return
        }
        viewModelScope.launch {
            try {
                app.outbox.addPhotos(
                    uris,
                    `in`.sitepms.app.data.OutboxItem(
                        id = "", projectId = d.currentProject, kind = "photo", label = "${task.no} · ${task.name}", createdAt = "",
                        taskId = task.id, caption = caption.trim().take(200), category = category, locationId = task.locationId,
                        lat = lat, lon = lon,
                    ),
                )
                captureMsg = null
                onDone()
            } catch (e: Exception) {
                captureMsg = e.message ?: "Couldn't save that photo."
            }
        }
    }

    // ---- Site diary ----
    var diaryDraft by mutableStateOf<DiaryDraft?>(null); private set

    /** date = null: a past day (the latest one without an entry). */
    fun newDiary(date: String?) {
        val d = db ?: return
        diaryDraft = DiaryDraft.new(d, date ?: DiaryDraft.firstMissingPastDay(d))
    }
    fun editDiary(id: String) {
        val d = db ?: return
        diaryDraft = d.logs().find { it.id == id }?.let { DiaryDraft.edit(d, it) }
    }
    fun closeDiary() { diaryDraft = null }

    /** Checks the entry, then queues it (encrypted) and closes the form. It's sent straight away when there's signal. */
    fun saveDiary() {
        val d = db ?: return
        val draft = diaryDraft ?: return
        val pendingDates = app.outbox.items.value.filter { it.rejected == null }.mapNotNull { it.ref?.removePrefix("dailyLogs:") }.toSet()
        draft.problems(d, pendingDates)?.let { draft.error = it; return }
        viewModelScope.launch {
            try {
                if (draft.logId == null) {
                    app.outbox.addJson(d.currentProject, "POST", "/api/dailyLogs", draft.payload(), "Site diary · ${fmtDate(draft.date)}", "dailyLogs:${draft.date}", id = draft.clientId)
                } else {
                    app.outbox.addJson(d.currentProject, "PATCH", "/api/dailyLogs/${draft.logId}", draft.payload(), "Site diary · ${fmtDate(draft.date)} (edit)", "dailyLogs:${draft.date}")
                }
                diaryDraft = null
            } catch (e: Exception) {
                draft.error = e.message ?: "Couldn't save the entry on this phone."
            }
        }
    }

    // ---- Deliveries (goods received notes) ----
    var showDeliveries by mutableStateOf(false); private set
    var grnDraft by mutableStateOf<GrnDraft?>(null); private set

    fun openDeliveries() { closeMb(); closeLabour(); closeQc(); showDeliveries = true }
    fun closeDeliveries() { showDeliveries = false; grnDraft = null }
    fun closeGrn() { grnDraft = null }
    fun receive(poId: String) { db?.let { grnDraft = GrnDraft.open(it, poId, pendingReceived(poId)) } }

    /** Accepted quantities already queued on this phone for an order, by item: they aren't "still due" any more. */
    fun pendingReceived(poId: String): Map<String, Double> {
        val out = mutableMapOf<String, Double>()
        app.outbox.items.value.filter { it.ref == "grn:$poId" && it.rejected == null }.forEach { q ->
            runCatching {
                val lines = kotlinx.serialization.json.Json.parseToJsonElement(q.body).let { it as kotlinx.serialization.json.JsonObject }["lines"] as kotlinx.serialization.json.JsonArray
                lines.forEach { l ->
                    val o = l as kotlinx.serialization.json.JsonObject
                    val id = (o["itemId"] as kotlinx.serialization.json.JsonPrimitive).content
                    out[id] = (out[id] ?: 0.0) + ((o["qty"] as kotlinx.serialization.json.JsonPrimitive).content.toDoubleOrNull() ?: 0.0)
                }
            }
        }
        return out
    }

    /** Queue the GRN, then any challan photos for the same order. Both are encrypted on the phone until sent. */
    fun saveGrn() {
        val d = db ?: return
        val draft = grnDraft ?: return
        draft.problems(d, pendingReceived(draft.poId))?.let { draft.error = it; return }
        val po = d.purchaseOrders.find { it.id == draft.poId } ?: return
        val vendor = d.vendors.find { it.id == po.vendorId }?.name.orEmpty()
        viewModelScope.launch {
            try {
                app.outbox.addJson(d.currentProject, "POST", "/api/purchaseOrders/${po.id}/receive", draft.payload(), "GRN · ${po.no} · $vendor · challan ${draft.challanNo.trim()}", "grn:${po.id}", id = draft.clientId)
                if (draft.photos.isNotEmpty()) {
                    val cats = d.project.uploadRules.photos.categories
                    app.outbox.addPhotos(
                        draft.photos.toList(),
                        `in`.sitepms.app.data.OutboxItem(
                            id = "", projectId = d.currentProject, kind = "photo", label = "${po.no} · challan ${draft.challanNo.trim()}", createdAt = "",
                            refType = "purchaseOrders", taskId = po.id, caption = "Challan ${draft.challanNo.trim()}",
                            category = if ("Delivery" in cats) "Delivery" else cats.firstOrNull() ?: "",
                        ),
                    )
                    // Camera shots were temporary files; they're encrypted in the outbox now.
                    draft.photos.filter { it.scheme == "file" }.forEach { u -> u.path?.let { java.io.File(it).delete() } }
                }
                grnDraft = null
            } catch (e: Exception) {
                draft.error = e.message ?: "Couldn't save the delivery on this phone."
            }
        }
    }

    // ---- Measurement book ----
    var showMb by mutableStateOf(false); private set
    var mbSubcontract by mutableStateOf<String?>(null); private set
    var mbDraft by mutableStateOf<MeasurementDraft?>(null); private set

    fun openMb() { showDeliveries = false; closeLabour(); closeQc(); showMb = true }
    fun closeMb() { showMb = false; mbSubcontract = null; mbDraft = null }
    fun openSubcontract(id: String?) { mbSubcontract = id }
    fun closeMeasurement() { mbDraft = null }

    /** Starts on the BOQ item and location this person used last on this subcontract: measurements usually come in runs. */
    fun newMeasurement(scId: String) {
        val d = db ?: return
        val sc = d.subcontracts.find { it.id == scId } ?: return
        val last = d.measurements.filter { it.subcontractId == scId && it.measuredBy == user?.id }.maxByOrNull { it.date }
        val code = store.pref("mbBoq:$scId")?.takeIf { c -> sc.boq.any { it.code == c } } ?: last?.boqCode ?: sc.boq.firstOrNull()?.code ?: return
        mbDraft = MeasurementDraft(scId, code, location = last?.location ?: "")
    }

    /** Quantities this phone has queued for a subcontract, by BOQ code. */
    fun pendingMeasured(scId: String): Map<String, Double> {
        val out = mutableMapOf<String, Double>()
        app.outbox.items.value.filter { it.ref == "mb:$scId" && it.rejected == null }.forEach { q ->
            runCatching {
                val o = kotlinx.serialization.json.Json.parseToJsonElement(q.body) as kotlinx.serialization.json.JsonObject
                val code = (o["boqCode"] as kotlinx.serialization.json.JsonPrimitive).content
                val dims = listOf("nos", "length", "breadth", "depth").mapNotNull { (o[it] as? kotlinx.serialization.json.JsonPrimitive)?.content?.toDoubleOrNull() }
                val deduct = (o["deduct"] as? kotlinx.serialization.json.JsonPrimitive)?.content == "true"
                val qty = if (dims.isEmpty()) 0.0 else dims.fold(1.0) { a, b -> a * b }
                out[code] = (out[code] ?: 0.0) + if (deduct) -qty else qty
            }
        }
        return out
    }

    fun saveMeasurement() = saveMeasurement(next = false)
    fun saveMeasurementAndNext() = saveMeasurement(next = true)

    /** Queue the measurement. "Add & next" keeps the BOQ item, date and location and clears the dimensions. */
    private fun saveMeasurement(next: Boolean) {
        val d = db ?: return
        val draft = mbDraft ?: return
        draft.problems(d)?.let { draft.error = it; return }
        val sc = d.subcontracts.find { it.id == draft.subcontractId } ?: return
        val unit = sc.boq.find { it.code == draft.boqCode }?.unit.orEmpty()
        viewModelScope.launch {
            try {
                app.outbox.addJson(
                    d.currentProject, "POST", "/api/measurements", draft.payload(),
                    "MB · ${sc.no} · ${draft.boqCode} · ${draft.location.trim()} · ${draft.qty().fmt()} $unit", "mb:${sc.id}", id = draft.clientId,
                )
                store.setPref("mbBoq:${sc.id}", draft.boqCode)
                mbDraft = if (next) MeasurementDraft(sc.id, draft.boqCode, draft.location, draft.date) else null
            } catch (e: Exception) {
                draft.error = e.message ?: "Couldn't save the measurement on this phone."
            }
        }
    }

    // ---- Labour contractors: advances (kharchi) ----
    var showLabour by mutableStateOf(false); private set
    var lcOpen by mutableStateOf<String?>(null); private set
    var advanceDraft by mutableStateOf<AdvanceDraft?>(null); private set

    fun openLabour() { closeDeliveries(); closeMb(); closeQc(); showLabour = true }
    fun closeLabour() { showLabour = false; lcOpen = null; advanceDraft = null }
    fun openContractor(id: String?) { lcOpen = id }
    fun newAdvance(contractorId: String) { advanceDraft = AdvanceDraft(contractorId) }
    fun closeAdvance() { advanceDraft = null }

    /** Advances queued on this phone, so a contractor's position already allows for them. */
    fun queuedAdvances(contractorId: String): List<`in`.sitepms.app.data.LabourPayment> =
        app.outbox.items.value.filter { it.ref == "lp:$contractorId" && it.rejected == null }.mapNotNull { q ->
            runCatching { `in`.sitepms.app.data.modelJson.decodeFromString(`in`.sitepms.app.data.LabourPayment.serializer(), q.body).copy(id = q.id, type = "advance") }.getOrNull()
        }

    fun saveAdvance() {
        val d = db ?: return
        val draft = advanceDraft ?: return
        draft.problems()?.let { draft.error = it; return }
        val c = d.labourContractors.find { it.id == draft.contractorId } ?: return
        viewModelScope.launch {
            try {
                app.outbox.addJson(
                    d.currentProject, "POST", "/api/labourPayments", draft.payload(),
                    "Advance · ${c.name} · ${money(d, draft.amount.toDouble())} · ${draft.method.uppercase()}", "lp:${c.id}", id = draft.clientId,
                )
                advanceDraft = null
            } catch (e: Exception) {
                draft.error = e.message ?: "Couldn't save the advance on this phone."
            }
        }
    }

    // ---- Quality checks ----
    var showQc by mutableStateOf(false); private set
    var qcTask by mutableStateOf<String?>(null); private set
    var qcDraft by mutableStateOf<QcDraft?>(null); private set

    fun openQc() { closeDeliveries(); closeMb(); closeLabour(); showQc = true }
    fun closeQc() { showQc = false; qcTask = null; qcDraft = null }
    fun openQcTask(id: String?) { qcTask = id; qcDraft = id?.let { QcDraft(it) } }

    /** A task's QC position, counting entries queued on this phone as already made. */
    fun qcOf(task: `in`.sitepms.app.data.Task): `in`.sitepms.app.data.QcState {
        val d = db ?: return `in`.sitepms.app.data.qcState(task, emptyList())
        val saved = d.inspections.filter { it.taskId == task.id }
        val queued = app.outbox.items.value.filter { it.ref == "qc:${task.id}" && it.rejected == null }.mapNotNull { q ->
            runCatching { `in`.sitepms.app.data.modelJson.decodeFromString(`in`.sitepms.app.data.Inspection.serializer(), q.body).copy(id = q.id, taskId = task.id, by = user?.id) }.getOrNull()
        }
        return `in`.sitepms.app.data.qcState(task, saved + queued)
    }

    fun saveQc(q: `in`.sitepms.app.data.QcState) {
        val d = db ?: return
        val draft = qcDraft ?: return
        draft.problems(q)?.let { draft.error = it; return }
        val t = d.tasks.find { it.id == draft.taskId } ?: return
        val what = if (draft.kind(q) == "repair") "repair" else (if (q.next == "recheck") "re-check " else "") + (draft.result ?: "")
        viewModelScope.launch {
            try {
                app.outbox.addJson(d.currentProject, "POST", "/api/tasks/${t.id}/qc", draft.payload(q), "QC · ${t.no} · $what", "qc:${t.id}", id = draft.clientId)
                qcDraft = QcDraft(t.id) // ready for the next step
            } catch (e: Exception) {
                draft.error = e.message ?: "Couldn't save the entry on this phone."
            }
        }
    }

    private fun loadCachedPlan(projectId: String) {
        plan = store.loadCache("$projectId-plan")?.let { runCatching { api.parsePlan(it) }.getOrNull() } ?: `in`.sitepms.app.data.PlanResponse()
    }

    // ---- My day: action items and notifications ----
    /** Action items ticked off on this phone that haven't reached the server yet: they're shown as done. */
    fun queuedDone(): Set<String> = app.outbox.items.value.filter { it.rejected == null }.mapNotNull { it.ref?.removePrefix("actionDone:")?.takeIf { r -> r != it.ref } }.toSet()

    fun markActionDone(a: `in`.sitepms.app.data.ActionItem) {
        val d = db ?: return
        viewModelScope.launch {
            runCatching {
                app.outbox.addJson(d.currentProject, "PATCH", "/api/actions/${a.id}", """{"status":"done","_orig":{"status":"open"}}""", "Done · ${a.no} · ${a.title}", "actionDone:${a.id}")
            }.onFailure { error = it.message }
        }
    }

    val notesReadQueued get() = app.outbox.items.value.any { it.ref == "notesRead" && it.rejected == null }

    fun markNotesRead() {
        val d = db ?: return
        viewModelScope.launch {
            runCatching { app.outbox.addJson(d.currentProject, "POST", "/api/notifications/read", """{"all":true}""", "Notifications read", "notesRead") }.onFailure { error = it.message }
        }
    }

    fun discardQueued(id: String) = app.outbox.discard(id)
    private val thumbs = android.util.LruCache<String, android.graphics.Bitmap>(24)

    /** A small decoded copy of a server photo; retried a few times, since site connections drop. */
    suspend fun thumbnail(file: String): android.graphics.Bitmap? {
        thumbs.get(file)?.let { return it }
        repeat(3) { attempt ->
            try {
                val bytes = api.file(file)
                val bmp = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, android.graphics.BitmapFactory.Options().apply { inSampleSize = 4 })
                if (bmp != null) { thumbs.put(file, bmp); return bmp }
                android.util.Log.w("pms", "thumbnail $file: ${bytes.size} bytes didn't decode")
            } catch (e: Exception) {
                android.util.Log.w("pms", "thumbnail $file: ${e.message}")
            }
            kotlinx.coroutines.delay(1500L * (attempt + 1))
        }
        return null
    }

    fun signOut() {
        viewModelScope.launch {
            app.outbox.clearAll()
            api.signOut()
            user = null
            db = null
            screen = Screen.SignIn
        }
    }

    private fun forceSignOut(reason: String?) {
        store.clear()
        user = null
        db = null
        error = reason
        screen = Screen.SignIn
    }
}
