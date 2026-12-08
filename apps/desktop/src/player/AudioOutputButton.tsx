// プレーヤーの音量の隣に置く「出力先」のボタン。押すと、上に機器の一覧を開く（デスクトップ版だけ）。
import { useCallback, useEffect, useRef, useState } from "react";
import { OutputIcon } from "../icons";
import { t } from "../i18n";
import { TrackMenu, type MenuEntry } from "../screens/TrackMenu";
import {
  applyAudioOutput,
  chooseAudioOutput,
  chosenOutput,
  chosenPresent,
  listOutputs,
  outputSelectable,
  unlockOutputNames,
  watchAudioOutput,
  type AudioOutput,
} from "./audioOutput";

const SELECTABLE = outputSelectable();

export function AudioOutputButton({ className }: { className?: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [outputs, setOutputs] = useState<AudioOutput[]>([]);
  const [, setRevision] = useState(0);

  // 起動したときに、前回選んだ出力先を当てる。選択や抜き差しで変わったら、表示を更新する
  useEffect(() => {
    if (!SELECTABLE) return;
    void applyAudioOutput();
    return watchAudioOutput(() => setRevision((value) => value + 1));
  }, []);

  const refresh = useCallback(async () => {
    setOutputs(await listOutputs().catch(() => []));
  }, []);

  // 開いている間に機器を抜き差ししたら、一覧を読み直す
  useEffect(() => {
    if (!menu) return;
    const devices = navigator.mediaDevices;
    const reload = () => void refresh();
    devices.addEventListener("devicechange", reload);
    return () => devices.removeEventListener("devicechange", reload);
  }, [menu, refresh]);

  const closeMenu = useCallback(() => {
    setMenu(null);
    if (document.activeElement?.closest('[role="menu"]')) trigger.current?.focus();
  }, []);

  if (!SELECTABLE) return null;

  const chosen = chosenOutput();
  const present = chosenPresent();
  const named = outputs.some((output) => output.label);
  const nameOf = (output: AudioOutput, index: number) => output.label || t("output.unnamed", { n: index + 1 });
  const currentName = chosen ? (chosen.label || t("output.label")) : t("output.system");

  const entries: MenuEntry[] = [
    { kind: "heading", label: t("output.label") },
    { kind: "item", label: t("output.system"), checked: !chosen, onSelect: () => void chooseAudioOutput(null) },
    ...outputs.map((output, index): MenuEntry => ({
      kind: "item",
      label: nameOf(output, index),
      checked: !!chosen && present && (chosen.id === output.id || (!!output.label && chosen.label === output.label)),
      onSelect: () => void chooseAudioOutput(output),
    })),
  ];
  // 選んだ機器が抜けているときは、選んだことが分かるように残す（押しても何もしない）
  if (chosen && !present) {
    entries.push({ kind: "item", label: t("output.disconnected", { name: chosen.label || t("output.label") }), checked: true, disabled: true, onSelect: () => {} });
  }
  // 名前が読めないときだけ、読めるようにする項目を出す
  if (outputs.length > 0 && !named) {
    entries.push(
      { kind: "divider" },
      { kind: "heading", label: t("output.showNamesNote") },
      {
        kind: "item",
        label: t("output.showNames"),
        keepOpen: true,
        onSelect: () => void unlockOutputNames().then(refresh),
      },
    );
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        aria-label={t("output.current", { name: currentName })}
        title={t("output.current", { name: currentName })}
        onMouseDown={(event) => { if (menu) event.stopPropagation(); }}
        onClick={async (event) => {
          if (menu) {
            closeMenu();
            return;
          }
          const bounds = event.currentTarget.getBoundingClientRect();
          await refresh();
          setMenu({ x: bounds.left, y: bounds.top - 4 });
        }}
      >
        <OutputIcon />
      </button>
      {menu && <TrackMenu {...menu} above anchor entries={entries} onClose={closeMenu} />}
    </>
  );
}
