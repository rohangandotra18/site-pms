package `in`.sitepms.app.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.ReportProblem
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import `in`.sitepms.app.R
import `in`.sitepms.app.data.Db
import `in`.sitepms.app.data.Photo
import java.io.File

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CaptureScreen(vm: AppViewModel, db: Db) {
    val ctx = LocalContext.current
    if (!db.canPhotoTasks(vm.user?.id)) {
        return Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(stringResource(R.string.cap_not_allowed), style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.cap_not_allowed_hint))
        }
    }
    val rules = db.project.uploadRules.photos
    val queue by vm.queue.collectAsState()
    var caption by rememberSaveable { mutableStateOf("") }
    var category by rememberSaveable { mutableStateOf(if ("Progress" in rules.categories) "Progress" else rules.categories.firstOrNull() ?: "Progress") }
    var cameraFile by rememberSaveable { mutableStateOf<String?>(null) }

    val byPhase = db.tasks.groupBy { it.phaseId }
    val phases = db.phases.sortedBy { it.order }.filter { byPhase[it.id]?.isNotEmpty() == true }
    val task = db.tasks.find { it.id == vm.capTask }
    val phaseId = task?.phaseId ?: vm.capPhase?.takeIf { p -> phases.any { it.id == p } }
    val inPhase = byPhase[phaseId].orEmpty()
    val floorIds = inPhase.mapNotNull { it.locationId }.toSet()
    val floors = db.locations.filter { it.id in floorIds }.sortedWith(compareBy({ it.block ?: "" }, { it.order }))
    val floor = task?.locationId ?: vm.capFloor?.takeIf { f -> floors.any { it.id == f } }
    val choices = inPhase.filter { floor == null || it.locationId == floor }

    fun send(uris: List<Uri>, cleanup: () -> Unit = {}) {
        val loc = if (vm.addGps) lastLocation(ctx) else null
        vm.queuePhotos(uris, caption, category, loc?.latitude, loc?.longitude) {
            caption = ""
            cleanup()
        }
    }

    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val f = cameraFile?.let(::File)
        if (ok && f != null && f.length() > 0) send(listOf(Uri.fromFile(f))) { f.delete() } else f?.delete()
        cameraFile = null
    }
    val pickPhotos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(20)) { uris -> send(uris) }
    val askLocation = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        vm.setGps(granted.values.any { it })
    }

    val mine = db.photos.filter { it.uploadedBy == vm.user?.id }.sortedByDescending { it.at }.take(12)
    val taskNo = db.tasks.associate { it.id to it.no }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Text(stringResource(R.string.cap_intro), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        item {
            Picker(
                stringResource(R.string.division), phaseId,
                phases.map { Option(it.id, "${it.code} · ${it.name}") }, onPick = vm::pickPhase,
            )
        }
        if (floors.isNotEmpty()) item {
            Picker(
                stringResource(R.string.floor), floor,
                listOf(Option(null, stringResource(R.string.all_floors))) + floors.map { Option(it.id, it.label) }, onPick = vm::pickFloor,
            )
        }
        item {
            val groups = listOf(
                R.string.running to choices.filter { it.status == "in_progress" },
                R.string.coming_up to choices.filter { it.status != "in_progress" && it.status != "done" },
                R.string.done to choices.filter { it.status == "done" },
            )
            val options = buildList {
                for ((label, list) in groups) if (list.isNotEmpty()) {
                    add(Option(null, stringResource(label), header = true))
                    list.forEach { add(Option(it.id, "${it.no} · ${it.name}")) }
                }
            }
            Picker(
                stringResource(R.string.task), task?.id, options, onPick = vm::pickTask, enabled = phaseId != null,
                placeholder = stringResource(if (phaseId == null) R.string.choose_division_first else R.string.choose),
            )
        }
        item { Picker(stringResource(R.string.category), category, rules.categories.map { Option(it, it) }, onPick = { category = it ?: category }) }
        item {
            OutlinedTextField(
                value = caption, onValueChange = { caption = it.take(200) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                label = { Text(stringResource(if (rules.requireCaption) R.string.caption_required else R.string.caption_optional)) },
                placeholder = { Text(stringResource(R.string.caption_example)) },
                isError = vm.captureMsg == "caption",
            )
        }
        item {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).toggleable(value = vm.addGps, role = Role.Checkbox, onValueChange = { on ->
                    if (!on) vm.setGps(false)
                    else if (hasLocationPermission(ctx)) vm.setGps(true)
                    else askLocation.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                }),
            ) {
                Checkbox(checked = vm.addGps, onCheckedChange = null)
                Text(stringResource(R.string.add_location))
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(
                    enabled = task != null, modifier = Modifier.weight(1f).height(64.dp),
                    onClick = {
                        val dir = File(ctx.cacheDir, "camera").apply { mkdirs() }
                        val f = File.createTempFile("cap-", ".jpg", dir)
                        cameraFile = f.path
                        takePicture.launch(FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", f))
                    },
                ) { Icon(Icons.Filled.CameraAlt, null); Spacer(Modifier.size(8.dp)); Text(stringResource(R.string.take_photo)) }
                OutlinedButton(
                    enabled = task != null, modifier = Modifier.weight(1f).height(64.dp),
                    onClick = { pickPhotos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                ) { Icon(Icons.Filled.PhotoLibrary, null); Spacer(Modifier.size(8.dp)); Text(stringResource(R.string.from_gallery)) }
            }
        }
        item {
            val msg = vm.captureMsg
            Text(
                when {
                    msg == "caption" -> stringResource(R.string.caption_needed)
                    msg != null -> msg
                    task != null -> stringResource(R.string.adding_to, "${task.no} · ${task.name}")
                    else -> stringResource(R.string.choose_task_first)
                },
                style = MaterialTheme.typography.bodySmall,
                color = if (msg != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        val waiting = queue.filter { it.rejected == null }
        if (waiting.isNotEmpty()) item {
            ListItem(
                leadingContent = { Icon(Icons.Filled.CloudUpload, null) },
                headlineContent = { Text(stringResource(R.string.to_send, waiting.size)) },
                supportingContent = { Text(stringResource(R.string.to_send_hint)) },
                modifier = Modifier.clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.secondaryContainer),
            )
        }
        items(queue.filter { it.rejected != null }, key = { it.id }) { q ->
            ListItem(
                leadingContent = { Icon(Icons.Filled.ReportProblem, null, tint = MaterialTheme.colorScheme.error) },
                headlineContent = { Text(stringResource(R.string.not_accepted, q.label)) },
                supportingContent = { Text(q.rejected!!) },
                trailingContent = { TextButton(onClick = { vm.discardQueued(q.id) }) { Text(stringResource(R.string.discard)) } },
            )
        }
        item { Text(stringResource(R.string.recent_photos), style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 8.dp)) }
        if (mine.isEmpty()) item { Text(stringResource(R.string.none_yet), color = MaterialTheme.colorScheme.onSurfaceVariant) }
        items(mine.chunked(3)) { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { p -> Thumb(vm, p, taskNo[p.refId] ?: "", Modifier.weight(1f)) }
                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@Composable
private fun Thumb(vm: AppViewModel, p: Photo, label: String, modifier: Modifier) {
    val bmp by produceState<android.graphics.Bitmap?>(null, p.file) { value = vm.thumbnail(p.file) }
    Column(modifier) {
        Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(8.dp)).background(MaterialTheme.colorScheme.surfaceVariant)) {
            bmp?.let { Image(it.asImageBitmap(), p.caption.ifBlank { null }, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
        }
        Text("$label · ${p.at.take(10)}", style = MaterialTheme.typography.labelSmall, maxLines = 1)
    }
}

data class Option(val id: String?, val label: String, val header: Boolean = false)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Picker(label: String, selected: String?, options: List<Option>, onPick: (String?) -> Unit, enabled: Boolean = true, placeholder: String? = null) {
    var open by remember { mutableStateOf(false) }
    val current = options.find { !it.header && it.id == selected }?.label ?: placeholder ?: stringResource(R.string.choose)
    ExposedDropdownMenuBox(expanded = open && enabled, onExpandedChange = { if (enabled) open = it }) {
        OutlinedTextField(
            value = current, onValueChange = {}, readOnly = true, enabled = enabled, singleLine = true,
            label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = open) },
            modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable, enabled),
        )
        ExposedDropdownMenu(expanded = open && enabled, onDismissRequest = { open = false }) {
            options.forEach { o ->
                if (o.header) {
                    Text(o.label, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                } else {
                    DropdownMenuItem(text = { Text(o.label) }, onClick = { open = false; onPick(o.id) })
                }
            }
        }
    }
}

private fun hasLocationPermission(ctx: Context) =
    ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

/** The phone's most recent position fix (within 10 minutes), or null. */
@SuppressLint("MissingPermission")
private fun lastLocation(ctx: Context): Location? {
    if (!hasLocationPermission(ctx)) return null
    val lm = ctx.getSystemService(LocationManager::class.java) ?: return null
    return lm.getProviders(true).mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }
        .filter { System.currentTimeMillis() - it.time < 10 * 60_000 }
        .maxByOrNull { it.time }
}
