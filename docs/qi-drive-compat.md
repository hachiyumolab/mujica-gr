# Qi Drive 互換性の確認（Muj¡c@ Backend）

この文書は、Muj¡c@ Backend が Qi Drive Server を呼ぶ部分を、Qi Drive 本体の実装（`~/projects/qi-drive`）と比べた結果を記録する。
読み取りだけで作った文書で、コードは変えていない。

## 1. 応答の形（確認済み）

Qi Drive の型は `qi-drive/shared/src/lib.rs` にある。

| API | Muj¡c@ の読み方 | 一致 |
|---|---|---|
| `GET /api/v1/search` | `hits[]` の `parent`・`name`・`kind`（小文字の `"file"` / `"folder"`）・`size`、`truncated` | 一致 |
| `GET /api/v1/tree` | `files[].path`、`links`、`truncated`。`folders` と `files[].size` は読まない | 一致（読まない項目は無視） |
| `GET /api/v1/files` | `source_files` が応答の状態とボディをそのまま中継する | 一致（パスの検査も Qi Drive に任せる） |

Qi Drive の `FileEntry` は `name`・`kind`・`size`・`modified`、`ListResponse` は `path`・`entries` を持つ。

## 2. パスの扱い（差分あり）

| 入力 | Qi Drive（`storage.rs` の `split_relative`） | Muj¡c@（`api.rs` の `normalize_source_path`） |
|---|---|---|
| `音楽/曲.flac` | 受け付ける | 受け付ける |
| `/音楽/曲.flac`（先頭の `/`） | 受け付ける（前後の `/` を取り除く） | 拒否（400） |
| `音楽/`（末尾の `/`） | 受け付ける | 拒否（400） |
| `音楽//曲.flac` | 拒否 | 拒否 |
| `.` / `..` を含む | 拒否 | 拒否 |
| `\` を含む | 拒否 | 拒否 |
| NUL 文字（`\0`） | 拒否（明示的に検査） | 明示的な検査はない（後段で弾かれる可能性） |

**対応（作業者の判断）**：作業者の判断で、Muj¡c@ を Qi Drive に合わせました。
- `normalize_source_path` は前後の `/` を取り除いてから判定し、取り除いた形を返す。`/音楽/曲.flac` と `音楽/曲.flac` は同じ `source_path` になる。
- NUL 文字は明示的に拒否する。
- `/` だけの指定は保存ルート（空の相対パス）として扱う（`source_files` と取り込みジョブ）。
- 既存テスト `source_paths_reject_aliases_and_traversal` を、この仕様に合わせて書き直した。
- `source_files` は Muj¡c@ で検査せず、Qi Drive に渡す。不正なパスでも Qi Drive と同じ `invalid_path`（400）を返す。カタログに保存しないため、検査を Muj¡c@ で重ねる必要はない。

## 3. 確認済みの項目

- 応答の形（`/search`・`/tree`・`/files`）と、エラー応答の形（`{error:{code,message}}`）は、両方で一致。
- `/api/v1/content` は Qi Drive 側が Range を見ず、全量を 200 で返す。Muj¡c@ の `stream_track` は上流の Range を渡し、上流が無視した場合は自分で切り出す。404 は両方とも参照切れとして扱う。

- `stream_track` の通信は、テストで確かめている（`stream_answers_range_even_when_qi_drive_ignores_it`・`stream_marks_track_missing_when_qi_drive_returns_404`）。上流が Range を無視しても 206 で正しい範囲を返し、上流の 404 は参照切れとして記録する。

**決定：上流の 400 は 502 のまま**。Muj¡c@ は正しい形のパスしか Qi Drive に送らない（2 の規則で検査済み）。そのため、上流が `not_a_file`・`invalid_path` を 400 で返したら、それは上流の不具合か設定の食い違いである。利用者から見ると「上流の不調」なので、502 が正しい。

## 4. 未確認

- 検証は `cargo test --locked`（server）のみ。Qi Drive 本体と Muj¡c@ を並べた結合確認は未実施。
