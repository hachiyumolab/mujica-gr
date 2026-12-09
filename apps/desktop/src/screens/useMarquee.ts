// タイルの一覧で、何も無いところからドラッグして、四角で囲んだタイルを選ぶ（OS の範囲選択と同じ操作）。
//   ・選べるタイルには data-tile-key="キー" を付けておく
//   ・⌘ / Ctrl / Shift を押しながらドラッグすると、今の選択に足す
//   ・ドラッグせずに何も無いところを押すと、選択を外す
//   ・一覧の上端・下端の近くまでドラッグすると、自動でスクロールする
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { boxFrom, overlaps, type Box } from "./gridView";

const DRAG_START_PX = 4; // これより動いたら、クリックではなくドラッグとみなす
const EDGE_PX = 48; // スクロールする範囲の上下の端から、この距離に入ったら自動でスクロールする

// ここから押し始めたときは、範囲選択を始めない（タイル・ボタン・入力欄・メニュー・表など、それぞれの操作を優先する）
const IGNORE = "[data-tile-key], button, a, input, select, textarea, label, [role='menu'], .selbar, .lib-browse-head, .lib-statusbar, table, [draggable='true']";

type Options = {
  enabled: boolean;
  rootRef: RefObject<HTMLElement | null>; // タイルを探す範囲。押し始めは、これを囲むスクロールの範囲（左右の余白も含む）のどこからでもよい
  getSelected: () => string[]; // 今選んでいるキー（足すときの元）
  onSelect: (keys: string[]) => void; // 選んだキーが変わったとき
  onClear: () => void; // 何も無いところをクリックしたとき
};

export function useMarquee(options: Options) {
  // 画面に出す選択の四角（画面の座標）。ドラッグしていないときは null
  const [band, setBand] = useState<Box | null>(null);
  // ドラッグの途中で呼ばれる関数が、いつも最新の値を使えるように
  const latest = useRef(options);
  latest.current = options;

  function onPointerDown(e: PointerEvent) {
    const { enabled, rootRef } = latest.current;
    if (!enabled || e.button !== 0) return;
    if ((e.target as HTMLElement).closest(IGNORE)) return;
    // 指でなぞるのは画面のスクロール。範囲選択は始めず、何も無いところを軽く押したときに選択を外すだけにする
    if (e.pointerType === "touch") {
      const done = (up: PointerEvent) => {
        window.removeEventListener("pointerup", done);
        window.removeEventListener("pointercancel", done);
        if (up.type === "pointerup" && Math.hypot(up.clientX - e.clientX, up.clientY - e.clientY) < DRAG_START_PX) latest.current.onClear();
      };
      window.addEventListener("pointerup", done);
      window.addEventListener("pointercancel", done);
      return;
    }
    const root = rootRef.current;
    const scroller = root?.closest<HTMLElement>(".content");
    if (!root || !scroller) return;
    // ここで既定の動き（preventDefault）は止めない。止めると、続く mousedown が起きず、
    // 開いているメニューが「外を押したら閉じる」で閉じなくなる（文字の選択は、画面全体の user-select: none で起きない）
    const head = root.querySelector(".lib-browse-head");
    const listTop = (top: number) => Math.max(top, head?.getBoundingClientRect().bottom ?? top);

    const additive = e.metaKey || e.ctrlKey || e.shiftKey;
    const base = additive ? latest.current.getSelected() : [];
    // 押した点は「中身の座標」（スクロールしても動かない）で持つ
    const start = { x: e.clientX, y: e.clientY + scroller.scrollTop };
    let pointer = { x: e.clientX, y: e.clientY };
    let moved = false;
    let dirty = false;
    let frame = 0;

    // 四角を描き直し、重なっているタイルを選ぶ
    const update = () => {
      const scroll = scroller.scrollTop;
      const box = boxFrom(start, { x: pointer.x, y: pointer.y + scroll });
      // 見せる四角は、固定された見出しより下の一覧内に収める。
      const view = scroller.getBoundingClientRect();
      const top = listTop(view.top);
      setBand({
        left: Math.max(box.left, view.left),
        right: Math.min(box.right, view.right),
        top: Math.max(box.top - scroll, top),
        bottom: Math.max(top, Math.min(box.bottom - scroll, view.bottom)),
      });
      const hits = new Set(base);
      for (const el of root.querySelectorAll<HTMLElement>("[data-tile-key]")) {
        const r = el.getBoundingClientRect();
        // data-tile-key を持つものだけを探しているので、キーは必ずある（ジャンルの無い曲の「」も 1 つのキー）
        if (overlaps(box, { left: r.left, right: r.right, top: r.top + scroll, bottom: r.bottom + scroll })) hits.add(el.dataset.tileKey ?? "");
      }
      latest.current.onSelect([...hits]);
    };

    // 毎フレーム：端の近くなら自動でスクロールし、変わっていれば描き直す
    const tick = () => {
      const view = scroller.getBoundingClientRect();
      const top = listTop(view.top);
      let dy = 0;
      if (pointer.y < top + EDGE_PX) dy = -Math.ceil((top + EDGE_PX - pointer.y) / 4);
      else if (pointer.y > view.bottom - EDGE_PX) dy = Math.ceil((pointer.y - (view.bottom - EDGE_PX)) / 4);
      if (dy !== 0) {
        const before = scroller.scrollTop;
        scroller.scrollTop += dy;
        if (scroller.scrollTop !== before) dirty = true;
      }
      if (dirty) {
        dirty = false;
        update();
      }
      frame = requestAnimationFrame(tick);
    };

    const move = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY };
      if (!moved) {
        const dx = ev.clientX - start.x;
        const dy = ev.clientY + scroller.scrollTop - start.y;
        if (Math.hypot(dx, dy) < DRAG_START_PX) return;
        moved = true;
        frame = requestAnimationFrame(tick);
      }
      dirty = true;
    };
    // ホイールでスクロールしたときも、四角を描き直す
    const scrolled = () => {
      if (moved) dirty = true;
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      scroller.removeEventListener("scroll", scrolled);
      cancelAnimationFrame(frame);
      // すばやく払うと、次の描き直し（1/60 秒ほど先）が来る前にボタンが離される。
      // そのままだと選択が一度も当たらないので、離したときに最後の位置で一度だけ当てる
      if (moved && dirty) update();
      setBand(null);
      if (!moved && !additive) latest.current.onClear();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    scroller.addEventListener("scroll", scrolled, { passive: true });
  }

  // 押し始めは、一覧を囲むスクロールの範囲（.content）全体で受ける。
  // 一覧（.lib）だけで受けると、左右の余白から引いたときに始まらない（OS のファイル一覧は、アイコン以外ならどこからでも始められる）
  useEffect(() => {
    const scroller = options.rootRef.current?.closest<HTMLElement>(".content");
    if (!options.enabled || !scroller) return;
    scroller.addEventListener("pointerdown", onPointerDown);
    return () => scroller.removeEventListener("pointerdown", onPointerDown);
    // onPointerDown は、そのときの値を latest から読むので、付け直さなくてよい
  }, [options.enabled, options.rootRef]);

  return { band };
}
