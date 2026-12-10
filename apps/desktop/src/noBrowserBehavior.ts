// アプリの画面を、Web ページではなく「アプリ」として振る舞わせる。
// 画面は WebView（ブラウザの部品）で描いているので、そのままだと次のような「ブラウザ特有の動作」が出てしまう。
//   ・⌘A で画面の文字が全部選ばれる（文字のドラッグ選択は index.css の user-select で止めている）
//   ・右クリックで「再読み込み」「検証」などの既定のメニューが出る
//   ・ファイルを窓に落とすと、そのファイルのページへ移ってしまう
//   ・ピンチや Ctrl＋ホイールで、画面全体が拡大・縮小する
//   ・⌘P（印刷）・⌘S（保存）・⌘R／F5（再読み込み）が効く
//   ・F3・⌘F で、ブラウザの「ページ内検索」の欄が出る
// 入力欄（検索・名前の入力など）と <code>（コピーしたい文字）の中だけは、通常どおり使えるままにする。

// 文字を扱う場所か（ここでは、ブラウザ本来の動作を残す）
function isEditable(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  return !!el?.closest("input, textarea, select, code") || (el instanceof HTMLElement && el.isContentEditable);
}

export function installNoBrowserBehavior(): () => void {
  // 右クリック：入力欄以外では、ブラウザの既定のメニューを出さない（曲の行などは、自分のメニューを開く）
  const onContextMenu = (e: MouseEvent) => {
    if (!isEditable(e.target)) e.preventDefault();
  };

  // ファイルの落とし込み：窓にファイルを落としても、ページが切り替わらないようにする
  // （取り込みはアプリの操作で行う。曲の並べ替えなど、アプリ内のドラッグには影響しない）
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  const onDragOver = (e: DragEvent) => {
    if (hasFiles(e)) e.preventDefault();
  };
  const onDrop = (e: DragEvent) => {
    if (hasFiles(e)) e.preventDefault();
  };

  // ピンチ・Ctrl＋ホイールでの拡大縮小
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey) e.preventDefault();
  };
  const onGesture = (e: Event) => e.preventDefault(); // WebKit のピンチ操作

  // ブラウザのショートカット
  const onKeyDown = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    // ⌘A：入力欄以外では「画面の文字を全部選ぶ」を止める（曲の全選択は、ライブラリ画面が自分で行う）
    if (mod && key === "a" && !isEditable(e.target)) e.preventDefault();
    // ⌘P 印刷／⌘S 保存／⌘U ソースの表示
    if (mod && (key === "p" || key === "s" || key === "u")) e.preventDefault();
    // ブラウザのページ内検索（F3・⌘F・⌘G）。⌘F は、ライブラリ画面が自分の検索欄へ移るのに使う
    if (e.key === "F3" || (mod && (key === "f" || key === "g"))) e.preventDefault();
    // ⌘R・F5 の再読み込み（開発中は、開発者が画面を読み直せるように残す）
    if (!import.meta.env.DEV && ((mod && key === "r") || e.key === "F5")) e.preventDefault();
  };

  window.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("drop", onDrop);
  window.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("gesturestart", onGesture);
  window.addEventListener("gesturechange", onGesture);
  window.addEventListener("keydown", onKeyDown);
  return () => {
    window.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("drop", onDrop);
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("gesturestart", onGesture);
    window.removeEventListener("gesturechange", onGesture);
    window.removeEventListener("keydown", onKeyDown);
  };
}
