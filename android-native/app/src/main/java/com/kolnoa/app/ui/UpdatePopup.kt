package com.kolnoa.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.kolnoa.app.data.Updater
import java.util.Locale

/** The device speaks Hebrew: the update pop-up (and its release notes) in Hebrew, right to left. */
fun hebrewDevice() = Locale.getDefault().language in setOf("iw", "he")

/**
 * Offered once an update is found, over whatever screen is open (not the players). Update downloads, verifies and
 * installs in place; "Later" hides it for a day, "Close" until a newer version.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UpdatePopup() {
    val s by Updater.state.collectAsStateWithLifecycle()
    val info = when (val x = s) { is Updater.S.Available -> x.i; is Updater.S.Downloading -> x.i; is Updater.S.Ready -> x.i; else -> null }
    var open by remember { mutableStateOf<String?>(null) } // the version shown; it stays up through download and install
    LaunchedEffect(info?.version) { info?.version?.let { if (open == null && Updater.popupWanted(it)) open = it } }
    val version = open ?: return
    val he = hebrewDevice()
    val t = { h: String, e: String -> if (he) h else e }
    val ctx = LocalContext.current
    val close = { dismissFor: Boolean -> if (dismissFor) Updater.dismiss(version) else Updater.snooze(); open = null }
    val update = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { update.requestFocus() } }
    Dialog({ close(false) }, DialogProperties(usePlatformDefaultWidth = false)) {
        CompositionLocalProvider(LocalLayoutDirection provides if (he) LayoutDirection.Rtl else LayoutDirection.Ltr) {
            Column(
                Modifier.widthIn(max = 620.dp).fillMaxWidth(0.9f).clip(RoundedCornerShape(20.dp)).background(K.surface).padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(t("עדכון זמין", "Update available"), color = K.accent2, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Text("Kolnoa $version", color = K.text, fontWeight = FontWeight.Bold, fontSize = 26.sp)
                val notes = info?.notes?.let { Updater.notesFor(it, he) }.orEmpty()
                if (notes.isNotBlank()) Text(notes, Modifier.heightIn(max = 240.dp).verticalScroll(rememberScrollState()), color = K.muted, fontSize = 15.sp, lineHeight = 22.sp)
                when (val x = s) {
                    is Updater.S.Downloading -> LinearProgressIndicator(
                        progress = { if (x.i.size > 0) (x.done.toFloat() / x.i.size).coerceIn(0f, 1f) else 0f },
                        Modifier.fillMaxWidth(), color = K.accent, trackColor = K.surface2)
                    is Updater.S.Ready -> if (x.needsPermission) Text(t("אשרו לקולנוע להתקין אפליקציות במסך שנפתח, חזרו ולחצו שוב התקנה.",
                        "Allow Kolnoa to install apps in the screen that opened, come back and press Install again."), color = K.muted, fontSize = 13.sp)
                    is Updater.S.Failed -> Text(x.msg, color = K.live, fontSize = 13.sp)
                    else -> {}
                }
                // One button whose job follows the state, never disabled: on TV a button that goes away or turns off
                // throws the remote's focus out of the dialog.
                val (label, act) = when (val x = s) {
                    is Updater.S.Downloading -> t("מוריד… ", "Downloading… ") + "${if (x.i.size > 0) x.done * 100 / x.i.size else 0}%" to {}
                    is Updater.S.Ready -> t("התקנה", "Install") to { Updater.install(ctx) }
                    is Updater.S.Installing -> t("מתקין…", "Installing…") to {}
                    is Updater.S.Failed -> t("נסו שוב", "Try again") to { Updater.check() }
                    else -> t("עדכון", "Update") to { Updater.download() }
                }
                // Wraps on a narrow phone, so "Close" is never pushed off the dialog.
                FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    KButton(label, act, Modifier.focusRequester(update), Icons.Filled.SystemUpdate, primary = true)
                    KButton(t("הזכר לי מאוחר יותר", "Remind me later"), { close(false) }, icon = Icons.Filled.Schedule)
                    KButton(t("סגור", "Close"), { close(true) }, icon = Icons.Filled.Close)
                }
            }
        }
    }
}
