package com.kolnoa.app.ui.screens

import androidx.compose.ui.draw.shadow
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.kolnoa.app.data.J
import com.kolnoa.app.data.Store
import com.kolnoa.app.data.bool
import com.kolnoa.app.data.str
import com.kolnoa.app.ui.*
import kotlinx.coroutines.launch

val AVATARS = listOf("🙂", "😎", "🦊", "🐼", "🦁", "🐸", "🐙", "🦄", "🐱", "🐶", "👾", "🎬", "⚽", "🌸", "🚀", "🍿")
val COLORS = listOf("#8B5CF6", "#EC4899", "#F59E0B", "#10B981", "#3B82F6", "#EF4444", "#14B8A6", "#6366F1")
fun parseColor(s: String?) = runCatching { Color(android.graphics.Color.parseColor(s ?: "#8B5CF6")) }.getOrDefault(K.accent)

/** "Who's watching?" — Netflix-style profiles, each with its own library, settings and channel lists. */
@Composable
fun ProfilesScreen() {
    val st by Store.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var pinFor by remember { mutableStateOf<J?>(null) }
    var editing by remember { mutableStateOf<J?>(null) } // NEW for a new profile
    var manage by remember { mutableStateOf(false) }
    val first = remember { FocusRequester() }
    val big = if (com.kolnoa.app.ui.LocalTv.current) 120.dp else 88.dp
    LaunchedEffect(st.profiles.size) { if (st.profiles.isEmpty()) editing = NEW else runCatching { first.requestFocus() } }

    Column(Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Text(if (manage) "Manage profiles" else "Who's watching?", fontSize = if (big > 100.dp) 34.sp else 26.sp, color = K.text)
        Spacer(Modifier.height(32.dp))
        // Wraps instead of scrolling sideways: every profile is visible on a phone too.
        FlowRow(
            Modifier.padding(16.dp).widthIn(max = 1100.dp),
            horizontalArrangement = Arrangement.spacedBy(if (big > 100.dp) 28.dp else 22.dp, Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(22.dp),
        ) {
            st.profiles.forEach { p ->
                key(p.str("id")) {
                    ProfileTile(p, big, if (p == st.profiles.first()) Modifier.focusRequester(first) else Modifier, manage) {
                        if (manage) editing = p else if (p.bool("hasPin")) pinFor = p else scope.launch { Store.selectProfile(p.str("id")!!) }
                    }
                }
            }
            run {
                val i = rememberInteraction()
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.clickable(interactionSource = i, indication = null) { editing = NEW }) {
                    Box(Modifier.size(big).focusRing(i, CircleShape).clip(CircleShape).background(K.surface2), contentAlignment = Alignment.Center) {
                        Icon(Icons.Filled.Add, null, tint = K.muted, modifier = Modifier.size(big * 0.4f))
                    }
                    Text("Add profile", Modifier.padding(top = 10.dp), color = K.muted)
                }
            }
        }
        if (st.profiles.isNotEmpty()) KButton(if (manage) "Done" else "Manage profiles", { manage = !manage }, Modifier.padding(top = 24.dp), if (manage) Icons.Filled.Check else Icons.Filled.Edit)
    }

    pinFor?.let { p ->
        var pin by remember { mutableStateOf("") }
        var err by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { pinFor = null },
            title = { Text("PIN for ${p.str("name")}") },
            text = {
                Column {
                    OutlinedTextField(pin, { pin = it.filter(Char::isDigit).take(8) }, singleLine = true, visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword))
                    err?.let { Text(it, color = K.live) }
                }
            },
            confirmButton = { KButton("Open", { scope.launch { runCatching { Store.selectProfile(p.str("id")!!, pin) }.onFailure { err = it.message } } }, primary = true) },
            dismissButton = { KButton("Cancel", { pinFor = null }) },
        )
    }

    editing?.let { p -> ProfileEditor(p.takeIf { it !== NEW }, canCancel = st.profiles.isNotEmpty()) { editing = null } }
}

private val NEW = J(emptyMap())

/** Create or edit a profile: name, avatar, colour, kids mode, optional PIN; existing ones can be deleted. */
@Composable
private fun ProfileEditor(p: J?, canCancel: Boolean, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf(p?.str("name") ?: "") }
    var avatar by remember { mutableStateOf(p?.str("avatar") ?: AVATARS.first()) }
    var color by remember { mutableStateOf(p?.str("color") ?: COLORS.first()) }
    var kids by remember { mutableStateOf(p?.bool("kids") == true) }
    var pin by remember { mutableStateOf("") }
    var removePin by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = { if (canCancel) onDone() },
        title = { Text(if (p == null) "New profile" else "Edit ${p.str("name")}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(name, { name = it.take(24) }, label = { Text("Name") }, singleLine = true)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(AVATARS) { a -> Chip(a, a == avatar, { avatar = a }) }
                }
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(COLORS) { c ->
                        val i = rememberInteraction()
                        Box(Modifier.size(34.dp).focusRing(i, CircleShape).clip(CircleShape).background(parseColor(c))
                            .border(if (c == color) 3.dp else 0.dp, Color.White, CircleShape).clickable(interactionSource = i, indication = null) { color = c })
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(kids, { kids = it })
                    Text("Kids profile (hides adult channels and addons)")
                }
                OutlinedTextField(pin, { pin = it.filter(Char::isDigit).take(8); if (pin.isNotEmpty()) removePin = false },
                    label = { Text(if (p?.bool("hasPin") == true) "New PIN (leave empty to keep)" else "PIN (optional, 4–8 digits)") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword))
                if (p?.bool("hasPin") == true) Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(removePin, { removePin = it; if (it) pin = "" })
                    Text("Remove the PIN")
                }
                if (p != null) KButton(if (confirmDelete) "Tap again to delete ${p.str("name")}" else "Delete profile", {
                    if (!confirmDelete) confirmDelete = true
                    else scope.launch { runCatching { Store.deleteProfile(p.str("id")!!) }.onSuccess { onDone() }.onFailure { err = it.message } }
                }, icon = Icons.Filled.Delete)
                err?.let { Text(it, color = K.live) }
            }
        },
        confirmButton = {
            KButton(if (p == null) "Create" else "Save", {
                when {
                    name.isBlank() -> err = "Give the profile a name"
                    pin.isNotEmpty() && pin.length < 4 -> err = "A PIN has 4 to 8 digits"
                    else -> scope.launch {
                        runCatching { Store.saveProfile(p?.str("id"), name.trim(), avatar, color, kids, if (pin.isNotEmpty()) pin else if (removePin) "" else null) }
                            .onSuccess { onDone() }.onFailure { err = it.message }
                    }
                }
            }, primary = true)
        },
        dismissButton = { if (canCancel) KButton("Cancel", onDone) },
    )
}

@Composable
private fun ProfileTile(p: J, size: androidx.compose.ui.unit.Dp, modifier: Modifier, manage: Boolean, onClick: () -> Unit) {
    val i = rememberInteraction()
    val color = parseColor(p.str("color"))
    val focused by i.collectIsFocusedAsState()
    LaunchedEffect(focused) { if (focused) com.kolnoa.app.ui.Ambient.glow = color }
    val bloom by androidx.compose.animation.core.animateDpAsState(if (focused) 30.dp else 0.dp, androidx.compose.animation.core.tween(340, easing = com.kolnoa.app.ui.EaseOutStrong), label = "bloom")
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = modifier.clickable(interactionSource = i, indication = null, onClick = onClick)) {
        Box(Modifier.size(size).focusRing(i, CircleShape).shadow(bloom, CircleShape, ambientColor = color, spotColor = color).clip(CircleShape).background(color), contentAlignment = Alignment.Center) {
            Text(p.str("avatar") ?: "🙂", fontSize = (size.value * 0.46f).sp)
            if (p.bool("hasPin")) Icon(Icons.Filled.Lock, null, tint = Color.White, modifier = Modifier.align(Alignment.BottomEnd).padding(8.dp).size(22.dp))
            if (manage) Box(Modifier.matchParentSize().background(Color(0x88000000)), contentAlignment = Alignment.Center) {
                Icon(Icons.Filled.Edit, "Edit", tint = Color.White, modifier = Modifier.size(size * 0.3f))
            }
        }
        Text(p.str("name") ?: "", Modifier.padding(top = 10.dp), color = K.text, fontSize = 18.sp)
    }
}
