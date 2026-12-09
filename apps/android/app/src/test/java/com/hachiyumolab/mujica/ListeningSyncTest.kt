package com.hachiyumolab.mujica

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class ListeningSyncTest {
    @Test
    fun exchangeSendsChangesToMujicaServerAndReadsCursorAndDeletions() = runBlocking {
        val server = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))
        server.soTimeout = 5_000
        val worker = Executors.newSingleThreadExecutor()
        val exchange = worker.submit<Pair<String, JSONObject>> {
            server.accept().use { socket ->
                socket.soTimeout = 5_000
                val reader = socket.getInputStream().bufferedReader(Charsets.UTF_8)
                val requestLine = reader.readLine()
                val headers = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
                val length = headers.first { it.startsWith("Content-Length:", ignoreCase = true) }
                    .substringAfter(':').trim().toInt()
                val body = String(CharArray(length) { reader.read().toChar() })
                val response = """{"seq":9,"more":true,"changes":[{"kind":"star","key":"id:other","value":null,"at":100}]}"""
                    .toByteArray(Charsets.UTF_8)
                socket.getOutputStream().apply {
                    write(("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n" +
                        "Content-Length: ${response.size}\r\nConnection: close\r\n\r\n").toByteArray(Charsets.US_ASCII))
                    write(response)
                    flush()
                }
                requestLine to JSONObject(body)
            }
        }
        try {
            val change = ListeningRecord("like", "id:song", JSONObject().put("id", "song"), 90)
            val request = JSONObject().put("since", 4).put("changes", JSONArray(listOf(change.encode())))
            val response = MujicaApi.exchangeListening("http://127.0.0.1:${server.localPort}", request)
            val (requestLine, received) = exchange.get(5, TimeUnit.SECONDS)
            assertEquals("POST /api/v1/sync/listening HTTP/1.1", requestLine)
            assertEquals(4, received.getInt("since"))
            val sent = ListeningRecord.decode(received.getJSONArray("changes").getJSONObject(0))
            assertEquals("like", sent.kind)
            assertEquals("id:song", sent.key)
            assertEquals("song", (sent.value as JSONObject).getString("id"))
            assertEquals(9L, response.sequence)
            assertTrue(response.more)
            assertEquals("star", response.changes.single().kind)
            assertNull(response.changes.single().value)
        } finally {
            server.close()
            worker.shutdownNow()
        }
    }

    @Test
    fun wireFormatKeepsFalseAndNullDistinct() {
        val deletion = ListeningRecord("listen", "event", null, 40)
        assertTrue(deletion.encode().isNull("value"))
        assertNull(ListeningRecord.decode(deletion.encode()).value)
        val event = ListeningRecord("listen", "event", JSONObject().put("counted", false), 30)
        val decoded = ListeningRecord.decode(event.encode())
        assertFalse((decoded.value as JSONObject).getBoolean("counted"))
    }
}
