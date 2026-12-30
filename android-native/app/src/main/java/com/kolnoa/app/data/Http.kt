package com.kolnoa.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

class HttpError(val status: Int, message: String) : IOException(message)

object Http {
    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    private val subtitleClient by lazy { client.newBuilder().connectTimeout(5, TimeUnit.SECONDS).build() }
    private val JSON = "application/json".toMediaType()

    private suspend fun Call.await(): Response = suspendCancellableCoroutine { c ->
        c.invokeOnCancellation { cancel() }
        enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) { if (c.isActive) c.resumeWithException(e) }
            override fun onResponse(call: Call, response: Response) { c.resume(response) }
        })
    }

    suspend fun request(method: String, url: String, body: JsonElement? = null, headers: Map<String, String> = emptyMap(), subtitleAddon: Boolean = false): JsonElement {
        val b = Request.Builder().url(url)
        headers.forEach { (k, v) -> b.header(k, v) }
        val rb = body?.toString()?.toRequestBody(JSON) ?: if (method == "GET" || method == "DELETE") null else "".toRequestBody(JSON)
        b.method(method, rb)
        // Subtitle addons: 5 s to connect (an addon on a home PC, unreachable on 4G, held the whole list for 15 s).
        val res = (if (subtitleAddon) subtitleClient else client).newCall(b.build()).await()
        val text = withContext(Dispatchers.IO) { res.body?.string().orEmpty() }
        val parsed = runCatching { json.parseToJsonElement(text) }.getOrNull()
        if (subtitleAddon) {
            // Some addons return an error object with status 200. Avoid matching subtitle titles or URLs.
            val error = if (parsed is JsonObject) listOf("error", "message", "status").mapNotNull { parsed[it] }.joinToString() else text
            if (Addons.isLimitReply(res.code, error)) throw HttpError(429, "Daily limit reached")
        }
        if (!res.isSuccessful) {
            val msg = (parsed as? JsonObject)?.str("error") ?: "HTTP ${res.code}"
            throw HttpError(res.code, msg)
        }
        return parsed ?: throw IOException("Bad response from $url")
    }

    suspend fun get(url: String, headers: Map<String, String> = emptyMap()) = request("GET", url, null, headers)
    suspend fun getObj(url: String) = get(url) as J
}
