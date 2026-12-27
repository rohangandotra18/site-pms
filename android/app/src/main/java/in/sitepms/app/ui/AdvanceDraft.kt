package `in`.sitepms.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.util.UUID

/** An advance (kharchi) being recorded. The app only records it; the money is paid by hand, UPI or bank. */
class AdvanceDraft(val contractorId: String) {
    var date by mutableStateOf(LocalDate.now().toString())
    var amount by mutableStateOf("")
    var method by mutableStateOf("cash")
    var reference by mutableStateOf("")
    var note by mutableStateOf("")
    var error by mutableStateOf<String?>(null)
    val clientId: String = UUID.randomUUID().toString()

    fun problems(): String? {
        if (LocalDate.parse(date).isAfter(LocalDate.now())) return "An advance can't be dated in the future."
        val a = amount.toDoubleOrNull() ?: return "Enter the amount."
        if (a < 1) return "The amount must be at least 1."
        return null
    }

    fun payload(): String = buildJsonObject {
        put("clientId", clientId)
        put("contractorId", contractorId)
        put("date", date)
        put("amount", amount.toDouble())
        put("method", method)
        put("reference", reference.trim())
        put("note", note.trim())
    }.toString()
}
