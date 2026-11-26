package jp.mujica.gr.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

// アプリで使うアイコン。デスクトップ（apps/desktop/src/icons.tsx）と同じ形を、同じ 24 の方眼で描く。
// アイコンの部品（material-icons-extended）を足さずに済むよう、ここで線を描く（依存を増やさない）。
// 色は Icon の tint で付けるので、ここでは黒で描く。

// 円を、線の道（path）の形にする（中心 cx, cy・半径 r）
private fun circle(cx: Float, cy: Float, r: Float): String =
    "M${cx - r},${cy}a$r,$r 0 1,0 ${2 * r},0a$r,$r 0 1,0 ${-2 * r},0"

// 線で描くアイコン（太さ 1.8・角を丸める。デスクトップと同じ）
private fun lineIcon(name: String, vararg paths: String): ImageVector {
    val builder = ImageVector.Builder(
        name = name,
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    )
    for (path in paths) {
        builder.addPath(
            pathData = addPathNodes(path),
            stroke = SolidColor(Color.Black),
            strokeLineWidth = 1.8f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        )
    }
    return builder.build()
}

// 塗りで描くアイコン（再生ボタンなど、小さくても形が分かるもの）
private fun solidIcon(name: String, vararg paths: String): ImageVector {
    val builder = ImageVector.Builder(
        name = name,
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    )
    for (path in paths) {
        builder.addPath(pathData = addPathNodes(path), fill = SolidColor(Color.Black))
    }
    return builder.build()
}

object AppIcons {
    // ===== 再生 =====
    val Play = solidIcon("Play", "M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z")
    val Pause = solidIcon(
        "Pause",
        "M7.2 5h1.6a1.2 1.2 0 0 1 1.2 1.2v11.6a1.2 1.2 0 0 1-1.2 1.2H7.2A1.2 1.2 0 0 1 6 17.8V6.2A1.2 1.2 0 0 1 7.2 5z",
        "M15.2 5h1.6a1.2 1.2 0 0 1 1.2 1.2v11.6a1.2 1.2 0 0 1-1.2 1.2h-1.6a1.2 1.2 0 0 1-1.2-1.2V6.2A1.2 1.2 0 0 1 15.2 5z",
    )
    val Prev = solidIcon(
        "Prev",
        "M6 5h0.4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
        "M19 6.2v11.6a1 1 0 0 1-1.55.83L9.3 13.2a1.4 1.4 0 0 1 0-2.4l8.15-5.43A1 1 0 0 1 19 6.2z",
    )
    val Next = solidIcon(
        "Next",
        "M17.6 5h0.4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-0.4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
        "M5 6.2v11.6a1 1 0 0 0 1.55.83l8.15-5.43a1.4 1.4 0 0 0 0-2.4L6.55 5.37A1 1 0 0 0 5 6.2z",
    )
    val Shuffle = lineIcon("Shuffle", "M16 4h4v4M20 4l-6.5 6.5M4 20l6-6M16 20h4v-4M20 20L4 4")
    val Repeat = lineIcon("Repeat", "M17 2l3 3-3 3", "M4 11V9a4 4 0 0 1 4-4h12", "M7 22l-3-3 3-3", "M20 13v2a4 4 0 0 1-4 4H4")
    val RepeatOne = lineIcon(
        "RepeatOne",
        "M17 2l3 3-3 3",
        "M4 11V9a4 4 0 0 1 4-4h12",
        "M7 22l-3-3 3-3",
        "M20 13v2a4 4 0 0 1-4 4H4",
        "M11.2 10.6l1.3-.9v5",
    )
    val Queue = lineIcon("Queue", "M4 6h11M4 11h11M4 16h7", "M16 14.5v6l4.5-3z")

    // ===== ナビ・区分 =====
    val Library = lineIcon("Library", "M5 4v16M9.5 4v16", "M14 4.5l4.5 15", "M3.5 20h17")
    val Playlist = lineIcon("Playlist", "M4 6h11M4 10.5h11M4 15h6", circle(16.5f, 17f, 2.5f), "M19 17V8.5l2.5-0.8")
    val Search = lineIcon("Search", circle(11f, 11f, 6.5f), "M20 20l-4.2-4.2")
    val Mic = lineIcon("Mic", "M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z", "M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7")
    val Album = lineIcon("Album", "M6 3.5h12a2.5 2.5 0 0 1 2.5 2.5v12a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18V6A2.5 2.5 0 0 1 6 3.5z", circle(12f, 12f, 4f), circle(12f, 12f, 0.9f))
    val Note = lineIcon("Note", "M9 18V5l12-2v13", circle(6f, 18f, 3f), circle(18f, 16f, 3f))
    val Downloaded = lineIcon("Downloaded", circle(12f, 12f, 9f), "M12 7.5v8M8.5 12.5l3.5 3.5 3.5-3.5")
    val Clock = lineIcon("Clock", circle(12f, 12f, 8.5f), "M12 7.5V12l3 2")
    val Settings = lineIcon("Settings", "M4 6h16M4 12h16M4 18h16", circle(9f, 6f, 1.8f), circle(15f, 12f, 1.8f), circle(8f, 18f, 1.8f))

    // ===== 操作 =====
    val Back = lineIcon("Back", "M15 6l-6 6 6 6")
    val ChevronRight = lineIcon("ChevronRight", "M9 6l6 6-6 6")
    val ChevronDown = lineIcon("ChevronDown", "M6 9l6 6 6-6")
    val More = solidIcon("More", circle(12f, 5.5f, 1.7f), circle(12f, 12f, 1.7f), circle(12f, 18.5f, 1.7f))
    val Close = lineIcon("Close", "M6.5 6.5l11 11M17.5 6.5l-11 11")
    val Plus = lineIcon("Plus", "M12 5v14M5 12h14")
    val Check = lineIcon("Check", "M5 12.5l4.5 4.5L19 7.5")
    val DragHandle = lineIcon("DragHandle", "M5 9h14M5 15h14")
    val Upload = lineIcon("Upload", "M12 16V4M7 9l5-5 5 5", "M5 20h14")
    val Import = lineIcon("Import", "M12 3v12M7 10l5 5 5-5", "M5 21h14")
    val Link = lineIcon("Link", "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2", "M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2")
    val Info = lineIcon("Info", circle(12f, 12f, 8.5f), "M12 11v5", "M12 7.6v0.1")
    val Warning = lineIcon("Warning", "M12 4l9 16H3z", "M12 10v4M12 17v0.1")
    val PlayNext = lineIcon("PlayNext", "M4 6h11M4 11h11M4 16h6", "M14 16h6M17 13v6")
    val AddToQueue = lineIcon("AddToQueue", "M4 6h11M4 11h11M4 16h7", "M16 14.5v6l4.5-3z")
    val Remove = lineIcon("Remove", circle(12f, 12f, 9f), "M8 12h8")
    val Edit = lineIcon("Edit", "M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z", "M14.5 7.5l3 3")
    val Delete = lineIcon("Delete", "M4 7h16M9 7V4.5h6V7", "M6.5 7l1 13h9l1-13")
}
