// 表の列見出しが、スクロールする本文の中で上に止まる（sticky）画面の、行の切り取り。
// 背景を見せるスキンでは、列見出しは透明なので、見出しの下に入った行の文字が、見出しの文字と重なって見える。
// 見出しを塗って隠すのではなく、見出しの下端より上に来た行を、表示の範囲から外す（そこには、背景だけが見える）。
import { useEffect, useState } from "react";

// 左右と下は、行の外にはみ出す枠（キーボードで選んだときの線など）を切らないよう、少し広げておく
const SIDE_ROOM_PX = 8;

/**
 * 行のまとまり（tbody）に付ける切り取り。
 * headBottom：止まっている列見出しの下端、bodyTop：行のまとまりの上端（どちらも画面の上からの位置）。
 * 見出しにかかっていなければ、切り取らない（空文字）。
 */
export function stickyHeadClip(headBottom: number, bodyTop: number): string {
  const cut = Math.round(headBottom - bodyTop);
  if (!(cut > 0)) return "";
  return `inset(${cut}px -${SIDE_ROOM_PX}px -${SIDE_ROOM_PX}px -${SIDE_ROOM_PX}px)`;
}

/** 表（table）に ref として渡す。スクロールや表の大きさが変わるたびに、切り取りを計算し直す */
export function useStickyHeadClip() {
  const [table, setTable] = useState<HTMLTableElement | null>(null);

  useEffect(() => {
    if (!table) return;
    // スクロールするのは、本文（.content）。見当たらなければ、画面全体のスクロールを見る
    const scroller: HTMLElement | Window = table.closest<HTMLElement>(".content") ?? window;
    let frame = 0;
    const update = () => {
      frame = 0;
      const body = table.tBodies[0];
      // 列見出しを本文の外に描いている一覧のページでは、表の中に見出しがない。行は本文の端で切れるので、何もしない
      const head = table.tHead?.querySelector("th");
      if (!body) return;
      body.style.clipPath = head ? stickyHeadClip(head.getBoundingClientRect().bottom, body.getBoundingClientRect().top) : "";
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // 行が増えた・上の見出し（ジャケットなど）の高さが変わったときも、計算し直す
    const observer = new ResizeObserver(schedule);
    observer.observe(table);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer.disconnect();
      const body = table.tBodies[0];
      if (body) body.style.clipPath = "";
    };
  }, [table]);

  return setTable;
}
