// 曲のお気に入り（ハート）とスター（星）のボタン。押すたびに付ける・外すを切り替える。
// 付いていないときは線だけ、付いているときは塗りつぶす。付けた瞬間だけ弾む（D.P.G.K. では、光の演出も出る：DopagakiTrail）
import { useState } from "react";
import { useLibrary } from "../library/LibraryContext";
import type { TrackMark } from "../listening/listeningData";
import { HeartIcon, StarIcon } from "../icons";
import { t } from "../i18n";
import { describeError } from "../qiDrive/errors";
import "./TrackMarks.css";

const LABELS: Record<TrackMark, { on: "mark.unlike" | "mark.unstar"; off: "mark.like" | "mark.star" }> = {
  like: { on: "mark.unlike", off: "mark.like" },
  star: { on: "mark.unstar", off: "mark.star" },
};

export function MarkButton({ mark, trackId, className, onNotice }: {
  mark: TrackMark;
  trackId: string;
  className?: string;
  onNotice?: (text: string) => void;
}) {
  const { byId, marks, canMark, toggleMark } = useLibrary();
  const on = marks[mark].has(trackId);
  const [pop, setPop] = useState(0); // 付けた回数（弾む動きを、押すたびに最初から動かす）
  const [busy, setBusy] = useState(false);
  const label = t(on ? LABELS[mark].on : LABELS[mark].off);
  const Icon = mark === "like" ? HeartIcon : StarIcon;
  return (
    <button type="button" className={["mark", `mark-${mark}`, on && "on", className].filter(Boolean).join(" ")}
      data-dopa={mark} aria-pressed={on} aria-label={label} title={label} disabled={!canMark || busy || !byId.has(trackId)}
      // 曲の行の中に置くので、行の選択・長押し・再生に伝えない
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={async (event) => {
        event.stopPropagation();
        setBusy(true);
        try {
          if (await toggleMark(mark, trackId)) setPop((n) => n + 1);
        } catch (error) {
          onNotice?.(t("lib.changeFailed", { error: describeError(String(error)) }));
        } finally {
          setBusy(false);
        }
      }}>
      <Icon key={pop} filled={on} className={pop && on ? "mark-pop" : undefined} />
    </button>
  );
}

// ハートと星を並べる
export function TrackMarks({ trackId, className, onNotice }: { trackId: string; className?: string; onNotice?: (text: string) => void }) {
  return (
    <span className={className ? `marks ${className}` : "marks"}>
      <MarkButton mark="like" trackId={trackId} onNotice={onNotice} />
      <MarkButton mark="star" trackId={trackId} onNotice={onNotice} />
    </span>
  );
}
