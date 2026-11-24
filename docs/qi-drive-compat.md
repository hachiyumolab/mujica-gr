# Qi Drive 互換性の確認（Mujica Backend）

この文書は、Mujica Backend が Qi Drive Server を呼ぶ部分を、Qi Drive 本体の実装（`~/projects/qi-drive`）と比べた結果を記録する。
読み取りだけで作った文書で、コードは変えていない。

## 1. 応答の形（確認済み）

Qi Drive の型は `qi-drive/shared/src/lib.rs` にある。

| API | Mujica の読み方 | 一致 |
|---|---|---|
| `GET /api/v1/search` | `hits[]` の `parent`・`name`・`kind`（小文字の `"file"` / `"folder"`）・`size`、`truncated` | 一致 |
| `GET /api/v1/tree` | `files[].path`、`links`、`truncated`。`folders` と `files[].size` は読まない | 一致（読まない項目は無視） |
| `GET /api/v1/files` | `source_files` が中継している（中継の仕方は未確認） | 未確認 |

Qi Drive の `FileEntry` は `name`・`kind`・`size`・`modified`、`ListResponse` は `path`・`entries` を持つ。

## 2. パスの扱い（差分あり）

| 入力 | Qi Drive（`storage.rs` の `split_relative`） | Mujica（`api.rs` の `normalize_source_path`） |
|---|---|---|
| `音楽/曲.flac` | 受け付ける | 受け付ける |
| `/音楽/曲.flac`（先頭の `/`） | 受け付ける（前後の `/` を取り除く） | 拒否（400） |
| `音楽/`（末尾の `/`） | 受け付ける | 拒否（400） |
| `音楽//曲.flac` | 拒否 | 拒否 |
| `.` / `..` を含む | 拒否 | 拒否 |
| `\` を含む | 拒否 | 拒否 |
| NUL 文字（`\0`） | 拒否（明示的に検査） | 明示的な検査はない（後段で弾かれる可能性） |

**対応（作業者の判断）**：作業者の判断で、Mujica を Qi Drive に合わせました。
- `normalize_source_path` は前後の `/` を取り除いてから判定し、取り除いた形を返す。`/音楽/曲.flac` と `音楽/曲.flac` は同じ `source_path` になる。
- NUL 文字は明示的に拒否する。
- `/` だけの指定は保存ルート（空の相対パス）として扱う（`source_files` と取り込みジョブ）。
- 既存テスト `source_paths_reject_aliases_and_traversal` を、この仕様に合わせて書き直した。

## 3. 未確認（Rust 環境がないため、テストは未実行）

- この環境には Rust（cargo）が入っていない。`server/` のテストは実行できていない。
- Qi Drive の `/api/v1/content` の Range 応答と 404 の扱い。Mujica の `stream_track` と突き合わせていない。
- Qi Drive のエラー応答 `{error:{code,message}}` の各コードと、Mujica のエラーコードの対応。
- `GET /api/v1/files` の中継方法。
