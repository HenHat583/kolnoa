package com.kolnoa.app.data

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull

// Live TV channel organisation: the profile's group/channel order, hidden items, favourites, numbers (as tv.js).
const val ALL = "__all"
const val FAV = "__fav"
const val RECENT = "__recent"
private val ADULT = Regex("\\b(adult|xxx|porn|18\\s*\\+|for adults)\\b|למבוגרים", RegexOption.IGNORE_CASE)

class Organized(val groups: List<String>, val lists: Map<String, List<J>>, private val numbers: Map<String, Int>) {
    fun numberOf(id: String) = numbers[id]
    fun byNumber(n: Int) = lists[ALL]?.firstOrNull { numbers[it.str("id")] == n }
}

private fun <T> applyOrder(items: List<T>, order: List<String>, key: (T) -> String): List<T> {
    val pos = order.withIndex().associate { (i, k) -> k to i }
    return items.withIndex().sortedBy { (i, x) -> pos[key(x)] ?: (order.size + i) }.map { it.value }
}

fun organize(channels: List<J>, tv: J, kids: Boolean): Organized {
    val byGroup = LinkedHashMap<String, MutableList<J>>()
    for (c in channels) byGroup.getOrPut(c.str("group") ?: "") { mutableListOf() } += c
    val hiddenGroups = tv.strs("hiddenGroups").toSet()
    val hidden = tv.strs("hidden").toSet()
    var groups = applyOrder(byGroup.keys.toList(), tv.strs("groupOrder")) { it }
    if (kids) groups = groups.filter { !ADULT.containsMatchIn(it) }
    groups = groups.filter { it !in hiddenGroups }
    val order = tv.obj("channelOrder")
    val lists = LinkedHashMap<String, List<J>>()
    for (g in groups) lists[g] = applyOrder(byGroup[g]!!, order?.strs(g) ?: emptyList()) { it.str("id")!! }.filter { it.str("id") !in hidden }
    // "All" keeps the playlist's own order (BobTV's: the main channels first) until the viewer orders groups or channels
    val shown = groups.toSet()
    val all = if (tv.strs("groupOrder").isNotEmpty() || (order?.isNotEmpty() == true)) groups.flatMap { lists[it]!! }
        else channels.filter { (it.str("group") ?: "") in shown && it.str("id") !in hidden }
    // Custom → provider → position. A custom number wins: whatever else had it moves to the next free one (as tv.js).
    val custom = tv.obj("numbers")
    val numbers = HashMap<String, Int>()
    val taken = HashSet<Int>()
    fun give(c: J, n: Int) { numbers[c.str("id")!!] = n; taken += n }
    for (c in all) custom?.int(c.str("id")!!)?.takeIf { it > 0 && it !in taken }?.let { give(c, it) }
    for (c in all) if (c.str("id") !in numbers) c.int("num")?.takeIf { it > 0 && it !in taken }?.let { give(c, it) }
    all.forEachIndexed { i, c -> if (c.str("id") !in numbers) { var n = i + 1; while (n in taken) n++; give(c, n) } }
    val visible = all.associateBy { it.str("id")!! }
    lists[ALL] = all
    lists[FAV] = tv.strs("favorites").mapNotNull { visible[it] }
    lists[RECENT] = tv.strs("recent").mapNotNull { visible[it] }
    return Organized(groups, lists, numbers)
}

/** Give a channel its own number (null = back to automatic); another channel holding that number gives it up. */
fun setChannelNumber(tv: J, id: String, n: Int?) {
    val numbers = (tv.obj("numbers") ?: JsonObject(emptyMap())).filter { (k, v) -> k != id && (n == null || (v as? JsonPrimitive)?.intOrNull != n) }.toMutableMap<String, Any?>()
    if (n != null && n > 0) numbers[id] = n
    Store.saveTv(mapOf("numbers" to numbers))
}

fun groupLabel(g: String) = when (g) { ALL -> "All channels"; FAV -> "★ Favorites"; RECENT -> "Recently watched"; else -> g }

/** Shared between the channel list and the player, so zapping never reloads thousands of channels. */
object ChannelCache {
    private var key: String? = null
    private var list: List<J>? = null
    suspend fun get(): List<J> {
        val k = Store.s.sources.joinToString { "${it.str("id")}:${it.long("updatedAt")}:${it.bool("enabled")}" }
        if (k != key || list == null) { list = Store.channels().map { it as J }; key = k }
        return list!!
    }
}
