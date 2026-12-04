// ページの移動の履歴（戻る・進む）。画面の状態とは切り離した、ただの計算。
// 履歴は「見たページの並び」と「いま何番目か」でできている。途中に戻ってから別のページへ移ると、その先（進む側）は捨てる。
// これは Web ブラウザの「戻る・進む」と同じ考え方。

export type History<T> = { stack: T[]; index: number };

export const HISTORY_MAX = 100; // 覚えておくページの数（古いものから捨てる）

export function newHistory<T>(first: T): History<T> {
  return { stack: [first], index: 0 };
}

export function currentOf<T>(h: History<T>): T {
  return h.stack[h.index];
}

export const canGoBack = <T>(h: History<T>) => h.index > 0;
export const canGoForward = <T>(h: History<T>) => h.index < h.stack.length - 1;

// 新しいページへ移る。今と同じページなら何もしない。進む側の履歴は捨てる
export function pushPage<T>(h: History<T>, page: T, same: (a: T, b: T) => boolean): History<T> {
  if (same(currentOf(h), page)) return h;
  const stack = [...h.stack.slice(0, h.index + 1), page].slice(-HISTORY_MAX);
  return { stack, index: stack.length - 1 };
}

// 今のページを、履歴を増やさずに置き換える（ページの中の自動的な切り替えなど。戻る先に、意味のないページを残さない）
export function replacePage<T>(h: History<T>, page: T): History<T> {
  const stack = h.stack.slice();
  stack[h.index] = page;
  return { stack, index: h.index };
}

// 無くなったページ（消したプレイリストなど）を、履歴から取り除く。「戻る」「進む」で、無いページに着かないように
// （Finder も、消したフォルダーには戻らない）。今のページが無くなったときは、その手前に残っているページを今にする。
// 取り除いたあとに同じページが続いたら、1 つにまとめる（「戻る」を押しても何も変わらない段を作らない）
export function removePages<T>(h: History<T>, gone: (page: T) => boolean, same: (a: T, b: T) => boolean): History<T> {
  const stack: T[] = [];
  let index = 0;
  h.stack.forEach((page, i) => {
    if (!gone(page) && !(stack.length > 0 && same(stack[stack.length - 1], page))) stack.push(page);
    // 今のページまでに残ったページのうち、最後のものを今にする
    if (i === h.index) index = Math.max(0, stack.length - 1);
  });
  if (stack.length === 0) return h; // 全部が無くなることは無いが、念のため元のまま
  return stack.length === h.stack.length ? h : { stack, index };
}

export function goBack<T>(h: History<T>): History<T> {
  return canGoBack(h) ? { stack: h.stack, index: h.index - 1 } : h;
}

export function goForward<T>(h: History<T>): History<T> {
  return canGoForward(h) ? { stack: h.stack, index: h.index + 1 } : h;
}

// 押されたキーやボタンが「戻る」「進む」のどれか（どれでもなければ null）。
//   Mac：⌘[ と ⌘]（Finder・Safari・Apple Music と同じ）  Windows：Alt＋← と Alt＋→（ブラウザと同じ）
//   マウスの「戻る」「進む」ボタンは、別に button の 3 と 4 で受ける
export function historyActionOf(
  e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): "back" | "forward" | null {
  if (e.shiftKey) return null;
  if (e.metaKey && !e.altKey && !e.ctrlKey) {
    if (e.key === "[") return "back";
    if (e.key === "]") return "forward";
  }
  if (e.altKey && !e.metaKey && !e.ctrlKey) {
    if (e.key === "ArrowLeft") return "back";
    if (e.key === "ArrowRight") return "forward";
  }
  return null;
}
