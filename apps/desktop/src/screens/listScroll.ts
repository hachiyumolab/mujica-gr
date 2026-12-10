// 検索・絞り込み・並べ替えで一覧の中身が変わったら、一番上から見せる。
// 下までスクロールしたまま検索すると、位置だけが残り、結果は画面の遥か上に出て「何も無い」ように見えるため。
// ただし、別のページへ移った・戻ったとき（App が覚えた位置に戻す）は、ここでは動かさない。
import { useLayoutEffect, useRef, type RefObject } from "react";

// 一覧の条件。page：どのページか（ライブラリの種類と、開いているアルバムなど）／filter：そのページの中身を決める条件
export type ListCondition = { page: string; filter: string };

// 同じページのまま、条件だけが変わったときに、一番上へ戻す
export function shouldScrollTop(prev: ListCondition | null, next: ListCondition): boolean {
  return prev !== null && prev.page === next.page && prev.filter !== next.filter;
}

// 条件が変わったら、一覧を包むスクロールの入れ物（.content。無ければ画面全体）を一番上へ戻す。
// own が真なら、root そのものがスクロールの入れ物（小さな窓の中の一覧など）。
// 描く前（useLayoutEffect）に戻すので、古い位置に新しい結果が一瞬出ることもない
export function useScrollTopOnFilter(root: RefObject<HTMLElement | null>, page: string, filter: string, own = false) {
  const last = useRef<ListCondition | null>(null);
  useLayoutEffect(() => {
    const next = { page, filter };
    if (shouldScrollTop(last.current, next)) {
      const scroller = own ? root.current : root.current?.closest<HTMLElement>(".content");
      if (scroller) scroller.scrollTop = 0;
      else if (!own) window.scrollTo(0, 0);
    }
    last.current = next;
  }, [root, page, filter, own]);
}
