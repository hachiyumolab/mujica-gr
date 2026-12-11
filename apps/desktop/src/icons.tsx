// アプリ全体で使う小さなアイコン（SVG）。
// 文字の記号（▶ ⏮ 🔈 など）はフォントや OS で見た目が変わるので、ボタンには必ずこちらを使う。
// 色は currentColor（親の文字色）に従う。大きさは CSS で決める。
import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

// 線で描くアイコンの共通の設定（ナビのアイコンと同じ太さ・角の丸め）
function Line({ children, ...rest }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

// 塗りで描くアイコンの共通の設定（再生ボタンなど、小さくても形が分かるもの）
function Solid({ children, ...rest }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const PlayIcon = (p: IconProps) => (
  <Solid {...p}>
    <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.4-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />
  </Solid>
);

export const PauseIcon = (p: IconProps) => (
  <Solid {...p}>
    <rect x="6" y="5" width="4" height="14" rx="1.2" />
    <rect x="14" y="5" width="4" height="14" rx="1.2" />
  </Solid>
);

export const PrevIcon = (p: IconProps) => (
  <Solid {...p}>
    <rect x="5" y="5" width="2.4" height="14" rx="1" />
    <path d="M19 6.2v11.6a1 1 0 0 1-1.55.83L9.3 13.2a1.4 1.4 0 0 1 0-2.4l8.15-5.43A1 1 0 0 1 19 6.2z" />
  </Solid>
);

export const NextIcon = (p: IconProps) => (
  <Solid {...p}>
    <rect x="16.6" y="5" width="2.4" height="14" rx="1" />
    <path d="M5 6.2v11.6a1 1 0 0 0 1.55.83l8.15-5.43a1.4 1.4 0 0 0 0-2.4L6.55 5.37A1 1 0 0 0 5 6.2z" />
  </Solid>
);

export const VolumeIcon = (p: IconProps & { level: number }) => {
  const { level, ...rest } = p;
  return (
    <Line {...rest}>
      <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" />
      {level === 0 && <path d="M16 9.5l5 5M21 9.5l-5 5" />}
      {level > 0 && <path d="M15.5 9.2a4 4 0 0 1 0 5.6" />}
      {level > 0.5 && <path d="M18.3 6.6a7.6 7.6 0 0 1 0 10.8" />}
    </Line>
  );
};

// 音の出力先（スピーカーの箱と、その上の音の波）
export const OutputIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="6" y="9" width="12" height="12" rx="2" />
    <circle cx="12" cy="15.5" r="2.2" />
    <path d="M8.5 5.5a5 5 0 0 1 7 0M6 3a8.5 8.5 0 0 1 12 0" />
  </Line>
);

export const MoreIcon = (p: IconProps) => (
  <Solid {...p}>
    <circle cx="5.5" cy="12" r="1.7" />
    <circle cx="12" cy="12" r="1.7" />
    <circle cx="18.5" cy="12" r="1.7" />
  </Solid>
);

export const SearchIcon = (p: IconProps) => (
  <Line {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M20 20l-4.2-4.2" />
  </Line>
);

export const PlusIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M12 5v14M5 12h14" />
  </Line>
);

export const HistoryIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M3 12a9 9 0 1 0 2.2-5.9L3 9m0-5v5h5m4-2v5l3 2" />
  </Line>
);

// ゲーム（ゲームパッド：十字キーとボタン）
export const GameIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M7 7h10a4 4 0 0 1 3.9 4.9l-.8 3.6a2.4 2.4 0 0 1-4 1.2L14 15h-4l-2.1 1.7a2.4 2.4 0 0 1-4-1.2l-.8-3.6A4 4 0 0 1 7 7zM8 10v3M6.5 11.5h3M15.5 10.5h.01M17.5 12.5h.01" />
  </Line>
);

export const BackIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M15 6l-6 6 6 6" />
  </Line>
);

export const NoteIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </Line>
);

export const WarningIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M12 4l9 16H3z" />
    <path d="M12 10v4M12 17h.01" />
  </Line>
);

// 端末に保存済み（オフラインで聴ける）の印
export const DownloadedIcon = (p: IconProps) => (
  <Line {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5v8M8.5 12.5l3.5 3.5 3.5-3.5" />
  </Line>
);

export const SavedOnDeviceIcon = (p: IconProps) => (
  <Line {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12 2.5 2.5L16 9" />
  </Line>
);

export const TrashIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M4.5 7h15M9 7V4.5h6V7m3 0-.8 12.5H6.8L6 7m4 3.5V16m4-5.5V16" />
  </Line>
);

export const StorageIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
    <path d="M3.5 13h17m-13 2.75h.25" />
  </Line>
);

// 再生中の行に出す「音が鳴っている」印（CSS でバーを動かす）
export const EqIcon = (p: IconProps & { playing: boolean }) => {
  const { playing, className, ...rest } = p;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={[className, "eq", playing && "eq-on"].filter(Boolean).join(" ")}
      {...rest}
    >
      <rect className="eq-bar" x="4" y="6" width="4" height="14" rx="1" />
      <rect className="eq-bar" x="10" y="6" width="4" height="14" rx="1" />
      <rect className="eq-bar" x="16" y="6" width="4" height="14" rx="1" />
    </svg>
  );
};

export const FolderIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
  </Line>
);

export const FileIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
    <path d="M14 3v5h5" />
  </Line>
);

export const UploadIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M12 16V4M7 9l5-5 5 5" />
    <path d="M5 20h14" />
  </Line>
);

export const ImportIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M12 3v12M7 10l5 5 5-5" />
    <path d="M5 21h14" />
  </Line>
);

export const ChevronRightIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M9 6l6 6-6 6" />
  </Line>
);

// 並び順（上下の矢印）
export const SortIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4" />
  </Line>
);

// 表で表示（横線の並び）
export const ListIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
  </Line>
);

// タイルで表示（四角の並び）
export const GridIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
  </Line>
);

// 閉じる（×）
export const CloseIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Line>
);

export const CheckIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Line>
);

export const ShuffleIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M16 4h4v4M20 4l-6.5 6.5M4 20l6-6M16 20h4v-4M20 20L4 4" />
  </Line>
);

// オートミックス（前の曲の音が下がり、次の曲の音が上がって入れ替わる 2 本の線）
// D.P.G.K.モード（大きいきらめきと、小さいきらめき）
export const SparkleIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M10 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z" />
    <path d="M18.5 14.5c.3 1.6 1 2.3 2.5 2.5-1.5.2-2.2.9-2.5 2.5-.3-1.6-1-2.3-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5z" />
  </Line>
);

export const AutoMixIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M3 7c6 0 8 10 18 10M3 17c6 0 8-10 18-10" />
  </Line>
);

// リピート（one が真なら「1 曲だけ」の印の 1 を中に描く）
export const RepeatIcon = (p: IconProps & { one?: boolean }) => {
  const { one, ...rest } = p;
  return (
    <Line {...rest}>
      <path d="M17 2l3 3-3 3" />
      <path d="M4 11V9a4 4 0 0 1 4-4h12" />
      <path d="M7 22l-3-3 3-3" />
      <path d="M20 13v2a4 4 0 0 1-4 4H4" />
      {one && <path d="M11.2 10.6l1.3-.9v5" strokeWidth={1.6} />}
    </Line>
  );
};

// 再生キュー（並んだ線と再生の印）
export const QueueIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M4 6h11M4 11h11M4 16h7" />
    <path d="M16 14.5v6l4.5-3z" />
  </Line>
);

// ===== サイドバー（ライブラリ・プレイリスト・設定） =====

// アルバム（ジャケットとレコード）
// ホーム（家）
// ライブラリ：棚に並んだ本（縦の 2 冊と、斜めに立てかけた 1 冊）
export const LibraryIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M5 4v16M9.5 4v16" />
    <path d="m14 5 5.5 14.5" />
  </Line>
);

export const HomeIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M3 11.5 12 4l9 7.5" />
    <path d="M5.5 10v9.5a1 1 0 0 0 1 1H10v-5.5h4v5.5h3.5a1 1 0 0 0 1-1V10" />
  </Line>
);

export const AlbumIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="3" y="4" width="14" height="16" rx="2" />
    <circle cx="10" cy="12" r="3" />
    <path d="M17 7.5a5 5 0 0 1 0 9" />
  </Line>
);

// アーティスト（人）
export const ArtistIcon = (p: IconProps) => (
  <Line {...p}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 20c0-3.6 3.6-6 8-6s8 2.4 8 6" />
  </Line>
);

// ジャンル（札）
export const GenreIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M3 12V4.5A1.5 1.5 0 0 1 4.5 3H12l9 9-9 9z" />
    <circle cx="8" cy="8" r="1.5" />
  </Line>
);

// プレイリスト（並んだ線と音符）
export const PlaylistIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M4 6h12M4 11h12M4 16h6" />
    <path d="M17 19.5V13l4-1" />
    <circle cx="15.5" cy="19.5" r="1.5" />
  </Line>
);

// お気に入り（ハート）とスター（星）。filled で塗りつぶす（付いているとき）。付いていないときは線だけ
export const HeartIcon = ({ filled, ...p }: IconProps & { filled?: boolean }) => (
  <Line {...p} fill={filled ? "currentColor" : "none"}>
    <path d="M20.5 9c0 4.4-8.5 9.5-8.5 9.5S3.5 13.4 3.5 9a4.2 4.2 0 0 1 8.5-.7 4.2 4.2 0 0 1 8.5.7Z" />
  </Line>
);

export const StarIcon = ({ filled, ...p }: IconProps & { filled?: boolean }) => (
  <Line {...p} fill={filled ? "currentColor" : "none"}>
    <path d="M12 3.6l2.55 5.2 5.75.83-4.16 4.05.98 5.72L12 16.7l-5.12 2.7.98-5.72L3.7 9.63l5.75-.83Z" />
  </Line>
);

export const CalendarIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2" />
  </Line>
);

// 設定（6 つの歯をそろえ、小さく表示しても中心の穴が見えるようにする）
export const GearIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M9.6 5.75 10.44 3.14H13.56L14.4 5.75 16.22 6.79 18.89 6.21 20.46 8.92 18.62 10.95V13.05L20.46 15.08 18.89 17.79 16.22 17.21 14.4 18.25 13.56 20.86H10.44L9.6 18.25 7.78 17.21 5.11 17.79 3.54 15.08 5.38 13.05V10.95L3.54 8.92 5.11 6.21 7.78 6.79Z" />
    <circle cx="12" cy="12" r="2.9" />
  </Line>
);
