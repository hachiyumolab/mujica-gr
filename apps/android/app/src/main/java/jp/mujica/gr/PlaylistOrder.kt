package jp.mujica.gr

// プレイリストの曲の並び（曲の ID の並び）を組み替える。通信はしないので、そのままテストできる。
object PlaylistOrder {

    // a と b の位置を入れ替える。どちらかが並びに無いときは、並びをそのまま返す。
    // 同じ ID が複数あるときは、最初に出てくる位置を入れ替える。
    fun swap(ids: List<String>, a: String, b: String): List<String> {
        val i = ids.indexOf(a)
        val j = ids.indexOf(b)
        if (i < 0 || j < 0 || i == j) return ids
        return ids.toMutableList().also {
            it[i] = b
            it[j] = a
        }
    }

    // from 番目の曲を to 番目へ動かす（つまみのドラッグでの並べ替え）。間の曲は一つずつずれる。
    // 範囲の外や、動かない（from と to が同じ）ときは、並びをそのまま返す。
    fun move(ids: List<String>, from: Int, to: Int): List<String> {
        if (from == to || from !in ids.indices || to !in ids.indices) return ids
        return ids.toMutableList().also { it.add(to, it.removeAt(from)) }
    }

    // 画面に出ている曲（並びの一部のことがある）の中で i 番目を j 番目へ動かしたとき、プレイリスト全体の新しい並び。
    // 画面に出ていない曲（Mujica に無い曲など）は、元の位置のまま残す。
    fun moveShown(all: List<String>, shown: List<String>, from: Int, to: Int): List<String> {
        if (from == to || from !in shown.indices || to !in shown.indices) return all
        return applyShownOrder(all, move(shown, from, to))
    }

    // 画面に出ている曲を newShown の順に並べ替えた、プレイリスト全体の並び（つまみで何回か動かしたあとに使う）。
    // 画面に出ていない曲は元の位置のまま。newShown の曲の組が、並びの中の曲と合わないときは、並びをそのまま返す
    fun applyShownOrder(all: List<String>, newShown: List<String>): List<String> {
        val shownSet = newShown.toSet()
        if (all.count { it in shownSet } != newShown.size) return all
        var k = 0
        // 画面に出ている曲の位置にだけ、新しい順で入れ直す
        return all.map { id -> if (id in shownSet) newShown[k++] else id }
    }
}
