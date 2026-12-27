package `in`.sitepms.app.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import `in`.sitepms.app.data.Db
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.util.UUID

/** One line of the measurement book being written. Quantity = nos × L × B × D, blanks counting as 1. */
class MeasurementDraft(val subcontractId: String, boqCode: String, location: String = "", date: String = LocalDate.now().toString()) {
    var boqCode by mutableStateOf(boqCode)
    var date by mutableStateOf(date)
    var location by mutableStateOf(location)
    var nos by mutableStateOf("")
    var length by mutableStateOf("")
    var breadth by mutableStateOf("")
    var depth by mutableStateOf("")
    var deduct by mutableStateOf(false)
    var note by mutableStateOf("")
    var error by mutableStateOf<String?>(null)
    val clientId: String = UUID.randomUUID().toString()

    /** Same rule as the server (mbQty): multiply the dimensions given; a deduction is negative. */
    fun qty(): Double {
        val dims = listOf(nos, length, breadth, depth).filter { it.isNotBlank() }.map { it.toDoubleOrNull() ?: 0.0 }
        val q = if (dims.isEmpty()) 0.0 else dims.fold(1.0) { a, b -> a * b }
        return round3(if (deduct) -q else q)
    }

    fun problems(db: Db): String? {
        val sc = db.subcontracts.find { it.id == subcontractId } ?: return "That subcontract no longer exists."
        if (sc.boq.none { it.code == boqCode }) return "${sc.no} has no BOQ item $boqCode."
        if (LocalDate.parse(date).isAfter(LocalDate.now())) return "A measurement can't be dated in the future."
        if (location.isBlank()) return "Enter the location (e.g. 2nd floor, grid A–C)."
        if (listOf(nos, length, breadth, depth).any { it.isNotBlank() && it.toDoubleOrNull() == null }) return "Dimensions must be numbers."
        if (qty() == 0.0) return "Enter at least one dimension (nos, length, breadth or depth)."
        return null
    }

    fun payload(): String = buildJsonObject {
        put("clientId", clientId)
        put("subcontractId", subcontractId)
        put("boqCode", boqCode)
        put("date", date)
        put("location", location.trim())
        for ((k, v) in listOf("nos" to nos, "length" to length, "breadth" to breadth, "depth" to depth)) {
            put(k, v.toDoubleOrNull()?.let { JsonPrimitive(it) } ?: JsonPrimitive(""))
        }
        put("deduct", deduct)
        put("note", note.trim())
    }.toString()
}
