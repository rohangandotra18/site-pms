package `in`.sitepms.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import `in`.sitepms.app.data.DailyLog
import `in`.sitepms.app.data.Db
import `in`.sitepms.app.data.Forecast
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.util.UUID

data class AttRow(val hours: String = "", val taskId: String? = null)
data class HeadRow(val key: String? = null, val count: String = "", val taskId: String? = null, val uid: String = UUID.randomUUID().toString())
data class MatRow(val itemId: String? = null, val qty: String = "", val taskId: String? = null, val uid: String = UUID.randomUUID().toString())

/** The diary form while it's open: an existing entry, or a new one with the same starting values as the website. */
class DiaryDraft(val logId: String?, date: String, private val raw: JsonObject?) {
    var date by mutableStateOf(date)
    var condition by mutableStateOf("clear")
    var tempMax by mutableStateOf("")
    var tempMin by mutableStateOf("")
    var rainMm by mutableStateOf("")
    var windKmh by mutableStateOf("")
    var hoursLost by mutableStateOf("0")
    var notes by mutableStateOf("")
    val attendance = mutableStateMapOf<String, AttRow>()
    val heads = mutableStateListOf<HeadRow>()
    val mats = mutableStateListOf<MatRow>()
    val progress = mutableStateMapOf<String, String>()
    var headsCopiedFrom by mutableStateOf<String?>(null)
    var error by mutableStateOf<String?>(null)
    /** For a new entry: sent as clientId, so a resend after a lost answer is stored once. */
    val clientId: String = UUID.randomUUID().toString()

    fun fillFromForecast(f: Forecast) {
        condition = when {
            f.rainMm > 10 -> "heavy_rain"
            f.rainMm > 1 -> "rain"
            (f.tMin ?: 99.0) <= 0 -> "frost"
            f.windMax >= 45 -> "wind"
            f.code <= 1 -> "clear"
            else -> "cloudy"
        }
        tempMax = f.tMax?.fmt() ?: ""
        tempMin = f.tMin?.fmt() ?: ""
        rainMm = f.rainMm.fmt()
        windKmh = f.windMax.fmt()
    }

    private fun numOrNull(s: String): JsonElement = s.toDoubleOrNull()?.let { JsonPrimitive(it) } ?: JsonNull

    /** Checks the server would make anyway, so mistakes show now rather than after the entry has queued. */
    fun problems(db: Db, pendingDates: Set<String>): String? {
        val d = runCatching { LocalDate.parse(date) }.getOrNull() ?: return "Choose a date."
        if (d.isAfter(LocalDate.now())) return "You can't write the diary for a future date."
        if (logId == null && (db.logs().any { it.date == date } || date in pendingDates)) return "There is already a diary entry for ${fmtDate(date)}. Open it and edit it instead."
        if (attendance.values.any { (it.hours.toDoubleOrNull() ?: 0.0) > 24 }) return "Hours can't be more than 24."
        if ((hoursLost.toDoubleOrNull() ?: 0.0) > 24) return "Hours lost can't be more than 24."
        if (progress.values.any { (it.toIntOrNull() ?: 0) > 100 }) return "Progress is a percentage: 0 to 100."
        if (heads.any { it.key == null && (it.count.toIntOrNull() ?: 0) > 0 }) return "Choose the contractor and category for each headcount line."
        if (mats.any { it.itemId == null && (it.qty.toDoubleOrNull() ?: 0.0) > 0 }) return "Choose the material for each material line."
        return null
    }

    /** The same body the website sends. Edits also carry `_orig` (the values as they were opened) for clash checks. */
    fun payload(): String {
        val body = buildJsonObject {
            put("date", date)
            put("hoursLost", numOrNull(hoursLost.ifBlank { "0" }))
            put("notes", notes.trim())
            put("weather", buildJsonObject {
                put("condition", condition)
                put("tempMax", numOrNull(tempMax)); put("tempMin", numOrNull(tempMin))
                put("rainMm", numOrNull(rainMm)); put("windKmh", numOrNull(windKmh))
            })
            put("attendance", buildJsonArray {
                attendance.filter { (it.value.hours.toDoubleOrNull() ?: 0.0) > 0 }.forEach { (wid, a) ->
                    add(buildJsonObject { put("workerId", wid); put("hours", a.hours.toDouble()); put("taskId", a.taskId ?: "") })
                }
            })
            put("headcount", buildJsonArray {
                heads.filter { it.key != null && (it.count.toIntOrNull() ?: 0) > 0 }.forEach { h ->
                    val k = h.key!!
                    add(buildJsonObject { put("contractorId", k.substringBefore('|')); put("category", k.substringAfter('|')); put("count", h.count.toInt()); put("taskId", h.taskId ?: "") })
                }
            })
            put("materials", buildJsonArray {
                mats.filter { it.itemId != null && (it.qty.toDoubleOrNull() ?: 0.0) > 0 }.forEach { m ->
                    add(buildJsonObject { put("itemId", m.itemId); put("qty", m.qty.toDouble()); put("taskId", m.taskId ?: "") })
                }
            })
            put("progress", buildJsonArray {
                progress.filter { it.value.isNotBlank() }.forEach { (tid, p) -> add(buildJsonObject { put("taskId", tid); put("progress", p.toInt()) }) }
            })
        }
        val full = if (raw == null) JsonObject(body + ("clientId" to JsonPrimitive(clientId)))
        else JsonObject(body + ("_orig" to JsonObject(body.keys.associateWith { raw[it] ?: JsonNull })))
        return full.toString()
    }

    companion object {
        fun edit(db: Db, log: DailyLog): DiaryDraft = DiaryDraft(log.id, log.date, db.dailyLogs.find { (it["id"] as? JsonPrimitive)?.content == log.id }).apply {
            condition = log.weather.condition
            tempMax = log.weather.tempMax?.fmt() ?: ""
            tempMin = log.weather.tempMin?.fmt() ?: ""
            rainMm = log.weather.rainMm.fmt()
            windKmh = log.weather.windKmh.fmt()
            hoursLost = log.hoursLost.fmt()
            notes = log.notes
            log.attendance.forEach { attendance[it.workerId] = AttRow(it.hours.fmt(), it.taskId?.ifBlank { null }) }
            log.headcount.forEach { heads.add(HeadRow("${it.contractorId}|${it.category}", it.count.toString(), it.taskId?.ifBlank { null })) }
            log.materials.forEach { mats.add(MatRow(it.itemId, it.qty.fmt(), it.taskId?.ifBlank { null })) }
            log.progress.forEach { progress[it.taskId] = it.progress.toString() }
        }

        /** A new day: people on running work orders and active site staff at 8 h; headcount copied from the last entry. */
        fun new(db: Db, date: String): DiaryDraft = DiaryDraft(null, date, null).apply {
            db.workOrders.filter { it.status == "in_progress" }.forEach { wo ->
                wo.assigneeIds.forEach { wid -> if (wid !in attendance) attendance[wid] = AttRow("8", wo.taskId) }
            }
            db.workers.filter { it.crew == "Site staff" && it.status == "active" }.forEach { if (it.id !in attendance) attendance[it.id] = AttRow("8") }
            val active = db.labourContractors.filter { it.status == "active" }.map { it.id }.toSet()
            val last = db.logs().filter { it.date < date }.maxByOrNull { it.date }
            last?.headcount?.filter { it.contractorId in active }?.forEach { heads.add(HeadRow("${it.contractorId}|${it.category}", it.count.toString(), it.taskId?.ifBlank { null })) }
            if (heads.isNotEmpty()) headsCopiedFrom = last?.date
            db.weather?.daily?.find { it.date == date }?.let { fillFromForecast(it) }
        }

        /** Back-dating starts on the latest past day that has no entry yet. */
        fun firstMissingPastDay(db: Db): String {
            val have = db.logs().map { it.date }.toSet()
            var d = LocalDate.now().minusDays(1)
            repeat(60) { if (d.toString() in have) d = d.minusDays(1) }
            return d.toString()
        }
    }
}
