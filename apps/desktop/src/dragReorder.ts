// 対象の行は元の位置に置いたまま、表示だけずらす。行が動いても落とす位置の判定がぶれない。
export function dragDestination(from: number, count: number, y: number, centerAt: (index: number) => number): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (y > centerAt(mid)) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(count - 1, lo > from ? lo - 1 : lo);
}

export function dragScrollSpeed(y: number, top: number, bottom: number): number {
  const edge = Math.min(72, (bottom - top) / 3);
  if (edge <= 0 || y < top || y > bottom) return 0;
  const distance = Math.min(y - top, bottom - y);
  if (distance >= edge) return 0;
  return (y - top < bottom - y ? -1 : 1) * Math.max(1, Math.round(24 * (1 - distance / edge) ** 2));
}

// 元の行と列幅を写す。表の行は表に入れて、曲名やジャケットの位置を保つ。
function floatingRow(source: HTMLElement, width: number) {
  const layer = document.createElement("div");
  layer.className = "reorder-floating";
  layer.style.width = `${width}px`;
  layer.hidden = true;
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");

  const copy = source.cloneNode(true) as HTMLElement;
  copy.classList.remove("dragging", "reorder-lifted", "first-made", "flash");
  copy.removeAttribute("id");
  copy.querySelectorAll("[id]").forEach((child) => child.removeAttribute("id"));
  copy.style.removeProperty("--reorder-offset");
  const table = source.closest("table");
  if (table && source instanceof HTMLTableRowElement && copy instanceof HTMLTableRowElement) {
    const previewTable = table.cloneNode(false) as HTMLTableElement;
    previewTable.removeAttribute("id");
    copy.style.height = `${source.getBoundingClientRect().height}px`;
    const columns = document.createElement("colgroup");
    for (const cell of source.cells) {
      const col = document.createElement("col");
      col.style.width = `${cell.getBoundingClientRect().width}px`;
      columns.append(col);
    }
    previewTable.append(columns);
    previewTable.createTBody().append(copy);
    layer.append(previewTable);
  } else {
    layer.classList.add("navscroll");
    const nav = source.querySelector<HTMLElement>(".nav-pl");
    const copyNav = copy.querySelector<HTMLElement>(".nav-pl");
    if (nav && copyNav) {
      // サイドバーの外へ出すので、そこから継承していた左余白も引き継ぐ。
      copyNav.style.paddingInlineStart = getComputedStyle(nav).paddingInlineStart;
    }
    layer.append(copy);
  }
  document.body.append(layer);
  return layer;
}

// アプリ内では独自の浮いた行を運び、移動先の空きと端でのスクロールを描く。
export function startDragReorder(
  source: HTMLElement,
  scroller: HTMLElement,
  start: { clientX: number; clientY: number; dataTransfer: DataTransfer },
  onMove: (id: string, after: boolean) => void,
): () => void {
  const list = source.parentElement;
  if (!list) return () => {};
  const sourceBox = source.getBoundingClientRect();
  const grabX = Math.min(sourceBox.width, Math.max(0, start.clientX - sourceBox.left));
  const grabY = Math.min(sourceBox.height, Math.max(0, start.clientY - sourceBox.top));
  const centerOffset = sourceBox.height / 2 - grabY;
  const floating = floatingRow(source, sourceBox.width);
  // 標準の半透明画像と二重に出ないよう、透明な画像をネイティブ側に渡す。
  const blank = document.createElement("canvas");
  blank.className = "reorder-native-image";
  blank.width = blank.height = 1;
  document.body.append(blank);
  start.dataTransfer.setDragImage(blank, 0, 0);
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  let pointer: { x: number; y: number } | null = null;
  let frame = 0;
  let shown: HTMLElement[] = [];

  function clearPreview() {
    for (const row of shown) row.style.removeProperty("--reorder-offset");
    shown = [];
    source.classList.remove("reorder-lifted");
  }

  function stop() {
    if (events.signal.aborted) return;
    events.abort();
    cancelAnimationFrame(frame);
    clearPreview();
    floating.remove();
    blank.remove();
    list?.classList.remove("reorder-preview");
  }

  function positionAt(x: number, y: number) {
    if (!list || !source.isConnected) return;
    const area = list.getBoundingClientRect();
    if (x < area.left || x > area.right) return;
    const rows = [...list.querySelectorAll<HTMLElement>(":scope > [data-reorder-id]")];
    const from = rows.indexOf(source);
    if (from < 0 || rows.length < 2) return;
    const first = rows[0];
    const transform = getComputedStyle(first).transform;
    const dy = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
    const origin = first.getBoundingClientRect().top - dy - first.offsetTop;
    const last = rows[rows.length - 1];
    if (y < origin + first.offsetTop || y > origin + last.offsetTop + last.offsetHeight) return;
    const to = dragDestination(from, rows.length, y + centerOffset, (i) => origin + rows[i].offsetTop + rows[i].offsetHeight / 2);
    return { rows, from, to };
  }

  function updatePreview(position: ReturnType<typeof positionAt>) {
    if (!position) {
      clearPreview();
      return;
    }
    const { rows, from, to } = position;
    source.classList.add("reorder-lifted");
    const offsets = new Map<HTMLElement, number>();
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
      if (i === from) continue;
      const row = rows[i];
      const towardSource = rows[i + (from < to ? -1 : 1)];
      offsets.set(row, towardSource.offsetTop - row.offsetTop);
    }
    for (const row of shown) if (!offsets.has(row)) row.style.removeProperty("--reorder-offset");
    for (const [row, offset] of offsets) {
      const value = `${offset}px`;
      if (row.style.getPropertyValue("--reorder-offset") !== value) row.style.setProperty("--reorder-offset", value);
    }
    shown = [...offsets.keys()];
  }

  function scrollFrame() {
    frame = 0;
    if (!pointer) return;
    const box = scroller.getBoundingClientRect();
    const speed = dragScrollSpeed(pointer.y, box.top, box.bottom);
    if (!speed) return;
    const before = scroller.scrollTop;
    scroller.scrollTop += speed;
    if (scroller.scrollTop !== before) updatePreview(positionAt(pointer.x, pointer.y));
    // 表の続きが描かれると、端からさらにスクロールできるようになる。
    frame = requestAnimationFrame(scrollFrame);
  }

  function inside(event: DragEvent) {
    return event.target instanceof Node && scroller.contains(event.target);
  }

  function onDragOver(event: DragEvent) {
    floating.style.transform = `translate3d(${event.clientX - grabX}px, ${event.clientY - grabY}px, 0)`;
    floating.hidden = false;
    if (!inside(event)) {
      pointer = null;
      clearPreview();
      return;
    }
    pointer = { x: event.clientX, y: event.clientY };
    const position = positionAt(pointer.x, pointer.y);
    if (position) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    }
    updatePreview(position);
    if (!frame) frame = requestAnimationFrame(scrollFrame);
  }

  function onDrop(event: DragEvent) {
    const position = inside(event) && positionAt(event.clientX, event.clientY);
    stop();
    if (!position) return;
    event.preventDefault();
    event.stopPropagation();
    const { rows, from, to } = position;
    const id = rows[to].dataset.reorderId;
    if (to !== from && id) onMove(id, to > from);
  }

  list.classList.add("reorder-preview");
  window.addEventListener("dragover", onDragOver, options);
  window.addEventListener("drop", onDrop, options);
  window.addEventListener("dragend", stop, options);
  // ウィンドウの外へ出たあと、最後の位置を使ってスクロールし続けない。
  document.addEventListener("dragleave", (event) => {
    if (!event.relatedTarget && (event.target === document.documentElement || event.target === document.body)) {
      pointer = null;
      floating.hidden = true;
      clearPreview();
    }
  }, options);
  return stop;
}
