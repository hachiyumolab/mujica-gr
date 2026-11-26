package jp.mujica.gr.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import jp.mujica.gr.ConnectionSettings
import jp.mujica.gr.ImportJob
import jp.mujica.gr.ImportJobs
import jp.mujica.gr.MujicaApi
import jp.mujica.gr.Screen
import jp.mujica.gr.UploadSource
import jp.mujica.gr.UriRequestBody
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.net.URI

// 接続先から、表示用にホスト名（とポート）だけを取り出す。読めなければそのまま
private fun hostOf(url: String): String = try {
    val uri = URI(url.trim())
    if (uri.port > 0) "${uri.host}:${uri.port}" else uri.host ?: url
} catch (e: Exception) {
    url
}

// ===== 設定（管理はすべてここ） =====
// 並びは作業の順：接続 → 端末から送る → 取り込み状況 → このアプリについて（デスクトップの設定と同じ考え）
@Composable
fun SettingsScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    LazyColumn(modifier = Modifier.fillMaxSize()) {
        item { ScreenTopBar(title = "設定", onBack = actions.back) }
        item { GroupLabel("サーバー") }
        item {
            SettingsRow(
                AppIcons.Link,
                "接続",
                if (library.baseUrl.isBlank()) "未設定" else hostOf(library.baseUrl),
            ) { actions.open(Screen.Connection) }
        }
        item { SettingsRow(AppIcons.Upload, "端末から送る", "この端末の音声を Qi Drive に送って、ライブラリに入れる") { actions.open(Screen.Upload) } }
        item { SettingsRow(AppIcons.Import, "取り込み状況", "Qi Drive のフォルダをまとめて取り込む・進み具合を見る") { actions.open(Screen.Imports) } }
        item { GroupLabel("アプリ") }
        item { SettingsRow(AppIcons.Info, "このアプリについて", null) { actions.open(Screen.About) } }
    }
}

@Composable
private fun GroupLabel(text: String) {
    Text(
        text = text,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.primary,
        modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 20.dp, bottom = 4.dp),
    )
}

@Composable
private fun SettingsRow(icon: ImageVector, title: String, subtitle: String?, onClick: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().height(72.dp).clickable(onClick = onClick).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Column(modifier = Modifier.weight(1f).padding(horizontal = 20.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (subtitle != null) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        Icon(AppIcons.ChevronRight, contentDescription = null, tint = MaterialTheme.colorScheme.outline)
    }
}

// 設定の中の 1 画面の枠（上部のバーと、余白をそろえた中身）
@Composable
private fun SettingsPage(title: String, content: @Composable () -> Unit) {
    val actions = LocalActions.current
    Column(modifier = Modifier.fillMaxSize()) {
        ScreenTopBar(title = title, onBack = actions.back)
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            content()
            Spacer(Modifier.height(24.dp))
        }
    }
}

// ===== 接続 =====
// Mujica の URL を入れ、つながることを確かめてから保存する（確かめられなければ保存しない）
@Composable
fun ConnectionScreen() {
    val library = LocalLibrary.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf(library.baseUrl) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<Pair<Boolean, String>?>(null) } // （うまくいったか, 文）

    SettingsPage("接続") {
        Text(
            if (library.baseUrl.isBlank()) "まだ保存されていません。" else "保存中の接続先：${library.baseUrl}",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            label = { Text("Mujica の URL") },
            placeholder = { Text("http://100.x.y.z:3920") },
            singleLine = true,
            supportingText = { Text("Tailscale の中の Mujica サーバーのアドレスです") },
            modifier = Modifier.fillMaxWidth(),
        )
        Button(
            onClick = {
                busy = true
                message = null
                scope.launch {
                    try {
                        MujicaApi.health(text)
                        ConnectionSettings.saveBaseUrl(context, text)
                        library.changeBaseUrl(text)
                        message = true to "接続できました。この接続先を保存しました。"
                    } catch (e: Exception) {
                        message = false to "接続できませんでした：${e.message ?: e}"
                    } finally {
                        busy = false
                    }
                }
            },
            enabled = !busy && text.isNotBlank() && text.trim() != library.baseUrl,
            modifier = Modifier.fillMaxWidth().height(48.dp),
        ) { Text(if (busy) "確認しています…" else "接続を確認して保存") }
        message?.let { (ok, body) ->
            Text(body, color = if (ok) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

// ===== 端末から送る =====
// 端末の音声を選んで Mujica（Qi Drive）に送り、ライブラリに入れる。送り先のフォルダは空ならルート。
// 前は曲の画面に入力欄とボタンが並んでいたが、管理の操作なので設定に移した（聴く画面に入力欄を置かない：M4）
@Composable
fun UploadScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var folder by remember { mutableStateOf("") }
    var total by remember { mutableIntStateOf(0) }
    var done by remember { mutableIntStateOf(0) }
    var running by remember { mutableStateOf(false) }
    var cancelled by remember { mutableStateOf(false) }

    fun upload(uris: List<Uri>) {
        if (uris.isEmpty()) return
        val target = folder.trim().trim('/')
        running = true
        cancelled = false
        total = uris.size
        done = 0
        scope.launch {
            var sent = 0
            var failed = 0
            for ((index, uri) in uris.withIndex()) {
                if (cancelled) break
                try {
                    val name = UploadSource.displayName(context, uri) ?: "upload-$index"
                    val size = UploadSource.size(context, uri)
                    MujicaApi.uploadTrack(library.baseUrl, target, name, UriRequestBody(context, uri, size))
                    sent += 1
                } catch (e: Exception) {
                    failed += 1
                }
                done = index + 1
            }
            running = false
            actions.notify("$sent 件を送りました" + (if (failed > 0) "（$failed 件は失敗）" else "") + (if (cancelled) "。途中で中止しました" else ""))
            library.reload()
        }
    }

    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris -> upload(uris) }

    SettingsPage("端末から送る") {
        Text(
            "この端末の音声ファイルを選んで、Qi Drive に保存し、ライブラリに入れます。同じ内容の曲がすでにあれば、新しく保存せずその曲を使います。",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (library.baseUrl.isBlank()) {
            OutlinedButton(onClick = { actions.open(Screen.Connection) }, modifier = Modifier.fillMaxWidth().height(48.dp)) { Text("先に接続を設定する") }
        } else {
            OutlinedTextField(
                value = folder,
                onValueChange = { folder = it },
                label = { Text("送り先のフォルダ") },
                placeholder = { Text("例：音楽/夏") },
                supportingText = { Text("空ならルートに保存します") },
                singleLine = true,
                enabled = !running,
                modifier = Modifier.fillMaxWidth(),
            )
            Button(
                onClick = { pick.launch(arrayOf("audio/*")) },
                enabled = !running,
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) {
                Icon(AppIcons.Upload, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("音声ファイルを選んで送る")
            }
            // 進み具合と中止（時間のかかる操作は、どこまで進んだかと、止める手段を見せる：P4）
            if (running) {
                Text("送っています（$done / $total）…", style = MaterialTheme.typography.bodyMedium)
                LinearProgressIndicator(progress = { if (total == 0) 0f else done.toFloat() / total }, modifier = Modifier.fillMaxWidth())
                TextButton(onClick = { cancelled = true }) { Text("中止（今の 1 曲が終わったら止めます）") }
            }
        }
    }
}

// ===== 取り込み状況 =====
// Qi Drive のフォルダの中の音声を、まとめてライブラリに取り込む。動いている間は数秒ごとに読み直す。
// 全部終わったら、ライブラリも読み直す（取り込んだ曲が、すぐ一覧に出るように）
@Composable
fun ImportsScreen() {
    val library = LocalLibrary.current
    val actions = LocalActions.current
    val scope = rememberCoroutineScope()
    var path by remember { mutableStateOf("") }
    var jobs by remember { mutableStateOf<List<ImportJob>>(emptyList()) }
    var tick by remember { mutableIntStateOf(0) } // 増えると読み直す
    var error by remember { mutableStateOf<String?>(null) }
    val anyActive = jobs.any { ImportJobs.isActive(it.status) }

    LaunchedEffect(library.baseUrl, tick) {
        if (library.baseUrl.isBlank()) return@LaunchedEffect
        var wasActive = false
        while (true) {
            try {
                jobs = MujicaApi.listImportJobs(library.baseUrl)
                error = null
            } catch (e: Exception) {
                error = e.message ?: e.toString()
                return@LaunchedEffect
            }
            val active = jobs.any { ImportJobs.isActive(it.status) }
            if (wasActive && !active) library.reload()
            if (!active) return@LaunchedEffect
            wasActive = true
            delay(3000)
        }
    }

    fun act(job: ImportJob, action: String) {
        scope.launch {
            try {
                MujicaApi.importJobAction(library.baseUrl, job.id, action)
                tick += 1
            } catch (e: Exception) {
                actions.notify("操作できませんでした：${e.message ?: e}")
            }
        }
    }

    SettingsPage("取り込み状況") {
        if (library.baseUrl.isBlank()) {
            OutlinedButton(onClick = { actions.open(Screen.Connection) }, modifier = Modifier.fillMaxWidth().height(48.dp)) { Text("先に接続を設定する") }
        } else {
            ImportsContent(path, { path = it }, jobs, anyActive, error, onStart = {
                scope.launch {
                    try {
                        MujicaApi.startImportJob(library.baseUrl, path.trim().trim('/'))
                        actions.notify("取り込みを始めました")
                        tick += 1
                    } catch (e: Exception) {
                        actions.notify("取り込みを始められませんでした：${e.message ?: e}")
                    }
                }
            }, onAct = ::act)
        }
    }
}

// 取り込み状況の中身（入力欄・取り込むボタン・作業中と履歴）
@Composable
private fun ImportsContent(
    path: String,
    onPath: (String) -> Unit,
    jobs: List<ImportJob>,
    anyActive: Boolean,
    error: String?,
    onStart: () -> Unit,
    onAct: (ImportJob, String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            "Qi Drive のフォルダの中の音声を、まとめてライブラリに取り込みます。デスクトップの「Qi Drive から追加」では、フォルダを見ながら選べます。",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        OutlinedTextField(
            value = path,
            onValueChange = onPath,
            label = { Text("取り込むフォルダ") },
            placeholder = { Text("例：音楽/夏") },
            supportingText = { Text("Qi Drive の中の場所です") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Button(
            onClick = onStart,
            // ルートをまるごと取り込むのは量が多すぎるので、フォルダを入れてから（デスクトップと同じ）
            enabled = path.trim().trim('/').isNotEmpty(),
            modifier = Modifier.fillMaxWidth().height(48.dp),
        ) {
            Icon(AppIcons.Import, contentDescription = null)
            Spacer(Modifier.width(8.dp))
            Text("取り込む")
        }
        error?.let { Text("取り込み状況を読めませんでした：$it", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
        if (jobs.isEmpty() && error == null) {
            Text("取り込みはまだありません。", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        // 上に作業中、下に履歴（デスクトップと同じ）
        if (anyActive) Text("作業中", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        jobs.filter { ImportJobs.isActive(it.status) }.forEach { job -> JobCard(job, onAct = onAct) }
        if (jobs.any { !ImportJobs.isActive(it.status) }) Text("履歴", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
        jobs.filterNot { ImportJobs.isActive(it.status) }.forEach { job -> JobCard(job, onAct = onAct) }
    }
}

// 取り込みジョブ 1 件（場所・状態・進み具合のバー・件数・操作）
@Composable
private fun JobCard(job: ImportJob, onAct: (ImportJob, String) -> Unit) {
    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (job.sourcePath.isEmpty()) "Qi Drive 全体" else job.sourcePath,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Text(ImportJobs.statusLabel(job.status), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
        }
        LinearProgressIndicator(
            progress = { ImportJobs.progressRatio(job.status, job.total, job.processed) },
            modifier = Modifier.fillMaxWidth(),
        )
        Text(
            if (job.total > 0) ImportJobs.progressText(job.total, job.processed, job.imported, job.failed) else "件数を数えています…",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        job.error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
        Row {
            if (ImportJobs.canCancel(job.status)) TextButton(onClick = { onAct(job, "cancel") }) { Text("停止") }
            if (ImportJobs.canResume(job.status)) TextButton(onClick = { onAct(job, "resume") }) { Text("再開") }
            if (ImportJobs.canRetryFailures(job.status, job.failed)) TextButton(onClick = { onAct(job, "retry-failures") }) { Text("失敗分を再試行") }
        }
        HorizontalDivider()
    }
}

// ===== このアプリについて =====
@Composable
fun AboutScreen() {
    val context = LocalContext.current
    val version = remember {
        try {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName
        } catch (e: Exception) {
            null
        }
    }
    SettingsPage("このアプリについて") {
        Text("Mujic@ GR", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text(if (version != null) "バージョン $version" else "バージョン不明", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            "Qi Drive（自宅サーバー）の音楽を、Windows・macOS・Android・iPhone で聴くための、自分専用の音楽アプリです。",
            style = MaterialTheme.typography.bodyMedium,
        )
    }
}
