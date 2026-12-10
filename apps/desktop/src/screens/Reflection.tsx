import { useMemo, useRef, useState } from "react";
import { useScrollTopOnFilter } from "./listScroll";
import { createPortal } from "react-dom";
import { PlayIcon, PlusIcon } from "../icons";
import { rankedListens, rediscoverTracks, trackKey, type Listen, type PastList, type Period, type RankingKind, type TrackMemory } from "../listening/listeningData";
import { todayKey } from "./homeData";
import { ReflectionDateFilter } from "./ReflectionFilters";
import { ChoiceSelect } from "./ChoiceSelect";
import "./Reflection.css";
import { currentLocale, dateFormat as dateFormatter, t } from "../i18n";
import { formatArtists } from "./libraryData";

const SECTIONS = {
  history: "ref.history",
  rankings: "ref.rankings",
  past: "ref.past",
} as const;
export type ReflectionTab = keyof typeof SECTIONS;

// 名前は、描くときに今の言語にする
const PERIODS = [
  { id: "month", label: "ref.thisMonth" }, { id: "year", label: "ref.thisYear" }, { id: "all", label: "ref.allTime" },
] as const;
const RANKING_KINDS = [
  { id: "track", label: "nav.songs" }, { id: "artist", label: "nav.artists" }, { id: "album", label: "nav.albums" },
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

// 日付と時刻は、今の言語の書き方にする
const dateFormat = { format: (value: number | Date) => dateFormatter({ year: "numeric", month: "long", day: "numeric" }).format(value) };
const timeFormat = { format: (value: number | Date) => dateFormatter({ hour: "2-digit", minute: "2-digit" }).format(value) };

function dateRange(start: number, end: number) {
  const from = dateFormat.format(start);
  return todayKey(new Date(start)) === todayKey(new Date(end)) ? from : `${from}${currentLocale() === "ja" ? "〜" : " – "}${dateFormat.format(end)}`;
}

function TrackLabel({ track }: { track: TrackMemory }) {
  return <span className="reflection-track"><strong>{track.title}</strong><span>{formatArtists(track.artist)}</span></span>;
}

export function Reflection({ headSlot, tab, onTab, listens, past, ready, failed, available, addable, onPlay, onAdd }: Props) {
  const [date, setDate] = useState("");
  const [dayLimit, setDayLimit] = useState(14);
  // 日付の絞り込みを変えたら、見せる日数を最初に戻す
  const [dayLimitFor, setDayLimitFor] = useState(date);
  if (dayLimitFor !== date) {
    setDayLimitFor(date);
    setDayLimit(14);
  }
  const [period, setPeriod] = useState<Period>("year");
  const [kind, setKind] = useState<RankingKind>("track");
  // 日付や期間を変えて中身が変わったら、一番上から見せる
  const root = useRef<HTMLDivElement>(null);
  useScrollTopOnFilter(root, tab, JSON.stringify([date, period, kind]));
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
      <h1 className="page-title">{t("nav.reflection")}</h1>
      <nav className="set-tabs reflection-tabs" aria-label={t("ref.tabsLabel")}>
        {(Object.keys(SECTIONS) as ReflectionTab[]).filter((section) => section !== "past" || past.length > 0 || tab === "past").map((section) => (
          <button key={section} type="button" className={section === tab ? "set-tab on" : "set-tab"}
            aria-current={section === tab ? "page" : undefined} onClick={() => onTab(section)}>
            {t(SECTIONS[section])}
          </button>
        ))}
      </nav>
    </div>
  );

  return (
    <div className="reflection" ref={root}>
      {headSlot ? createPortal(head, headSlot) : head}

      {failed && <p className="reflection-empty" role="status">{t("ref.loadFailed")}</p>}
      {!ready && !failed && <p className="reflection-empty" role="status">{t("ref.loading")}</p>}
      {ready && tab === "history" && (
        <>
          {listens.length > 0 && (
            <div className="reflection-filters">
              <ReflectionDateFilter value={date} onChange={setDate} historyDays={historyDays} />
              {date && <button type="button" className="btn" onClick={() => setDate("")}>{t("ref.allDates")}</button>}
            </div>
          )}
          {days.length === 0 && <p className="reflection-empty">{t(date ? "ref.noHistoryDay" : "ref.noHistory")}</p>}
          {days.slice(0, dayLimit).map(({ day, group }) => (
            <section className="reflection-card" key={day}>
              <header>
                <h2>{dateFormat.format(group[0].startedAt)}</h2>
                <button className="btn" type="button" disabled={!group.some(({ track }) => available(track))}
                  onClick={() => onPlay(group.map(({ track }) => track))}><PlayIcon />{t("ref.playDay")}</button>
              </header>
              <ul className="reflection-rows">
                {group.map(({ id, track, startedAt }) => (
                  <li key={id}>
                    <time dateTime={new Date(startedAt).toISOString()}>{timeFormat.format(startedAt)}</time>
                    <TrackLabel track={track} />
                    <button type="button" className="btn" disabled={!available(track)}
                      aria-label={t("lib.playNamed", { name: track.title })} onClick={() => onPlay([track])}><PlayIcon /></button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {days.length > dayLimit && <button type="button" className="btn" onClick={() => setDayLimit(dayLimit + 14)}>{t("ref.earlierDays")}</button>}
        </>
      )}

      {ready && tab === "rankings" && (
        <>
          <div className="reflection-filters">
            <ChoiceSelect label={t("ref.period")} value={period} options={PERIODS.map(({ id, label }) => ({ id, label: t(label) }))} onChange={setPeriod} />
            <ChoiceSelect label={t("ref.unit")} value={kind} options={RANKING_KINDS.map(({ id, label }) => ({ id, label: t(label) }))} onChange={setKind} />
          </div>
          {rankings.length === 0 ? <p className="reflection-empty">{t("ref.noRankings")}</p> : (
            <section className="reflection-card" aria-label={t("ref.rankingLabel")}>
              <ol className="reflection-rows">
                {rankings.slice(0, 50).map(({ key, label, detail, count, track }, index) => (
                  <li key={key}>
                    <span className="reflection-rank">{index + 1}</span>
                    <span className="reflection-track"><strong>{label}</strong>{detail && <span>{detail}</span>}</span>
                    <span className="reflection-count">{t("ref.times", { count })}</span>
                    {track && <button type="button" className="btn" disabled={!available(track)} aria-label={t("lib.playNamed", { name: label })}
                      onClick={() => onPlay([track])}><PlayIcon /></button>}
                  </li>
                ))}
              </ol>
            </section>
          )}
          {oldFavorites.length > 0 && (
            <section className="reflection-card">
              <header><h2>{t("ref.overdue")}</h2></header>
              <ul className="reflection-rows">
                {oldFavorites.map(({ track, last }) => (
                  <li key={trackKey(track)}>
                    <TrackLabel track={track} />
                    <time dateTime={new Date(last).toISOString()}>{t("ref.lastPlayed", { date: dateFormat.format(last) })}</time>
                    <button type="button" className="btn" aria-label={t("lib.playNamed", { name: track.title })} onClick={() => onPlay([track])}><PlayIcon /></button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {ready && tab === "past" && (
        <>
          {past.length === 0 && <p className="reflection-empty">{t("ref.noPast")}</p>}
          {past.map((session) => (
            <details className="reflection-card reflection-past" key={session.id}>
              <summary>{dateRange(session.startedAt, session.endedAt)} <span>{t("common.songCount", { count: session.tracks.length })}</span></summary>
              <div className="reflection-actions">
                <button type="button" className="btn" disabled={!session.tracks.some(available)}
                  onClick={() => onPlay(session.tracks)}><PlayIcon />{t("ref.playList")}</button>
              </div>
              <ol className="reflection-rows">
                {session.tracks.map((track) => (
                  <li key={track.id}>
                    <TrackLabel track={track} />
                    <button type="button" className="btn" aria-label={t("ref.addTo", { title: track.title, list: t("personal.current") })} disabled={!addable(track)}
                      onClick={() => onAdd(track)}><PlusIcon />{t("ref.add")}</button>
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
