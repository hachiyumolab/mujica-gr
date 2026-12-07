// 並び替えのつまみ（≡）
import { t } from "../i18n";
import type { useQueueReorder } from "./useQueueReorder";
import "./QueueGrip.css";

export function QueueGrip({ id, title, reorder }: { id: number; title: string; reorder: ReturnType<typeof useQueueReorder> }) {
  const label = t("queue.reorder", { title });
  return (
    <button type="button" className="queue-grip" aria-label={label} title={label} data-swipe-ignore=""
      onPointerDown={(event) => reorder.start(event, id)} onKeyDown={(event) => reorder.key(event, id)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14" /></svg>
    </button>
  );
}
