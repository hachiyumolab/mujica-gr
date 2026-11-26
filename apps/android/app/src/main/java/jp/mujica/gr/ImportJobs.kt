package jp.mujica.gr

// フォルダの一括取り込み（取り込みジョブ）の、表示と操作の決まりごと。通信はしないので、そのままテストできる。
object ImportJobs {

    // 状態の日本語の名前
    fun statusLabel(status: String): String = when (status) {
        "queued" -> "待機中"
        "running" -> "取り込み中"
        "cancelling" -> "停止しています"
        "cancelled" -> "停止しました"
        "completed" -> "完了"
        "failed" -> "失敗"
        "interrupted" -> "中断"
        else -> status
    }

    // まだ動いているか（動いている間は、画面を定期的に読み直す）
    fun isActive(status: String): Boolean = status in setOf("queued", "running", "cancelling")

    // 停止できるか（待機中か、取り込み中のとき）
    fun canCancel(status: String): Boolean = status == "queued" || status == "running"

    // 再開できるか（中断・停止・失敗のとき）
    fun canResume(status: String): Boolean = status in setOf("interrupted", "cancelled", "failed")

    // 失敗した分だけやり直せるか（動いていなくて、失敗が 1 件以上あるとき。デスクトップと同じ決まり）
    fun canRetryFailures(status: String, failed: Int): Boolean = failed > 0 && !isActive(status)

    // 進み具合の割合（0〜1）。完了なら 1、件数がまだ分からない（total が 0）なら 0
    fun progressRatio(status: String, total: Int, processed: Int): Float = when {
        status == "completed" -> 1f
        total <= 0 -> 0f
        else -> (processed.toFloat() / total).coerceIn(0f, 1f)
    }

    // 進み具合の文
    fun progressText(total: Int, processed: Int, imported: Int, failed: Int): String =
        "$processed / $total 件（取り込み $imported、失敗 $failed）"

    // 通信で使ってよい操作（サーバーの決まり）。それ以外は送らない
    val actions: Set<String> = setOf("cancel", "resume", "retry-failures")
}
