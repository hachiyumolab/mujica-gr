import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { PlayIcon, PlusIcon } from "../icons";
import { rankedListens, rediscoverTracks, trackKey, type Listen, type PastList, type Period, type RankingKind, type TrackMemory } from "../listening/listeningData";
import { todayKey } from "./homeData";
import { ReflectionDateFilter } from "./ReflectionFilters";
import { ChoiceSelect } from "./ChoiceSelect";
import "./Reflection.css";

const SECTIONS = {
  history: "再生履歴",
  rankings: "よく聴いた音楽",
  past: "過去のプレイリスト",
} as const;
export type ReflectionTab = keyof typeof SECTIONS;

const PERIODS = [
  { id: "month", label: "今月" }, { id: "year", label: "今年" }, { id: "all", label: "すべて" },
] as const;
const RANKING_KINDS = [
  { id: "track", label: "曲" }, { id: "artist", label: "アーティスト" }, { id: "album", label: "アルバム" },
] as const;

type Props = {
  headSlot?: HTMLElement | null; // ページ名とタブを置く場所（スクロールする本文の外）
  tab: ReflectionTab;
  onTab: (tab: ReflectionTab) => void;
  listens: Listen[];
  past: PastList[];
  ready: boolean;
  failed: boolean;
  available: (track: TrackMemory) => boolean;
  addable: (track: TrackMemory) => boolean;
  onPlay: (tracks: TrackMemory[]) => void;
  onAdd: (track: TrackMemory) => void;
};

const dateFormat = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric" });
const timeFormat = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit" });

function dateRange(start: number, end: number) {
  const from = dateFormat.format(start);
  return todayKey(new Date(start)) === todayKey(new Date(end)) ? from : `${from}〜${dateFormat.format(end)}`;
}

function TrackLabel({ track }: { track: TrackMemory }) {
  return <span className="reflection-track"><strong>{track.title}</strong><span>{track.artist}</span></span>;
}

export function Reflection({ headSlot, tab, onTab, listens, past, ready, failed, available, addable, onPlay, onAdd }: Props) {
  const [date, setDate] = useState("");
  const [dayLimit, setDayLimit] = useState(14);
  const [period, setPeriod] = useState<Period>("year");
  const [kind, setKind] = useState<RankingKind>("track");
  const historyDays = useMemo(() => new Set(listens.map(({ startedAt }) => todayKey(new Date(startedAt)))), [listens]);
  const days = useMemo(() => {
    if (tab !== "history") return [];
    const groups = new Map<string, Listen[]>();
    for (const listen of [...listens].sort((a, b) => b.startedAt - a.startedAt)) {
      const day = todayKey(new Date(listen.startedAt));
      if (date && day !== date) continue;
      const group = groups.get(day) ?? [];
      if (!groups.has(day)) groups.set(day, group);
      group.push(listen);
    }
    return [...groups].map(([day, group]) => ({ day, group: group.reverse() }));
  }, [date, listens, tab]);
  const rankings = useMemo(() => tab === "rankings" ? rankedListens(listens, period, kind) : [], [kind, listens, period, tab]);
  const rediscover = useMemo(() => tab === "rankings" ? rediscoverTracks(listens) : [], [listens, tab]);
  const oldFavorites = rediscover.filter(({ track }) => available(track)).slice(0, 5);

  // ページ名とタブは、スクロールする本文の外（上部のバーのすぐ下）に描く（設定・一覧のページと同じ）
  const head = (
    <div className="reflection-head">
      <h1 className="page-title">振り返り</h1>
      <nav className="set-tabs reflection-tabs" aria-label="振り返りの項目">
        {(Object.keys(SECTIONS) as ReflectionTab[]).map((section) => (
          <button key={section} type="button" className={section === tab ? "set-tab on" : "set-tab"}
            aria-current={section === tab ? "page" : undefined} onClick={() => onTab(section)}>
            {SECTIONS[section]}
          </button>
        ))}
      </nav>
    </div>
  );

  return (
    <div className="reflection">
      {headSlot ? createPortal(head, headSlot) : head}

      {failed && <p className="reflection-empty" role="status">この端末の記録を読み込むか保存することができませんでした。</p>}
      {!ready && !failed && <p className="reflection-empty" role="status">記録を読み込んでいます。</p>}
      {ready && tab === "history" && (
        <>
          {listens.length > 0 && (
            <div className="reflection-filters">
              <ReflectionDateFilter value={date} onChange={setDate} historyDays={historyDays} />
              {date && <button type="button" className="btn" onClick={() => setDate("")}>すべての日付</button>}
            </div>
          )}
          {days.length === 0 && <p className="reflection-empty">{date ? "この日の再生履歴はありません。" : "曲を再生すると、ここに履歴が残ります。"}</p>}
          {days.slice(0, dayLimit).map(({ day, group }) => (
            <section className="reflection-card" key={day}>
              <header>
                <h2>{dateFormat.format(group[0].startedAt)}</h2>
                <button className="btn" type="button" disabled={!group.some(({ track }) => available(track))}
                  onClick={() => onPlay(group.map(({ track }) => track))}><PlayIcon />この日の曲を再生</button>
              </header>
              <ul className="reflection-rows">
                {group.map(({ id, track, startedAt }) => (
                  <li key={id}>
                    <time dateTime={new Date(startedAt).toISOString()}>{timeFormat.format(startedAt)}</time>
                    <TrackLabel track={track} />
                    <button type="button" className="btn" disabled={!available(track)}
                      aria-label={`${track.title}を再生`} onClick={() => onPlay([track])}><PlayIcon /></button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {days.length > dayLimit && <button type="button" className="btn" onClick={() => setDayLimit(dayLimit + 14)}>前の日付を表示</button>}
        </>
      )}

      {ready && tab === "rankings" && (
        <>
          <div className="reflection-filters">
            <ChoiceSelect label="期間" value={period} options={PERIODS} onChange={setPeriod} />
            <ChoiceSelect label="集計単位" value={kind} options={RANKING_KINDS} onChange={setKind} />
          </div>
          {rankings.length === 0 ? <p className="reflection-empty">この期間に集計された再生はまだありません。</p> : (
            <section className="reflection-card" aria-label="再生回数のランキング">
              <ol className="reflection-rows">
                {rankings.slice(0, 50).map(({ key, label, detail, count, track }, index) => (
                  <li key={key}>
                    <span className="reflection-rank">{index + 1}</span>
                    <span className="reflection-track"><strong>{label}</strong>{detail && <span>{detail}</span>}</span>
                    <span className="reflection-count">{count}回</span>
                    {track && <button type="button" className="btn" disabled={!available(track)} aria-label={`${label}を再生`}
                      onClick={() => onPlay([track])}><PlayIcon /></button>}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {oldFavorites.length > 0 && (
            <section className="reflection-card">
              <header><h2>久しぶりに聴く</h2></header>
              <ul className="reflection-rows">
                {oldFavorites.map(({ track, last }) => (
                  <li key={trackKey(track)}>
                    <TrackLabel track={track} />
                    <time dateTime={new Date(last).toISOString()}>最後に聴いた日 {dateFormat.format(last)}</time>
                    <button type="button" className="btn" aria-label={`${track.title}を再生`} onClick={() => onPlay([track])}><PlayIcon /></button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {ready && tab === "past" && (
        <>
          {past.length === 0 && <p className="reflection-empty">「マイブーム」を新しいリストに切り替えると、ここに過去の選曲が残ります。</p>}
          {past.map((session) => (
            <details className="reflection-card reflection-past" key={session.id}>
              <summary>{dateRange(session.startedAt, session.endedAt)} <span>{session.tracks.length}曲</span></summary>
              <div className="reflection-actions">
                <button type="button" className="btn" disabled={!session.tracks.some(available)}
                  onClick={() => onPlay(session.tracks)}><PlayIcon />このリストを再生</button>
              </div>
              <ol className="reflection-rows">
                {session.tracks.map((track) => (
                  <li key={track.id}>
                    <TrackLabel track={track} />
                    <button type="button" className="btn" aria-label={`${track.title}をマイブームに追加`} disabled={!addable(track)}
                      onClick={() => onAdd(track)}><PlusIcon />追加</button>
                  </li>
                ))}
              </ol>
            </details>
          ))}
        </>
      )}
    </div>
  );
}
