// ゲーム（クイズ）の画面。仕様は docs/game-spec.md。
// 流れ：ホーム（クイズ・アーティスト検定・ランナー・3D レーン・サークルタップ。後ろの 3 つは準備中）→（検定なら）アーティスト → 設定（形式と難易度）→ 問題 → 結果。
// クイズと検定は、同じ設定の画面を使う（検定は、出題の範囲がそのアーティストの曲に固定される）。
// 問題の間は、曲名・アーティスト・ジャケットを一切見せない（下のプレーヤーも隠し、OS の再生情報も、ゲームの名前に差し替える）。
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type CSSProperties } from "react";
import { useScrollTopOnFilter } from "./listScroll";
import { createPortal } from "react-dom";
import { burstDopaGlitter } from "../dopagakiBus";
import { compareText, dateFormat, useI18n } from "../i18n";
import { BackIcon, CheckIcon, CloseIcon, GameIcon, NoteIcon, PauseIcon, PlayIcon } from "../icons";
import { findIntroStart, isServerUnreachable, prepareClip, startClip, type Clip } from "../game/gameClip";
import { addToBoard, loadBoard, loadRecords, recordKey, saveIfBest, type GameRecord } from "../game/gameRecords";
import { syncGame } from "../game/gameSync";
import {
  buildQuiz, isLongTitle, isPassed, modeOf, questionsOf, DIFFICULTIES, DIFFICULTY_TABLE, endsRun, gradeOf, maxStreakOf, judge, limitSecOf, MISS_PENALTY_SECONDS, pickClipStart, scorePercentOf, summarize,
  type Answer, type Difficulty, type Grade, type Question, type QuizTrack, type Rule, type RunResult, questionCount, type Mode,
} from "../game/quizCore";
import { usePlayer, usePlayerLive } from "../player/PlayerContext";
import { formatArtists } from "./libraryData";
import { ConfirmDialog } from "./ConfirmDialog";
import { ARTIST_SORTS, MIN_ARTIST_SONGS, artistEntries, type ArtistSort } from "../game/artistPicker";
import { parentOf, sameGamePage, setBackGuard, type GamePage } from "../game/gamePage";
import "./Game.css";

/** 出題に使う曲：出題の計算に要る情報に、流すための URL と、答えを見せるときのジャケット・アルバム名を足したもの */
export type GameTrack = QuizTrack & { artists: string[]; album: string; art: string | null; src: () => string; heardAt?: number };
// artists は、タグの名義を、アーティストの一覧と同じ分け方で 1 人ずつに分けたもの（「A; B」は A と B の両方に数える）

// 遊んでいる最中と結果（ページの上に重なる一時的な画面。戻る・進むの履歴には積まない）
type Run =
  | { name: "play"; rule: Rule; difficulty: Difficulty; artist: string | null; questions: Question[]; round: number }
  | { name: "result"; rule: Rule; difficulty: Difficulty; artist: string | null; questions: Question[]; answers: Answer[]; result: RunResult; record: boolean; rank: number | null };
type Stage = GamePage | Run;

/** 秒を「1:23.4」の形にする */
export function formatSeconds(sec: number): string {
  const tenths = Math.round(sec * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths - minutes * 600) / 10;
  return `${minutes}:${rest < 10 ? "0" : ""}${rest.toFixed(1)}`;
}

type Props = {
  tracks: GameTrack[]; // 出題できる曲（再生できるものだけ）
  scope: string; // 記録を分けるための、ライブラリの名前
  headSlot?: HTMLElement | null; // ページ名を置く場所（スクロールする本文の外）
  loading?: boolean; // ライブラリの曲をまだ読み込んでいる最中か（読み込み中は「曲がありません」と出さない）
  page: GamePage; // 今のページ（アプリの戻る・進むの履歴が持つ）
  onPage: (page: GamePage, up?: boolean) => void; // ページを移る（up：1 つ上へ戻る）
};

export function Game({ tracks, scope, headSlot, loading = false, page, onPage }: Props) {
  const { t } = useI18n();
  const [run, setRun] = useState<Run | null>(null);
  const stage: Stage = run ?? page;
  // ページを移る：遊んでいる最中・結果は閉じる
  const setStage = useCallback((next: Stage) => {
    if (next.name === "play" || next.name === "result") {
      setRun(next);
      return;
    }
    setRun(null);
    if (!sameGamePage(next, page)) onPage(next);
  }, [onPage, page]);
  // 1 つ上のページへ（画面の中の戻るボタン）。直前に見ていたページなら、履歴を戻る
  const goUp = useCallback(() => {
    const parent = parentOf(page);
    if (parent) onPage(parent, true);
  }, [onPage, page]);
  // アプリの戻る・進むでページが変わったら、遊んでいる最中・結果は閉じる
  const pageKey = JSON.stringify(page);
  useEffect(() => setRun(null), [pageKey]);
  // 結果の画面でアプリの「戻る」を押したら、結果を閉じて、難易度の画面に戻す
  useEffect(() => {
    if (run?.name !== "result") return;
    setBackGuard(() => {
      setRun(null);
      return true;
    });
    return () => setBackGuard(null);
  }, [run?.name]);
  const [lastLevel, setLastLevel] = useState<Difficulty>("easy"); // 前回遊んだ難易度（スコアボードの最初の表示に使う）
  const [notice, setNotice] = useState<string | null>(null);
  const [records, setRecords] = useState(loadRecords);
  // ゲーム画面を開いたときと、遊び終えたときに、ほかの端末の記録と合わせる
  const share = useCallback(() => void syncGame(scope).then((changed) => { if (changed) setRecords(loadRecords()); }), [scope]);
  useEffect(() => share(), [share]);
  const byId = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
  const live = usePlayerLive();

  const begin = useCallback((rule: Rule, difficulty: Difficulty, artist: string | null) => {
    const pool = artist === null ? tracks : tracks.filter((track) => track.artists.includes(artist));
    const built = buildQuiz(pool, tracks, rule, difficulty, Math.random);
    if ("error" in built) {
      setNotice(t("game.err.tooFew"));
      return;
    }
    setNotice(null);
    setLastLevel(difficulty);
    setStage({ name: "play", rule, difficulty, artist, questions: built.questions, round: Date.now() });
  }, [t, tracks, setStage]);

  const finish = useCallback((rule: Rule, difficulty: Difficulty, artist: string | null, questions: Question[], answers: Answer[], planned: number) => {
    if (answers.length === 0) {
      setNotice(t("game.err.loadFailed"));
      setStage({ name: "setup", rule, artist });
      return;
    }
    const result = summarize(modeOf(artist), rule, difficulty, planned, answers);
    const key = recordKey(scope, rule, difficulty, artist);
    // 先にスコアボードへ入れる（自己ベストを先に保存すると、一覧が無い初回は、今回の記録が「旧い自己ベスト」として土台に入り、二重になる）
    const rank = addToBoard(key, result); // 入った順位（入らなければ null）
    const record = saveIfBest(key, result);
    setRecords(loadRecords());
    share();
    setNotice(null);
    setStage({ name: "result", rule, difficulty, artist, questions, answers, result, record, rank });
  }, [scope, share, t, setStage]);

  const head = (
    <div className="game-head">
      <h1 className="page-title">{t("nav.game")}</h1>
    </div>
  );

  let body: ReactElement;
  if (stage.name === "play") {
    body = (
      <Play key={stage.round} mode={modeOf(stage.artist)} rule={stage.rule} difficulty={stage.difficulty} questions={stage.questions} byId={byId} volume={live.volume}
        onDone={(answers, planned) => finish(stage.rule, stage.difficulty, stage.artist, stage.questions, answers, planned)}
        onQuit={() => setStage({ name: "setup", rule: stage.rule, artist: stage.artist })} />
    );
  } else if (stage.name === "result") {
    body = (
      <Result stage={stage} byId={byId}
        onAgain={() => begin(stage.rule, stage.difficulty, stage.artist)}
        onLevels={() => setStage({ name: "setup", rule: stage.rule, artist: stage.artist })}
        onHome={() => setStage({ name: "home" })} />
    );
  } else if (stage.name === "artists") {
    body = <ArtistPicker tracks={tracks} onBack={goUp} onPick={(artist) => setStage({ name: "form", artist })} />;
  } else if (stage.name === "form") {
    // 形式を選ぶ（イントロクイズ／曲当てクイズ）。選ぶと、下の階層の難易度に進む
    body = (
      <Section title={t(stage.artist === null ? "game.quiz.name" : "game.artist.name")} sub={stage.artist ?? undefined}
        onBack={goUp}>
        <div className="game-cards">
          {RULES.map((value) => (
            <Card key={value} name={t(value === "intro" ? "game.intro.name" : "game.guess.name")} desc={t(value === "intro" ? "game.intro.desc" : "game.guess.desc")}
              onClick={() => setStage({ name: "setup", rule: value, artist: stage.artist })} />
          ))}
        </div>
      </Section>
    );
  } else if (stage.name === "setup") {
    body = (
      <Setup rule={stage.rule} artist={stage.artist} tracks={tracks} scope={scope} records={records} lastLevel={lastLevel}
        onBack={goUp}
        onStart={(difficulty) => begin(stage.rule, difficulty, stage.artist)} />
    );
  } else {
    body = (
      <Section>
        <div className="game-cards">
          <Card name={t("game.quiz.name")} desc={t("game.quiz.desc")} onClick={() => setStage({ name: "form", artist: null })} />
          <Card name={t("game.artist.name")} desc={t("game.artist.desc")} onClick={() => setStage({ name: "artists" })} />
        </div>
        <div className="game-soon-block">
          <h3 className="game-setup-label">{t("game.soon")}</h3>
          <div className="game-cards soon-list">
            {/* 公開までは、中身を伏せる（名前も説明も出さない） */}
            {[0, 1, 2].map((index) => (
              <Card key={index} name="？？？" desc={t("game.secret.desc")} soon={t("game.soon")} label={t("game.secret.label")} />
            ))}
          </div>
        </div>
      </Section>
    );
  }

  return (
    <div className="game">
      {/* ページ名「ゲーム」は、ホームだけに出す（下の画面は、戻るボタンと見出しがあるので、二重に出さない） */}
      {stage.name === "home" ? (headSlot ? createPortal(head, headSlot) : head) : null}
      {notice && <p className="game-notice" role="status">{notice}</p>}
      {tracks.length === 0 && stage.name === "home" ? <p className="game-notice" role="status">{loading ? t("game.loading") : t("game.empty")}</p> : body}
    </div>
  );
}

// ---- 共通の部品 ----

/** 「COMBO!!」の出し方。毎回、出方・消え方・字の見た目・並び・位置・傾き・大きさを組み合わせて変える（規則正しく出さない） */
const COMBO_ENTERS = ["pop", "drop", "spin", "slide", "stamp", "letters", "wave"] as const;
const COMBO_EXITS = ["rise", "shrink", "blur"] as const;
const COMBO_STYLES = ["solid", "warm", "fresh", "outline", "retro"] as const;
type ComboLook = {
  n: number;
  dx: number; // ジャケットの大きさを 1 とした、中心からの横のずれ
  dy: number; // 同じく、縦のずれ
  rot: number; // 傾き（度）
  scale: number;
  big: boolean; // 5 の倍数は、ひときわ大きく
  side: 1 | -1; // ジャケットの左右どちらに出すか（横から滑り込むときの向きにも使う）
  enter: (typeof COMBO_ENTERS)[number];
  exit: (typeof COMBO_EXITS)[number];
  style: (typeof COMBO_STYLES)[number];
  stack: boolean; // 数字を上に大きく、その下に「COMBO!!」
  angle: number; // D.P.G.K. のグラデーションの向き（度）
};
/** 候補から 1 つ選ぶ。直前と同じものは避ける */
function pickOne<T>(list: readonly T[], avoid?: T): T {
  const pool = list.length > 1 ? list.filter((item) => item !== avoid) : list;
  return pool[Math.floor(Math.random() * pool.length)];
}
function makeComboLook(n: number, previous: ComboLook | null): ComboLook {
  // 前回と反対の側に出やすくする（同じ側に続けて出ると、単調に見える）
  const side: 1 | -1 = previous && Math.random() < 0.7 ? (previous.side === 1 ? -1 : 1) : Math.random() < 0.5 ? -1 : 1;
  const sign = Math.random() < 0.5 ? -1 : 1;
  const big = n % 5 === 0;
  return {
    n,
    dx: side * (0.62 + Math.random() * 0.3),
    dy: -0.45 + Math.random() * 0.8,
    rot: sign * (4 + Math.random() * 14),
    scale: 1 + Math.min(n, 10) * 0.06 + Math.random() * 0.15,
    big,
    side,
    // 5 の倍数は、叩きつけるか回転して、ひときわ強く出す
    enter: big ? pickOne(["stamp", "spin"] as const, previous?.enter as "stamp" | "spin" | undefined) : pickOne(COMBO_ENTERS, previous?.enter),
    exit: pickOne(COMBO_EXITS, previous?.exit),
    style: pickOne(COMBO_STYLES, previous?.style),
    stack: Math.random() < 0.35,
    angle: Math.round(60 + Math.random() * 120),
  };
}
/** 文字を 1 文字ずつに分ける（1 文字ずつ出す・波打つ動きのため）。start は、前の部分の文字数 */
function comboChars(text: string, start: number): ReactNode {
  return [...text].map((char, i) => <i key={i} style={{ "--i": start + i } as CSSProperties}>{char}</i>);
}

function Section({ title, sub, onBack, children }: { title?: string; sub?: string; onBack?: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <section className="game-section">
      {(title || onBack) && <div className="game-section-head">
        {onBack && (
          <button type="button" className="game-back" onClick={onBack} aria-label={t("game.back")}>
            <BackIcon />
          </button>
        )}
        {title && <h2>{title}</h2>}
        {sub && <span className="game-sub">{sub}</span>}
      </div>}
      {children}
    </section>
  );
}

// label は、読み上げ用の名前（見た目の名前が記号だけのとき）
function Card({ name, desc, onClick, soon, label }: { name: string; desc: string; onClick?: () => void; soon?: string; label?: string }) {
  return (
    <button type="button" className={soon ? "game-card soon" : "game-card"} onClick={onClick} aria-disabled={soon ? true : undefined} disabled={!!soon && !onClick} aria-label={soon ? `${label ?? name}（${soon}）` : undefined}>
      <span className="game-card-icon" aria-hidden="true"><GameIcon /></span>
      <span className="game-card-name">{name}</span>
      <span className="game-card-desc">{desc}</span>
    </button>
  );
}

function bestText(mode: Mode, record: GameRecord | undefined, t: ReturnType<typeof useI18n>["t"]): string {
  if (!record) return t("game.noBest");
  const value = mode === "quiz" ? formatSeconds(record.totalSec) : t("game.bestGuess", { count: record.correct });
  return t("game.best", { value });
}

// ---- 設定：形式（イントロ｜曲当て）と難易度。クイズと検定で共通。難易度を押すと、そのまま始まる ----

const RULES: Rule[] = ["intro", "guess"];

type SetupProps = {
  rule: Rule;
  artist: string | null;
  tracks: GameTrack[];
  scope: string;
  records: Record<string, GameRecord>;
  lastLevel: Difficulty;
  onBack: () => void;
  onStart: (difficulty: Difficulty) => void;
};

function Setup({ rule, artist, tracks, scope, records, lastLevel, onBack, onStart }: SetupProps) {
  const { t } = useI18n();
  // アーティスト検定は曲数が限られるので、難易度のボタンに、実際に出る問題数を出す
  const pool = useMemo(() => (artist === null ? null : tracks.filter((track) => track.artists.includes(artist))), [artist, tracks]);
  return (
    <Section title={t(rule === "intro" ? "game.intro.name" : "game.guess.name")} sub={artist ?? undefined} onBack={onBack}>
      <p className="game-rule-desc">
        {t(rule === "intro" ? "game.intro.desc" : "game.guess.desc")}
        <br />
        {t(artist === null ? "game.quiz.rule" : "game.exam.rule")}
      </p>
      <div className="game-setup-label">{t("game.pickLevel")}</div>
      <div className="game-levels">
        {DIFFICULTIES.map((difficulty) => (
          <LevelButton key={difficulty} mode={modeOf(artist)} rule={rule} difficulty={difficulty}
            record={records[recordKey(scope, rule, difficulty, artist)]}
            questions={pool ? questionCount(pool, rule, difficulty) : DIFFICULTY_TABLE[difficulty].count}
            onClick={() => onStart(difficulty)} />
        ))}
      </div>
      <Board rule={rule} scope={scope} artist={artist} initialLevel={lastLevel} />
    </Section>
  );
}

// ---- スコアボード：選んだ形式・難易度の、上位 10 件 ----

function Board({ rule, scope, artist, initialLevel }: { rule: Rule; scope: string; artist: string | null; initialLevel: Difficulty }) {
  const { t } = useI18n();
  const [level, setLevel] = useState<Difficulty>(initialLevel);
  const rows = loadBoard(recordKey(scope, rule, level, artist));
  const date = (at: number) => new Date(at).toLocaleDateString(undefined, { year: "numeric", month: "numeric", day: "numeric" });
  return (
    <div className="game-board">
      <div className="game-setup-label">{t("game.board.title")}</div>
      <div className="game-rules game-board-levels" role="radiogroup" aria-label={t("game.pickLevel")}>
        {DIFFICULTIES.map((value) => (
          <button key={value} type="button" role="radio" aria-checked={value === level} className="game-rule" data-on={value === level ? "" : undefined} onClick={() => setLevel(value)}>
            {value.toUpperCase()}
          </button>
        ))}
      </div>
      {rows.length === 0 ? <p className="game-rule-desc">{t("game.board.empty")}</p> : (
        <ol className="game-board-list">
          {rows.map((row, i) => (
            <li key={row.at} data-top={i < 3 ? "" : undefined}>
              <span className="game-board-rank">{i + 1}</span>
              <strong className="game-board-main">{scorePercentOf(row).toFixed(1)}%</strong>
              <span className="game-board-sub">{`${row.correct} / ${questionsOf(row)}・${formatSeconds(row.totalSec)}`}</span>
              <span className="game-board-date">{date(row.at)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function LevelButton({ mode, rule, difficulty, record, questions, onClick }: { mode: Mode; rule: Rule; difficulty: Difficulty; record: GameRecord | undefined; questions: number; onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="game-level" data-level={difficulty} onClick={onClick}>
      <span className="game-level-name">{difficulty.toUpperCase()}</span>
      <span className="game-level-meta">{t("game.level.count", { count: Number.isFinite(questions) ? String(questions) : t("game.level.all") })}</span>
      <span className="game-level-meta">{t("game.level.time", { sec: limitSecOf(rule, difficulty) })}</span>
      <span className="game-level-best" data-empty={record ? undefined : ""}>{bestText(mode, record, t)}</span>
    </button>
  );
}

// ---- アーティスト検定：アーティストを選ぶ ----

// 並べ替えの選び方は、次に開いたときも同じにする
const ARTIST_SORT_KEY = "mujica.game.artistSort";
function loadArtistSort(): ArtistSort {
  try {
    const saved = localStorage.getItem(ARTIST_SORT_KEY);
    return ARTIST_SORTS.includes(saved as ArtistSort) ? (saved as ArtistSort) : "count";
  } catch {
    return "count";
  }
}

// 名前から決まる傾き（−4.5〜+4.5 度）。ジャケットを、きっちり並べず少し崩して置く。同じ名前なら、いつも同じ傾き
function tiltOf(name: string): number {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) % 9973;
  return ((hash % 7) - 3) * 1.5;
}

function ArtistPicker({ tracks, onBack, onPick }: { tracks: GameTrack[]; onBack: () => void; onPick: (artist: string) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [sort, setSortState] = useState<ArtistSort>(loadArtistSort);
  const setSort = (value: ArtistSort) => {
    setSortState(value);
    try { localStorage.setItem(ARTIST_SORT_KEY, value); } catch { /* 保存できなくても、並べ替えはできる */ }
  };
  const entries = useMemo(() => artistEntries(tracks, sort, query, compareText), [tracks, sort, query]);
  // 検索・並べ替えで一覧が変わったら、一番上から見せる
  const tools = useRef<HTMLDivElement>(null);
  useScrollTopOnFilter(tools, "artist-picker", JSON.stringify([query.trim(), sort]));
  const date = useMemo(() => dateFormat({ year: "numeric", month: "long", day: "numeric" }), []);
  return (
    <Section title={t("game.pickArtist")} onBack={onBack}>
      <div className="game-artist-tools" ref={tools}>
        <input className="game-search" type="search" value={query} placeholder={t("game.searchArtist")} aria-label={t("game.searchArtist")}
          onChange={(event) => setQuery(event.target.value)} />
        <div className="game-rules game-artist-sorts" role="radiogroup" aria-label={t("lib.sortHeading")}>
          {ARTIST_SORTS.map((value) => (
            <button key={value} type="button" role="radio" aria-checked={value === sort} className="game-rule" data-on={value === sort ? "" : undefined} onClick={() => setSort(value)}>
              {t(`game.sort.${value}`)}
            </button>
          ))}
        </div>
      </div>
      {entries.length === 0 ? <p className="game-notice">{query.trim() ? t("game.noArtists") : t("game.noEligibleArtists", { count: MIN_ARTIST_SONGS })}</p> : (
        <ul className="game-artists">
          {entries.map((entry) => (
            <li key={entry.name}>
              <button type="button" disabled={!entry.playable} onClick={() => onPick(entry.name)}>
                <span className="game-artist-art" aria-hidden="true" style={{ "--tilt": `${tiltOf(entry.name)}deg` } as CSSProperties}>
                  {entry.arts.length > 0
                    ? entry.arts.map((src, i) => <img key={src} data-i={i} src={src} alt="" loading="lazy" decoding="async" />)
                    : <span className="game-artist-initial">{Array.from(entry.name)[0] ?? ""}</span>}
                </span>
                <span className="game-artist-text">
                  <span className="game-artist-name">{entry.name}</span>
                  <span className="game-artist-count">
                    {t("game.songsCount", { count: entry.count })}
                    {!entry.playable && <>・{t("game.needSongs", { count: MIN_ARTIST_SONGS })}</>}
                    {sort === "recent" && entry.heardAt !== null && <>・{t("ref.lastPlayed", { date: date.format(entry.heardAt) })}</>}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ---- 問題 ----

type Phase = "loading" | "asking" | "reveal" | "paused"; // paused：サーバーにつながらず、止めている

const RECONNECT_MS = 5000; // 止めている間に、つながったかを確かめる間隔

function Play({ mode, rule, difficulty, questions, byId, volume, onDone, onQuit }: {
  mode: Mode; rule: Rule; difficulty: Difficulty; questions: Question[]; byId: Map<string, GameTrack>; volume: number;
  onDone: (answers: Answer[], planned: number) => void; onQuit: () => void;
}) {
  const { t } = useI18n();
  const player = usePlayer();
  const limit = limitSecOf(rule, difficulty);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>("loading");
  const [chosen, setChosen] = useState<string | null>(null);
  const [remaining, setRemaining] = useState(limit);
  const [confirming, setConfirming] = useState(false);
  const [attempt, setAttempt] = useState(0); // 一時停止から、同じ問題をやり直した回数
  // 遊んでいる最中にアプリの「戻る」を押したら、いきなりやめずに「やめますか？」を出す
  useEffect(() => {
    setBackGuard(() => {
      setConfirming(true);
      return true;
    });
    return () => setBackGuard(null);
  }, []);
  const [lastAnswer, setLastAnswer] = useState<Answer | null>(null);
  const [combo, setCombo] = useState<ComboLook | null>(null); // 連続正解の「COMBO!!」の出し方（失敗しても続くイントロクイズだけ）
  const lastCombo = useRef<ComboLook | null>(null); // 前回の出し方（同じ出し方を続けないため）
  const answers = useRef<Answer[]>([]);
  const skipped = useRef(0); // 読み込めずに出さなかった問題
  const clips = useRef(new Map<number, Clip>());
  const startedAt = useRef(0);
  const locked = useRef(true);
  const latestPlayer = useRef(player);
  latestPlayer.current = player;
  const question = questions[index];

  // 遊んでいる間：メインのプレーヤーを止め、下のバーを隠し、OS の再生情報をゲームの名前にする（曲名を漏らさない）
  useEffect(() => {
    // 「切り替え」ではなく「止める」を使う（この準備は 2 回走ることがあり、切り替えだと鳴り直してしまう）
    latestPlayer.current.pause();
    document.documentElement.dataset.gamePlay = "1";
    const session = navigator.mediaSession;
    if (session && typeof MediaMetadata !== "undefined") session.metadata = new MediaMetadata({ title: t("nav.game"), artist: "Muj¡c@" });
    const map = clips.current;
    return () => {
      delete document.documentElement.dataset.gamePlay;
      map.forEach((clip) => clip.dispose());
      map.clear();
      const now = latestPlayer.current.current;
      if (session && typeof MediaMetadata !== "undefined") {
        session.metadata = now ? new MediaMetadata({ title: now.title, artist: now.artist, album: now.album, artwork: now.art ? [{ src: now.art }] : [] }) : null;
      }
    };
  }, [t]);

  const ensure = useCallback((i: number) => {
    if (i >= questions.length || clips.current.has(i)) return;
    const track = byId.get(questions[i].track.id);
    if (!track) return;
    const src = track.src();
    // イントロは、出だしの無音を飛ばして流す
    const start = rule === "guess" ? pickClipStart(track.durationSec, Math.random) : findIntroStart(src, track.durationSec, limit);
    clips.current.set(i, prepareClip(src, start, volume));
  }, [byId, limit, questions, rule, volume]);

  // onDone や byId は、画面を描き直すたびに新しくなることがある。出題をやり直さないように、最新を ref に持つ
  const latestDone = useRef(onDone);
  latestDone.current = onDone;
  const latestEnsure = useRef(ensure);
  latestEnsure.current = ensure;
  const latestUnreachable = useRef(async (_i: number) => false);
  latestUnreachable.current = async (i) => {
    const track = byId.get(questions[i]?.track.id);
    return track ? isServerUnreachable(track.src()) : false;
  };
  const finishRun = useCallback(() => latestDone.current(answers.current, questions.length - skipped.current), [questions.length]);

  // 問題が変わったら、音を読み込んで流し始める（次の問題の音も先に用意する）
  useEffect(() => {
    let alive = true;
    setPhase("loading");
    setChosen(null);
    setLastAnswer(null);
    setRemaining(limit);
    locked.current = true;
    latestEnsure.current(index);
    latestEnsure.current(index + 1);
    // 読み込み直すときは、前の分を捨ててから作る
    const drop = (i: number) => {
      clips.current.get(i)?.dispose();
      clips.current.delete(i);
    };
    const renew = () => {
      if (!alive) return undefined;
      drop(index);
      latestEnsure.current(index);
      return clips.current.get(index);
    };
    void (async () => {
      const outcome = await startClip(clips.current.get(index), renew, () => latestUnreachable.current(index));
      if (!alive) return;
      if (outcome === "offline") {
        // サーバーにつながらないときは、曲を飛ばさずに止める
        drop(index);
        drop(index + 1);
        setPhase("paused");
        return;
      }
      if (outcome === "unplayable") {
        // 読み込めない曲は出さずに、次の問題へ
        skipped.current += 1;
        drop(index);
        if (index + 1 < questions.length) setIndex(index + 1);
        else finishRun();
        return;
      }
      startedAt.current = performance.now();
      locked.current = false;
      if (confirmingRef.current) {
        // 「ゲームを終了しますか？」を出しているあいだに読み込めた：音を止め、時計も止めた状態から始める
        clips.current.get(index)?.stop();
        pausedAt.current = startedAt.current;
      }
      setPhase("asking");
    })();
    return () => {
      alive = false;
    };
  }, [attempt, finishRun, index, limit, questions.length]); // 実質、問題が変わったときと、やり直すときだけ走る

  // 止めている間は、つながったかを時々確かめて、つながったら同じ問題から再開する
  useEffect(() => {
    if (phase !== "paused") return;
    let alive = true;
    let timer: number | undefined;
    const check = async () => {
      const down = await latestUnreachable.current(index);
      if (!alive) return;
      if (down) timer = window.setTimeout(check, RECONNECT_MS);
      else setAttempt((n) => n + 1);
    };
    timer = window.setTimeout(check, RECONNECT_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [index, phase]);

  const answer = useCallback((chosenId: string | null, from?: Element | null) => {
    if (locked.current || !question) return;
    locked.current = true;
    const elapsed = (performance.now() - startedAt.current) / 1000;
    const judged = judge(question, chosenId, elapsed, limit);
    answers.current.push(judged);
    clips.current.get(index)?.stop();
    setChosen(chosenId);
    setLastAnswer(judged);
    setPhase("reveal");
    if (judged.correct && from) burstDopaGlitter({ kind: "press", press: "play", row: from });
    if (judged.correct) {
      // 正解の演出：ジャケットの中心から広がる。連続正解の数で、派手さが増す
      let streak = 0;
      for (let i = answers.current.length - 1; i >= 0 && answers.current[i].correct; i -= 1) streak += 1;
      const art = document.querySelector(".game-art")?.getBoundingClientRect();
      if (art) burstDopaGlitter({ kind: "correct", x: art.left + art.width / 2, y: art.top + art.height / 2, count: streak });
      // 失敗しても続く形式では、2 連続から「COMBO!」。毎回、場所・傾き・大きさを変える（規則正しく出さない）
      if (mode === "quiz" && streak >= 2) {
        const look = makeComboLook(streak, lastCombo.current);
        lastCombo.current = look;
        setCombo(look);
        const slot = document.querySelector(".game-art-slot")?.getBoundingClientRect();
        if (slot) {
          const size = Math.min(slot.width, slot.height, 340);
          burstDopaGlitter({ kind: "correct", x: slot.left + slot.width / 2 + look.dx * size, y: slot.top + slot.height / 2 + look.dy * size, count: streak + 1 });
        }
      }
    }
  }, [index, limit, mode, question]);

  const next = useCallback(() => {
    const last = answers.current[answers.current.length - 1];
    clips.current.get(index)?.dispose();
    clips.current.delete(index);
    setCombo(null);
    if ((last && endsRun(mode, last)) || index + 1 >= questions.length) finishRun();
    else setIndex(index + 1);
  }, [finishRun, index, mode, questions.length]);

  // 「ゲームを終了しますか？」を出しているあいだは、時計と音を止める（裏で問題が進んで、音が鳴ったり記録が残ったりしないように）。
  // 「続ける」で閉じたら、止めていたぶん持ち時間を戻して、音も続きから鳴らす
  const confirmingRef = useRef(confirming);
  confirmingRef.current = confirming;
  const pausedAt = useRef<number | null>(null);
  useEffect(() => {
    if (confirming) {
      if (pausedAt.current === null) pausedAt.current = performance.now();
      clips.current.get(index)?.stop();
      return;
    }
    if (pausedAt.current === null) return;
    startedAt.current += performance.now() - pausedAt.current;
    pausedAt.current = null;
    if (phase === "asking") void clips.current.get(index)?.start();
  }, [confirming, index, phase]);

  // 制限時間のカウントダウン
  useEffect(() => {
    if (phase !== "asking" || confirming) return;
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - startedAt.current) / 1000;
      if (elapsed >= limit) answer(null);
      else setRemaining(limit - elapsed);
    }, 50);
    return () => window.clearInterval(timer);
  }, [answer, confirming, limit, phase]);

  // 答え合わせは、少し見せてから次へ（「次へ」で飛ばせる）
  useEffect(() => {
    if (phase !== "reveal" || confirming) return;
    const timer = window.setTimeout(next, 2400);
    return () => window.clearTimeout(timer);
  }, [confirming, next, phase]);

  // キーボード：1〜4 で答える、Enter・スペースで次へ、Esc でやめる
  useEffect(() => {
    if (confirming) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (phase === "asking" && /^[1-4]$/.test(event.key)) {
        const choice = question?.choices[Number(event.key) - 1];
        if (choice) {
          event.preventDefault();
          answer(choice.id, document.querySelector(`[data-choice="${choice.id}"]`));
        }
      } else if (phase === "reveal" && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        next();
      } else if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setConfirming(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [answer, confirming, next, phase, question]);

  if (!question) return null;
  const revealTrack = byId.get(question.track.id);
  const missPenalty = mode === "quiz" && lastAnswer && !lastAnswer.correct;
  const revealed = phase === "reveal" && lastAnswer !== null;
  return (
    <section className="game-play" aria-live="polite">
      <div className="game-play-top">
        <span className="game-count">{index + 1} / {questions.length}</span>
        <button type="button" className="game-back game-quit" onClick={() => setConfirming(true)} aria-label={t("game.quit")} title={t("game.quit")}>
          <CloseIcon />
        </button>
      </div>
      {/* ジャケットと曲名の場所。出題中は伏せておき、答えたら同じ場所に大きく出す（下の部品が動かないようにする） */}
      <div className="game-stage" data-result={revealed ? (lastAnswer.correct ? "right" : "wrong") : undefined} data-playing={phase === "asking" ? "" : undefined}>
        {/* 残りの高さを受け持つ枠。ジャケットは、この枠に入るいちばん大きな正方形になる */}
        <div className="game-art-slot">
          <div className="game-art" aria-hidden="true">
            {/* 絵は、出題中から隠して読み込んでおく（答えた瞬間に出せるように） */}
            {revealTrack?.art ? <img src={revealTrack.art} alt="" hidden={!revealed} /> : null}
            {!revealed ? <ListeningDisc /> : !revealTrack?.art ? <NoteIcon /> : null}
          </div>
          {revealed && combo && (
            <div className="game-combo" role="status" aria-label={`${combo.n} ${t("game.combo")}`}
              data-big={combo.big ? "" : undefined} data-enter={combo.enter} data-exit={combo.exit} data-style={combo.style} data-stack={combo.stack ? "" : undefined}
              style={{ "--dx": combo.dx, "--dy": combo.dy, "--rot": `${combo.rot}deg`, "--sc": combo.scale, "--side": combo.side, "--ang": `${combo.angle}deg` } as CSSProperties}>
              <b aria-hidden="true">{comboChars(String(combo.n), 0)}</b><span aria-hidden="true">{comboChars(t("game.combo"), String(combo.n).length)}</span>
            </div>
          )}
        </div>
        <div className="game-answer">
          {revealed && revealTrack ? (
            <>
              <strong className="game-verdict">{lastAnswer.correct ? t("game.correct") : lastAnswer.timedOut ? t("game.timeUp") : t("game.wrong")}</strong>
              <span className="game-answer-title">{revealTrack.title}</span>
              <span className="game-answer-artist">{formatArtists(revealTrack.artist)}</span>
              {missPenalty && <span className="game-penalty">{t("game.penalty", { sec: MISS_PENALTY_SECONDS })}</span>}
              {mode === "exam" && !lastAnswer.correct && <span className="game-penalty">{t("game.over")}</span>}
            </>
          ) : phase === "paused" ? (
            <div className="game-offline" role="alert">
              <strong>{t("game.offline.title")}</strong>
              <span>{t("game.offline.body")}</span>
            </div>
          ) : (
            <>
              <span className="game-prompt">{t("game.prompt")}</span>
              <SoundWave />
            </>
          )}
        </div>
      </div>
      <div className="game-timer" role="timer" aria-label={t("game.timeLeft")}>
        <div className="game-timer-bar" style={{ transform: `scaleX(${Math.max(0, remaining / limit)})` }} data-low={remaining < 3 ? "" : undefined} />
        <span className="game-timer-text">{phase === "loading" ? t("game.loading") : phase === "paused" ? t("game.paused") : remaining.toFixed(1)}</span>
      </div>
      <div className="game-choices" role="group" aria-label={t("game.choices")}>
        {question.choices.map((choice, i) => {
          const state = phase !== "reveal" ? undefined : choice.id === question.answerId ? "right" : choice.id === chosen ? "wrong" : "dim";
          return (
            <button key={choice.id} type="button" className="game-choice" data-choice={choice.id} data-state={state} title={choice.label}
              disabled={phase !== "asking"} onClick={(event) => answer(choice.id, event.currentTarget)}>
              <kbd>{i + 1}</kbd>
              <span data-long={isLongTitle(choice.label) ? "" : undefined}>{choice.label}</span>
              {state === "right" && <CheckIcon className="game-choice-mark" />}
              {state === "wrong" && <CloseIcon className="game-choice-mark" />}
            </button>
          );
        })}
      </div>
      {/* 「次へ」の場所は、いつも空けておく */}
      <div className="game-next">
        {revealed && <button type="button" className="btn primary game-next-btn" onClick={next}>{t("game.next")}</button>}
        {phase === "paused" && <button type="button" className="btn primary game-next-btn" onClick={() => setAttempt((n) => n + 1)}>{t("game.retry")}</button>}
      </div>
      {confirming && (
        <ConfirmDialog title={t("game.quitTitle")} message={t("game.quitBody")} confirmLabel={t("game.quit")} cancelLabel={t("game.continue")}
          onConfirm={onQuit} onCancel={() => setConfirming(false)} />
      )}
    </section>
  );
}

// ---- 出題中の見た目 ----

// 出題中のジャケットの代わり：細い線のレコード盤。音が鳴っている間は回り、音の輪が広がる
function ListeningDisc() {
  return (
    <svg className="game-disc" viewBox="0 0 200 200" aria-hidden="true">
      {/* 広がる音の輪 */}
      <g className="game-disc-ripples">
        <circle cx="100" cy="100" r="96" />
        <circle cx="100" cy="100" r="96" />
        <circle cx="100" cy="100" r="96" />
      </g>
      {/* 盤の溝 */}
      <g className="game-disc-grooves">
        {[92, 82, 73, 65, 58, 52].map((r) => <circle key={r} cx="100" cy="100" r={r} />)}
      </g>
      {/* 回る光の弧 */}
      <g className="game-disc-shine">
        <path d="M100 13 A87 87 0 0 1 175 56" />
        <path d="M100 187 A87 87 0 0 1 25 144" />
        <path d="M31 100 A69 69 0 0 1 55 48" />
        <path d="M169 100 A69 69 0 0 1 145 152" />
      </g>
      {/* 中央のラベルと、8 分音符 */}
      <circle className="game-disc-label" cx="100" cy="100" r="34" />
      <path className="game-disc-note" d="M94 113a6 5 -20 1 1 -0.1 0 M99.6 111 L99.6 84 C101 92 113 92 111 105" />
    </svg>
  );
}

// 出題中の曲名の代わり：音の波
function SoundWave() {
  return (
    <span className="game-wave" aria-hidden="true">
      {Array.from({ length: 21 }, (_, i) => (
        // 高さと速さを少しずつずらして、同じ動きに見えないようにする
        <i key={i} style={{ "--peak": 0.35 + 0.65 * Math.abs(Math.sin(i * 1.7)), "--delay": `${-((i * 137) % 900)}ms` } as CSSProperties} />
      ))}
    </span>
  );
}

// ---- 結果 ----

/** ランクの飾り（S は王冠、A はトロフィー、B はメダル、C は星。D は出さない）。色は、ランクごとの金属の色（CSS） */
function GradeEmblem({ grade }: { grade: Grade }) {
  if (grade === "D") return null;
  return (
    <span className="game-grade-emblem" aria-hidden="true">
      {grade === "S" && (
        <svg viewBox="0 0 64 48">
          <path className="em-body" d="M8 40 5 12l15 12L32 4l12 20 15-12-3 28Z" />
          <rect className="em-body" x="8" y="41" width="48" height="6" rx="2" />
          <circle className="em-gem" cx="5" cy="11" r="4" /><circle className="em-gem" cx="32" cy="4" r="4" /><circle className="em-gem" cx="59" cy="11" r="4" />
          <circle className="em-gem" cx="32" cy="30" r="4.5" />
        </svg>
      )}
      {grade === "A" && (
        <svg viewBox="0 0 64 64">
          <path className="em-line" d="M17 12H8a9 9 0 0 0 11 13M47 12h9a9 9 0 0 1-11 13" />
          <path className="em-body" d="M16 5h32v14a16 16 0 0 1-32 0Z" />
          <path className="em-body" d="M28 35h8v10h-8zM20 45h24v6H20zM15 53h34v7H15z" />
          <path className="em-gem" d="m32 11 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4-3.9-3.8 5.4-.8Z" />
        </svg>
      )}
      {grade === "B" && (
        <svg viewBox="0 0 64 64">
          <path className="em-ribbon" d="M16 2h12l10 22-10 5ZM48 2H36L26 24l10 5Z" />
          <circle className="em-body" cx="32" cy="42" r="19" />
          <circle className="em-line" cx="32" cy="42" r="13" />
        </svg>
      )}
      {grade === "C" && (
        <svg viewBox="0 0 64 64">
          <path className="em-body" d="m32 4 8.2 17 18.6 2.6-13.5 13 3.3 18.5L32 46.3 15.4 55.1l3.3-18.5-13.5-13L23.8 21Z" />
        </svg>
      )}
    </span>
  );
}

/** 0 から目標の数まで、数え上がらせる（「視差効果を減らす」がオンなら、すぐに最終の数を出す） */
function useCountUp(target: number, ms = 1100): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(target);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / ms);
      setValue(Math.round(target * (1 - Math.pow(1 - progress, 3))));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return value;
}

function Result({ stage, byId, onAgain, onLevels, onHome }: {
  stage: Extract<Stage, { name: "result" }>; byId: Map<string, GameTrack>; onAgain: () => void; onLevels: () => void; onHome: () => void;
}) {
  const { t } = useI18n();
  const { result, answers, record } = stage;
  const grade = gradeOf(result);
  const exam = result.mode === "exam";
  const perfect = result.correct > 0 && result.correct === questionsOf(result); // 全問正解（S ランクとは別）
  const score = scorePercentOf(result);
  const shownScore = useCountUp(Math.round(score * 10)) / 10; // 小数 1 けたまで数え上げる
  const gradeRef = useRef<HTMLDivElement>(null);
  // D.P.G.K. がオンなら、ランクのまわりに粒と光の輪を飛ばす（S は派手に、A は控えめに。オフのときは何も出ない）
  useEffect(() => {
    if (grade !== "S" && grade !== "A") return;
    const timer = window.setTimeout(() => {
      const box = gradeRef.current?.getBoundingClientRect();
      if (box) burstDopaGlitter({ kind: "correct", x: box.left + box.width / 2, y: box.top + box.height / 2, count: grade === "S" ? 8 : 3 });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [grade]);
  const [listening, setListening] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => audio.current?.pause(), []);
  const missed = answers.filter((answer) => !answer.correct).flatMap((answer) => {
    const track = byId.get(answer.trackId);
    return track ? [track] : [];
  });
  const weak = useMemo(() => {
    const counts = new Map<string, number>();
    for (const track of missed) for (const name of track.artists) counts.set(name, (counts.get(name) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3);
  }, [missed]);

  function listen(track: GameTrack) {
    audio.current?.pause();
    if (listening === track.id) {
      setListening(null);
      return;
    }
    const element = new Audio(track.src());
    element.onended = () => setListening(null);
    audio.current = element;
    setListening(track.id);
    // 失敗の印を消すのは、この曲がまだ選ばれているときだけ（すぐ別の曲を押すと、前の曲の取り消しの失敗が後から届く）
    void element.play().catch(() => {
      if (audio.current === element) setListening(null);
    });
  }

  return (
    <section className="game-result">
      {/* 結果の見せ場：ランク（S〜D）と、数え上がるスコア。「全問正解！」は、全問に正解したときだけ（正解が少ないのに、祝わない） */}
      <div className="game-hero" data-grade={grade} data-perfect={perfect ? "" : undefined}>
        <div className="game-grade-wrap">
          {(grade === "S" || grade === "A") && <span className="game-grade-rays" aria-hidden="true" />}
          <GradeEmblem grade={grade} />
          <div className="game-grade" ref={gradeRef} role="img" aria-label={`${t("game.result.grade")} ${grade}`}><span>{grade}</span></div>
          {grade !== "D" && (
            <span className="game-grade-sparkles" aria-hidden="true">
              {Array.from({ length: grade === "S" ? 8 : grade === "A" ? 6 : 4 }, (_, i) => <i key={i} style={{ "--i": i } as CSSProperties} />)}
            </span>
          )}
        </div>
        <p className="game-result-banner" data-cleared={perfect ? "" : undefined}>
          {exam ? (isPassed(result) ? t("game.result.passed", { grade }) : t("game.result.failed"))
            : perfect ? t("game.result.cleared") : result.cleared ? t("game.result.finished") : t("game.result.over")}
        </p>
        <p className="game-score"><span>{t("game.result.score")}</span><strong>{shownScore.toFixed(1)}<small>%</small></strong></p>
        {(record || stage.rank !== null) && (
          <p className="game-badges">
            {record && <span className="game-record">{t("game.result.record")}</span>}
            {stage.rank !== null && !record && <span className="game-rank">{t("game.result.rank", { n: stage.rank })}</span>}
          </p>
        )}
      </div>
      <div className="game-result-actions">
        <button type="button" className="btn primary" onClick={onAgain}>{t("game.result.again")}</button>
        <button type="button" className="btn" onClick={onLevels}>{t("game.result.levels")}</button>
        <button type="button" className="btn" onClick={onHome}>{t("game.result.home")}</button>
      </div>
      <div className="game-stats">
        {/* イントロクイズは、間違えても続くので「最大コンボ」を出す（曲当ては、正解数がそのまま連続正解の数なので、正答率を出す） */}
        <div><span>{t("game.result.correct")}</span><strong>{result.correct} / {questionsOf(result)}</strong></div>
        {!exam
          ? <div><span>{t("game.result.maxCombo")}</span><strong>{maxStreakOf(answers)}</strong></div>
          : <div><span>{t("game.result.understanding")}</span><strong>{result.understanding}%</strong></div>}
        <div><span>{t("game.result.time")}</span><strong>{formatSeconds(result.totalSec)}</strong></div>
        <div><span>{t("game.result.average")}</span><strong>{result.correct ? `${result.averageSec.toFixed(1)}s` : "—"}</strong></div>
      </div>
      {/* アーティスト検定は出題が 1 人の曲だけなので、「苦手なアーティスト」は出さない */}
      {stage.artist === null && weak.length > 0 && (
        <div className="game-weak">
          <h3>{t("game.result.weak")}</h3>
          <ul>{weak.map(([artist, count]) => <li key={artist}><span>{artist}</span><span>{count}</span></li>)}</ul>
        </div>
      )}
      {missed.length > 0 && (
        <div className="game-missed">
          <h3>{t("game.result.missed")}</h3>
          <ul>
            {missed.map((track) => (
              <li key={track.id}>
                <span className="game-missed-art" aria-hidden="true">{track.art ? <img src={track.art} alt="" loading="lazy" /> : <NoteIcon />}</span>
                <span className="game-missed-text"><strong>{track.title}</strong><span>{formatArtists(track.artist)}</span></span>
                <button type="button" className="btn" onClick={() => listen(track)} aria-label={listening === track.id ? t("game.result.stop") : t("game.result.listen")}>
                  {listening === track.id ? <PauseIcon /> : <PlayIcon />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
