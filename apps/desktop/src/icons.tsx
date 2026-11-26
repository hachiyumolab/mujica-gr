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

// ===== ナビ・設定のアイコン（サイドバーと設定の項目に使う。線の太さは他と同じ） =====

// 最近追加した項目（時計）
export const ClockIcon = (p: IconProps) => (
  <Line {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Line>
);

// アーティスト（マイク。Apple Music と同じ見立て）
export const MicIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
  </Line>
);

// アルバム（ジャケットとレコード）
export const AlbumIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="12" cy="12" r="0.9" />
  </Line>
);

// プレイリスト（並んだ線と音符）
export const PlaylistIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M4 6h11M4 10.5h11M4 15h6" />
    <circle cx="16.5" cy="17" r="2.5" />
    <path d="M19 17V8.5l2.5-0.8" />
  </Line>
);

// 設定（つまみの並んだ調整の印）
export const SettingsIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M4 6h16M4 12h16M4 18h16" />
    <circle cx="9" cy="6" r="1.8" fill="currentColor" stroke="none" />
    <circle cx="15" cy="12" r="1.8" fill="currentColor" stroke="none" />
    <circle cx="8" cy="18" r="1.8" fill="currentColor" stroke="none" />
  </Line>
);

// サーバー（重なった箱）
export const ServerIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="4" y="4" width="16" height="6.5" rx="1.5" />
    <rect x="4" y="13.5" width="16" height="6.5" rx="1.5" />
    <path d="M7.5 7.25h.01M7.5 16.75h.01" strokeWidth={2.6} />
  </Line>
);

// この端末（ノートパソコン）
export const LaptopIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="5" y="5" width="14" height="10" rx="1.5" />
    <path d="M3 18.5h18" />
  </Line>
);

// 閉じる・外す（×）
export const CloseIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Line>
);

// 同期（回る矢印）
export const SyncIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M19.5 10.5A7.5 7.5 0 0 0 6.2 7.2L4.5 9" />
    <path d="M4.5 4.5V9H9" />
    <path d="M4.5 13.5a7.5 7.5 0 0 0 13.3 3.3l1.7-1.8" />
    <path d="M19.5 19.5V15H15" />
  </Line>
);

// キーボード
export const KeyboardIcon = (p: IconProps) => (
  <Line {...p}>
    <rect x="3" y="6" width="18" height="12" rx="2" />
    <path d="M7 10h.01M10.5 10h.01M14 10h.01M17 10h.01M8 14h8" strokeWidth={2} />
  </Line>
);

// 情報（丸の中の i）
export const InfoIcon = (p: IconProps) => (
  <Line {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5" />
    <path d="M12 7.6h.01" strokeWidth={2.4} />
  </Line>
);

// 表示（明暗の半分ずつ）
export const ContrastIcon = (p: IconProps) => (
  <Line {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none" />
  </Line>
);

// 接続（つながった鎖）
export const LinkIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2" />
    <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2" />
  </Line>
);

// 三本線（狭い幅でサイドバーを開く）
export const MenuIcon = (p: IconProps) => (
  <Line {...p}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Line>
);

// 太陽と月（テーマの切り替え。今の見た目を表す）
export const SunIcon = (p: IconProps) => (
  <Line {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4" />
  </Line>
);

export const MoonIcon = (p: IconProps) => (
  <Solid {...p}>
    <path d="M20.5 13.3A8.5 8.5 0 1 1 10.7 3.5a6.8 6.8 0 0 0 9.8 9.8z" />
  </Solid>
);
