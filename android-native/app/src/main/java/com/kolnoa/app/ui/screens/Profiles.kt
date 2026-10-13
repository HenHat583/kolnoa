package com.kolnoa.app.ui.screens

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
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
    var adding by remember { mutableStateOf(false) }
    val first = remember { FocusRequester() }
    val big = if (com.kolnoa.app.ui.LocalTv.current) 120.dp else 88.dp
    LaunchedEffect(st.profiles.size) { if (st.profiles.isEmpty()) adding = true else runCatching { first.requestFocus() } }

    Column(Modifier.fillMaxSize().background(K.bg).padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Text("Who's watching?", fontSize = if (big > 100.dp) 34.sp else 26.sp, color = K.text)
        Spacer(Modifier.height(32.dp))
        LazyRow(horizontalArrangement = Arrangement.spacedBy(if (big > 100.dp) 24.dp else 16.dp), contentPadding = PaddingValues(16.dp)) {
            items(st.profiles, key = { it.str("id")!! }) { p ->
                ProfileTile(p, big, if (p == st.profiles.first()) Modifier.focusRequester(first) else Modifier) {
                    if (p.bool("hasPin")) pinFor = p else scope.launch { Store.selectProfile(p.str("id")!!) }
                }
            }
            item {
                val i = rememberInteraction()
                Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.clickable(interactionSource = i, indication = null) { adding = true }) {
                    Box(Modifier.size(big).focusRing(i, CircleShape).clip(CircleShape).background(K.surface2), contentAlignment = Alignment.Center) {
                        Icon(Icons.Filled.Add, null, tint = K.muted, modifier = Modifier.size(big * 0.4f))
                    }
                    Text("Add profile", Modifier.padding(top = 10.dp), color = K.muted)
                }
            }
        }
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

    if (adding) {
        var name by remember { mutableStateOf("") }
        var avatar by remember { mutableStateOf(AVATARS.first()) }
        var color by remember { mutableStateOf(COLORS.first()) }
        var kids by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { if (st.profiles.isNotEmpty()) adding = false },
            title = { Text("New profile") },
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
                }
            },
            confirmButton = { KButton("Create", { if (name.isNotBlank()) scope.launch { Store.createProfile(name.trim(), avatar, color, kids); adding = false } }, primary = true) },
            dismissButton = { if (st.profiles.isNotEmpty()) KButton("Cancel", { adding = false }) },
        )
    }
}

@Composable
private fun ProfileTile(p: J, size: androidx.compose.ui.unit.Dp, modifier: Modifier, onClick: () -> Unit) {
    val i = rememberInteraction()
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = modifier.clickable(interactionSource = i, indication = null, onClick = onClick)) {
        Box(Modifier.size(size).focusRing(i, CircleShape).clip(CircleShape).background(parseColor(p.str("color"))), contentAlignment = Alignment.Center) {
            Text(p.str("avatar") ?: "🙂", fontSize = (size.value * 0.46f).sp)
            if (p.bool("hasPin")) Icon(Icons.Filled.Lock, null, tint = Color.White, modifier = Modifier.align(Alignment.BottomEnd).padding(8.dp).size(22.dp))
        }
        Text(p.str("name") ?: "", Modifier.padding(top = 10.dp), color = K.text, fontSize = 18.sp)
    }
}
