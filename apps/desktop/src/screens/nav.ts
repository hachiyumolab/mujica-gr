// 画面の行き先（ビュー）と、戻る／進むの履歴。
// 履歴はブラウザーと同じ考え：新しく移ると「進む」の先は消え、戻ってから別の画面へ移ると枝分かれする。
// 画面（React）に触らない小さな関数だけを置き、テストで確かめる（nav.test.ts）。

// 設定の項目（並びは作業の順：つなぐ → 曲を足す → 進み具合を見る → 端末と合わせる → 見た目 → 説明）
export type SettingsSection = "connection" | "qidrive" | "jobs" | "sync" | "appearance" | "keys" | "about";

// 本文に出す画面
export type View =
  | { kind: "recent" } // 最近追加した項目
  | { kind: "artists" }
  | { kind: "artist"; name: string }
  | { kind: "albums" }
  | { kind: "album"; key: string } // key はアルバムアーティスト＋アルバム名
  | { kind: "songs" }
  | { kind: "playlist"; id: string }
  | { kind: "search"; q: string }
  | { kind: "settings"; section: SettingsSection };

// サイドバーのどの入口を光らせるか。詳しい画面（アルバム・アーティスト）は、入ってきた入口を引き継ぐ。
// 検索から入った画面は、どの入口も光らせない（null）。
export type NavRoot = "recent" | "artists" | "albums" | "songs" | `pl:${string}` | "settings" | null;

// 履歴の 1 件。id は画面ごとのスクロール位置などを覚えるための印（置き換えても変わらない）
export type Entry = { id: number; view: View; root: NavRoot };
export type History = { entries: Entry[]; index: number; nextId: number };

export const HISTORY_LIMIT = 50; // 覚えておく履歴の数（古いものから捨てる）

// 入口そのものの画面なら、その入口を返す。詳しい画面は undefined（入ってきた入口を引き継ぐ）
export function rootOf(view: View): NavRoot | undefined {
  switch (view.kind) {
    case "recent":
    case "artists":
    case "albums":
    case "songs":
      return view.kind;
    case "playlist":
      return `pl:${view.id}`;
    case "settings":
      return "settings";
    case "search":
      return null;
    case "artist":
    case "album":
      return undefined;
  }
}

// 同じ画面か（同じなら、履歴を増やさない）
export function sameView(a: View, b: View): boolean {
  switch (a.kind) {
    case "artist":
      return b.kind === "artist" && a.name === b.name;
    case "album":
      return b.kind === "album" && a.key === b.key;
    case "playlist":
      return b.kind === "playlist" && a.id === b.id;
    case "search":
      return b.kind === "search" && a.q === b.q;
    case "settings":
      return b.kind === "settings" && a.section === b.section;
    default:
      return a.kind === b.kind;
  }
}

export function createHistory(view: View): History {
  return { entries: [{ id: 0, view, root: rootOf(view) ?? null }], index: 0, nextId: 1 };
}

export function currentEntry(history: History): Entry {
  return history.entries[history.index];
}

// 新しい画面へ移る。今と同じ画面なら何もしない。「進む」の先は捨てる。覚えておく数を超えたら古いものから捨てる
export function pushView(history: History, view: View): History {
  const current = currentEntry(history);
  if (sameView(current.view, view)) return history;
  const root = rootOf(view);
  const entry: Entry = { id: history.nextId, view, root: root === undefined ? current.root : root };
  const entries = [...history.entries.slice(0, history.index + 1), entry];
  const drop = Math.max(0, entries.length - HISTORY_LIMIT);
  return { entries: entries.slice(drop), index: entries.length - 1 - drop, nextId: history.nextId + 1 };
}

// 今の画面を置き換える（検索語を打ち直すたびに履歴が増えないように）。id はそのまま
export function replaceView(history: History, view: View): History {
  const current = currentEntry(history);
  if (sameView(current.view, view)) return history;
  const root = rootOf(view);
  const entry: Entry = { id: current.id, view, root: root === undefined ? current.root : root };
  return { ...history, entries: history.entries.map((e, i) => (i === history.index ? entry : e)) };
}

export function canGoBack(history: History): boolean {
  return history.index > 0;
}

export function canGoForward(history: History): boolean {
  return history.index < history.entries.length - 1;
}

export function goBack(history: History): History {
  return canGoBack(history) ? { ...history, index: history.index - 1 } : history;
}

export function goForward(history: History): History {
  return canGoForward(history) ? { ...history, index: history.index + 1 } : history;
}

// 検索をやめる（検索語を消した・Esc）。検索の画面を履歴から外して、検索の前の画面に戻る。
// 検索の前が無ければ（起動してすぐ検索した）、曲の一覧にする。検索の画面でなければ何もしない
export function leaveSearch(history: History): History {
  if (currentEntry(history).view.kind !== "search") return history;
  if (history.index === 0) return replaceView(history, { kind: "songs" });
  return { ...history, entries: history.entries.slice(0, history.index), index: history.index - 1 };
}

// 参照先（サーバー／この端末）を切り替えたあとに開く画面。
// 詳しい画面はもう一方のライブラリには無いので、その種類の一覧に戻す。最近追加した項目が無い参照先なら、アルバムにする
export function viewAfterSourceChange(view: View, hasRecent: boolean): View {
  switch (view.kind) {
    case "artist":
      return { kind: "artists" };
    case "album":
      return { kind: "albums" };
    case "playlist":
      return { kind: "songs" };
    case "recent":
      return hasRecent ? view : { kind: "albums" };
    default:
      return view;
  }
}

// 起動したときに開く画面（前に開いていた入口の一覧だけを覚える。詳しい画面やプレイリストは、無くなっていることがあるので覚えない）
const START_KINDS = ["recent", "artists", "albums", "songs"] as const;
export type StartKind = (typeof START_KINDS)[number];

export function parseStartView(raw: string | null, hasRecent: boolean): View {
  const kind = START_KINDS.find((k) => k === raw) ?? "songs";
  if (kind === "recent" && !hasRecent) return { kind: "albums" };
  return { kind };
}

// 覚えておく入口（入口の一覧を開いているときだけ。それ以外は null で、覚え直さない）
export function startKindOf(view: View): StartKind | null {
  return START_KINDS.find((k) => k === view.kind) ?? null;
}
