package `in`.sitepms.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import `in`.sitepms.app.data.QcState
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.util.UUID

/** The next QC step for a task being recorded: an inspection / re-check (pass or fail), or the repair. */
class QcDraft(val taskId: String) {
    var result by mutableStateOf<String?>(null)
    var date by mutableStateOf(LocalDate.now().toString())
    var notes by mutableStateOf("")
    var error by mutableStateOf<String?>(null)
    val clientId: String = UUID.randomUUID().toString()

    /** The server's checks, so a mistake shows now rather than after the entry has queued. */
    fun problems(q: QcState): String? {
        val next = q.next ?: return "This task has already passed QC."
        if (LocalDate.parse(date).isAfter(LocalDate.now())) return "The date can't be in the future."
        if (date < q.lastDate) return "The date can't be before ${fmtDate(q.lastDate)}, when the previous step happened."
        if (next != "repair") {
            if (result == null) return "Choose Pass or Fail."
            if (result == "fail" && notes.trim().length < 3) return "Say what needs to be fixed."
        }
        return null
    }

    fun kind(q: QcState) = if (q.next == "repair") "repair" else "inspection"

    fun payload(q: QcState): String = buildJsonObject {
        put("clientId", clientId)
        put("kind", kind(q))
        if (kind(q) == "inspection") put("result", result) else put("result", JsonNull)
        put("date", date)
        put("notes", notes.trim())
    }.toString()
}
