package com.hachiyumolab.mujica

import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

// 表示と再生の好み。変えたらすぐ端末に覚える
internal class Preferences(private val context: Context) {
    private val store = context.getSharedPreferences("mujica", Context.MODE_PRIVATE)

    private var appearanceState by mutableStateOf(store.getString("appearance", "system") ?: "system")
    var appearance: String
        get() = appearanceState
        set(value) { appearanceState = value; store.edit().putString("appearance", value).apply() }

    private var skinState by mutableStateOf(MujicaSkin.fromPreference(store.getString("skin", null)))
    var skin: MujicaSkin
        get() = skinState
        set(value) { skinState = value; store.edit().putString("skin", value.preferenceKey).apply() }

    private var pulseState by mutableStateOf(store.getBoolean("dpgk.enabled", false))
    var pulse: Boolean
        get() = pulseState
        set(value) { pulseState = value; store.edit().putBoolean("dpgk.enabled", value).apply() }

    private var strengthState by mutableStateOf(store.getFloat("dpgk.strength", 0.5f).coerceIn(0f, 1f))
    var strength: Float
        get() = strengthState
        set(value) { strengthState = value; store.edit().putFloat("dpgk.strength", value).apply() }

    private var normalizeState by mutableStateOf(PlaybackAudioSettings.normalize(context))
    var normalize: Boolean
        get() = normalizeState
        set(value) { normalizeState = value; PlaybackAudioSettings.setNormalize(context, value) }

    private var crossfadeState by mutableStateOf(PlaybackAudioSettings.crossfade(context))
    var crossfade: Boolean
        get() = crossfadeState
        set(value) { crossfadeState = value; PlaybackAudioSettings.setCrossfade(context, value) }
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        content()
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun Note(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun SettingSwitch(label: String, description: String, enabled: Boolean, onChanged: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(label)
            Note(description)
        }
        Switch(enabled, onChanged, Modifier.semantics { contentDescription = label })
    }
}

// 接続先の入力。初めての画面と設定の画面で使う
@Composable
private fun ServerForm(model: AppModel, onChanged: () -> Unit) {
    var url by rememberSaveable { mutableStateOf(model.baseUrl) }
    val save = { model.connect(url, onChanged) { url = model.baseUrl } }
    OutlinedTextField(
        value = url,
        onValueChange = { url = it; model.connectError = null },
        label = { Text("サーバーの URL") },
        placeholder = { Text("http://100.x.y.z:3920") },
        singleLine = true,
        isError = model.connectError != null,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done, autoCorrect = false),
        keyboardActions = KeyboardActions(onDone = { save() }),
        modifier = Modifier.fillMaxWidth(),
    )
    model.connectError?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
    Button(onClick = save, enabled = !model.connecting && url.isNotBlank()) {
        Text(if (model.connecting) "確認中…" else "接続を確認して保存")
    }
}

// 最初の画面。サーバーに接続するか、端末の曲だけで使うかを選ぶ
@Composable
internal fun WelcomeScreen(model: AppModel, modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(96.dp).clip(RoundedCornerShape(24.dp)).background(colorResource(R.color.mujica_icon_background))) {
            Image(painterResource(R.drawable.ic_launcher_foreground), null, Modifier.fillMaxSize())
        }
        Text("Muj¡c@", style = MaterialTheme.typography.headlineMedium)
        Text(
            "自宅サーバーの曲も、\nこの端末の曲も再生できます。",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Column(Modifier.fillMaxWidth().padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ServerForm(model) {}
        }
        TextButton(onClick = { model.useDeviceOnly(); model.openRoot(Screen.Library) }) { Text("サーバーを使わずに始める") }
    }
}

@Composable
internal fun SettingsScreen(model: AppModel, preferences: Preferences, onServerChanged: () -> Unit, modifier: Modifier = Modifier) {
    var confirmForget by remember { mutableStateOf(false) }
    var confirmHistory by remember { mutableStateOf(false) }
    val context = androidx.compose.ui.platform.LocalContext.current
    if (confirmForget) {
        ConfirmDialog(
            "接続先を削除しますか？",
            "この端末の曲と、保存した曲は引き続き聴けます。",
            "削除",
            danger = true,
            { confirmForget = false },
        ) { model.forgetServer(onServerChanged) }
    }
    if (confirmHistory) {
        ConfirmDialog(
            "この端末の再生履歴を非表示にしますか？",
            "サーバーに保存した履歴は残ります。",
            "非表示にする",
            onDismiss = { confirmHistory = false },
        ) {
            PlaybackHistory.clear(context, model.baseUrl.ifBlank { DEVICE_MUSIC_SCOPE })
            model.notify("再生履歴を非表示にしました")
        }
    }

    Column(modifier.fillMaxSize()) {
        ScreenHeader("設定", onBack = { model.back() })
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            Section("サーバー接続") {
                Note(
                    when {
                        model.baseUrl.isBlank() -> "未設定です。サーバーなしでも、この端末の曲を聴けます。"
                        model.loadError != null -> "接続できません"
                        model.syncFailed -> "同期できませんでした。次に接続したときに、もう一度同期します。"
                        else -> "接続済み"
                    },
                )
                ServerForm(model, onServerChanged)
                if (model.baseUrl.isNotBlank()) {
                    TextButton(onClick = { confirmForget = true }) { Text("接続先を削除") }
                }
            }
            Section("表示") {
                Text("明るさ", style = MaterialTheme.typography.bodyMedium)
                val options = listOf("system", "light", "dark")
                val labels = mapOf("system" to "端末に合わせる", "light" to "ライト", "dark" to "ダーク")
                Chips(options, preferences.appearance, { labels.getValue(it) }, inset = 0.dp) { preferences.appearance = it }
                Text("テーマ", style = MaterialTheme.typography.bodyMedium)
                SkinOptions(preferences.skin) { preferences.skin = it }
                SettingSwitch("D.P.G.K.モード", "再生中の音に合わせて、光が動きます。", preferences.pulse) { preferences.pulse = it }
                if (preferences.pulse) {
                    Text("強さ", style = MaterialTheme.typography.bodyMedium)
                    Slider(
                        value = preferences.strength,
                        onValueChange = { preferences.strength = it },
                        modifier = Modifier.semantics { contentDescription = "D.P.G.K.モードの強さ" },
                    )
                }
            }
            Section("再生") {
                SettingSwitch("音量ノーマライズ", "曲ごとの音量の差を抑えます。", preferences.normalize) { preferences.normalize = it }
                SettingSwitch("クロスフェード", "曲の終わりに、次の曲を重ねてつなぎます。", preferences.crossfade) { preferences.crossfade = it }
            }
            Section("曲を追加") {
                AddDeviceMusicButton(model)
                Note("端末の音声ファイルを、コピーせずにそのまま再生します。")
                if (model.baseUrl.isNotBlank()) {
                    UploadForm(model)
                    ImportForm(model)
                }
            }
            Section("データ") {
                OutlinedButton(onClick = { confirmHistory = true }) { Text("この端末の再生履歴を非表示") }
            }
            Text(
                "Muj¡c@　バージョン ${BuildConfig.VERSION_NAME}",
                Modifier.padding(16.dp),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun UploadForm(model: AppModel) {
    var folder by rememberSaveable { mutableStateOf("") }
    var picked by remember { mutableStateOf<List<Uri>>(emptyList()) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { picked = it }
    if (picked.isNotEmpty()) {
        ConfirmDialog(
            "${picked.size} 曲をサーバーにアップロードしますか？",
            "アップロードした曲は、ほかの端末でも再生できます。",
            "アップロード",
            onDismiss = { picked = emptyList() },
        ) { model.upload(picked, folder) }
    }
    OutlinedTextField(
        value = folder,
        onValueChange = { folder = it },
        label = { Text("保存先のフォルダ（空欄なら自動）") },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
    )
    Button(onClick = { picker.launch(arrayOf("audio/*")) }, enabled = model.uploadProgress == null) { Text("音声をアップロード") }
    model.uploadProgress?.let {
        Note(it)
        LinearProgressIndicator(Modifier.fillMaxWidth())
    }
}

// サーバーの音楽フォルダに置いてある曲を、まとめて登録する
@Composable
private fun ImportForm(model: AppModel) {
    var path by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(model.baseUrl, model.jobsTick) { model.watchJobs() }
    Text("フォルダの取り込み", Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium)
    Note("サーバーの音楽フォルダにある曲を、ライブラリに登録します。")
    OutlinedTextField(
        value = path,
        onValueChange = { path = it },
        label = { Text("フォルダ（空欄ならすべて）") },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
    )
    OutlinedButton(onClick = { model.startImport(path) }) { Text("取り込む") }
    model.jobs.take(5).forEach { job ->
        Column(Modifier.fillMaxWidth()) {
            Text(job.sourcePath.ifEmpty { "すべてのフォルダ" }, style = MaterialTheme.typography.bodyMedium, maxLines = 1)
            Note("${ImportJobs.statusLabel(job.status)} ・ ${ImportJobs.progressText(job.total, job.processed, job.imported, job.failed)}")
            job.error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
            Row {
                if (ImportJobs.canCancel(job.status)) TextButton(onClick = { model.jobAction(job, "cancel") }) { Text("停止") }
                if (ImportJobs.canResume(job.status)) TextButton(onClick = { model.jobAction(job, "resume") }) { Text("再開") }
            }
        }
    }
}
