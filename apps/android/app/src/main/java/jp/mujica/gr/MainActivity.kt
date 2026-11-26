package jp.mujica.gr

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import jp.mujica.gr.ui.MujicaApp
import jp.mujica.gr.ui.MujicaTheme

// アプリの入口。画面の中身は ui パッケージ（MujicaApp）にある。
// 画面の端（状態バー・ナビゲーションバーの裏）まで描き、余白は各部品が受け持つ（Android 15 からの標準の見た目）
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            MujicaTheme {
                MujicaApp()
            }
        }
    }
}
