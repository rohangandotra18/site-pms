package `in`.sitepms.app.ui

import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import `in`.sitepms.app.data.Db
import `in`.sitepms.app.data.PoLine
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.util.UUID

data class GrnRow(val accepted: String = "", val rejected: String = "", val reason: String = "")

/** A goods received note being written. Accepted goes into stock; rejected (short, damaged, wrong grade) doesn't. */
class GrnDraft(val poId: String) {
    var challanNo by mutableStateOf("")
    var challanDate by mutableStateOf(LocalDate.now().toString())
    var vehicleNo by mutableStateOf("")
    var ewayBill by mutableStateOf("")
    var note by mutableStateOf("")
    val lines = mutableStateMapOf<String, GrnRow>()
    val photos = mutableStateListOf<Uri>()
    var error by mutableStateOf<String?>(null)
    /** Sent as clientId, so a resend after a lost answer is recorded once (and stock isn't added twice). */
    val clientId: String = UUID.randomUUID().toString()

    /** Still due on a line, less what this phone has already queued against it. */
    fun remaining(l: PoLine, pending: Map<String, Double>) = Math.round((l.qty - l.receivedQty - (pending[l.itemId] ?: 0.0)) * 1000) / 1000.0

    /** The server's checks, run first so a mistake shows now rather than after the delivery has queued. */
    fun problems(db: Db, pending: Map<String, Double>): String? {
        val po = db.purchaseOrders.find { it.id == poId } ?: return "That order no longer exists."
        if (!po.open) return "${po.no} is ${po.status.replace('_', ' ')} — only placed orders can be received."
        if (challanNo.isBlank()) return "Enter the challan / invoice number."
        val v = vehicleNo.replace(Regex("[\\s-]+"), "")
        if (v.isBlank()) return "Vehicle number is required (e.g. MH12AB1234). Write HAND for hand delivery."
        if (v != "HAND" && !VEHICLE.matches(v)) return "$vehicleNo doesn't look like an Indian vehicle number (e.g. MH12AB1234 or 22BH1234AB)."
        var any = false
        for (l in po.lines) {
            val r = lines[l.itemId] ?: continue
            val acc = r.accepted.toDoubleOrNull() ?: 0.0
            val rej = r.rejected.toDoubleOrNull() ?: 0.0
            val name = db.items.find { it.id == l.itemId }?.name ?: "that item"
            if (acc > remaining(l, pending) + 1e-9) return "Only ${remaining(l, pending).fmt()} left to receive for $name."
            if (acc > 0 || rej > 0) any = true
        }
        if (!any) return "Enter an accepted or rejected quantity for at least one line."
        return null
    }

    fun payload(): String = buildJsonObject {
        put("clientId", clientId)
        put("challanNo", challanNo.trim())
        put("challanDate", challanDate)
        put("vehicleNo", vehicleNo.trim())
        put("ewayBill", ewayBill)
        put("note", note.trim())
        put("lines", buildJsonArray {
            lines.forEach { (itemId, r) ->
                add(buildJsonObject {
                    put("itemId", itemId)
                    put("qty", r.accepted.toDoubleOrNull() ?: 0.0)
                    put("rejected", r.rejected.toDoubleOrNull() ?: 0.0)
                    put("reason", r.reason.trim())
                })
            }
        })
    }.toString()

    companion object {
        // The server's rule: state code + district + series + number, or the BH (Bharat) series.
        val VEHICLE = Regex("^(\\d{2}BH\\d{4}[A-Z]{1,2}|[A-Z]{2}\\d{1,2}[A-Z]{0,3}\\d{1,4})$")

        /** Starts with everything still due as accepted, like the website. */
        fun open(db: Db, poId: String, pending: Map<String, Double>): GrnDraft = GrnDraft(poId).apply {
            db.purchaseOrders.find { it.id == poId }?.lines?.forEach { l ->
                val left = remaining(l, pending)
                if (left > 1e-9) lines[l.itemId] = GrnRow(accepted = left.fmt())
            }
        }
    }
}
