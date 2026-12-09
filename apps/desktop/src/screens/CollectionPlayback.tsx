import { useCallback, useRef, useState } from "react";
import { ChevronRightIcon, PlayIcon, QueueIcon, ShuffleIcon } from "../icons";
import { TrackMenu } from "./TrackMenu";
import { t } from "../i18n";

export type CollectionAction = "play" | "shuffle" | "next" | "append";

export function CollectionPlayback({ canPlay, canShuffle, onAction }: {
  canPlay: boolean;
  canShuffle: boolean;
  onAction: (action: CollectionAction) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => {
    setMenu(null);
    if (document.activeElement?.closest('[role="menu"]')) trigger.current?.focus();
  }, []);

  return (
    <div className="lib-collection-playback" role="group" aria-label={t("coll.group")}
      onKeyDown={(event) => { if (menu && event.key === "Tab") closeMenu(); }}>
      <button type="button" className="btn primary" disabled={!canPlay} onClick={() => onAction("play")}>
        <PlayIcon />{t("player.play")}
      </button>
      <button type="button" className="btn" disabled={!canShuffle} onClick={() => onAction("shuffle")}>
        <ShuffleIcon />{t("lib.shufflePlay")}
      </button>
      <button
        ref={trigger}
        type="button"
        className="btn"
        aria-haspopup="menu"
        aria-expanded={!!menu && canPlay}
        disabled={!canPlay}
        onMouseDown={(event) => { if (menu) event.stopPropagation(); }}
        onClick={(event) => {
          if (menu) {
            closeMenu();
            return;
          }
          const bounds = event.currentTarget.getBoundingClientRect();
          setMenu({ x: bounds.left, y: bounds.bottom + 4 });
        }}
      >
        <QueueIcon />{t("lib.queueShort")}<ChevronRightIcon className="lib-queue-chevron" />
      </button>
      {menu && canPlay && (
        <TrackMenu
          {...menu}
          anchor
          onClose={closeMenu}
          entries={[
            { kind: "item", label: t("queueChoice.next"), onSelect: () => onAction("next") },
            { kind: "item", label: t("coll.append"), onSelect: () => onAction("append") },
          ]}
        />
      )}
    </div>
  );
}
