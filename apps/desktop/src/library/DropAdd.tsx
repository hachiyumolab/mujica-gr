// 画面のどこに音声ファイルやフォルダを落としても、曲を追加できるようにする（F24）。
//   アプリ：この端末のライブラリに追加する（サーバーへは、曲の ↑ で送る）
//   ブラウザ版：端末のライブラリが無いので、確認のあと、そのままサーバーにアップロードする
import "./DropAdd.css";
import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { UploadIcon } from "../icons";
import { IS_PWA } from "../pwa";
import { addLocalFile, uploadWebFile } from "../qiDrive/client";
import { ConfirmDialog } from "../screens/ConfirmDialog";
import { droppedAudioFiles } from "./fileIntake";
import { useLibrary } from "./LibraryContext";

export function DropAdd({ notify }: { notify: (text: string) => void }) {
  const { reload, online } = useLibrary();
  const [over, setOver] = useState(false); // ファイルを持って、画面の上にいる
  const [waiting, setWaiting] = useState<File[] | null>(null); // 送る前の確認を待っている曲（ブラウザ版）
  const busy = useRef(false);
  const enabled = IS_PWA || isTauri();

  // 1 曲ずつ処理して、失敗があっても残りは続ける
  const run = useCallback(async (files: File[]) => {
    if (busy.current) return;
    busy.current = true;
    let done = 0;
    let failed = 0;
    for (const [i, file] of files.entries()) {
      notify(t(IS_PWA ? "qd.uploading" : "add.adding", { i: i + 1, n: files.length }));
      try {
        await (IS_PWA ? uploadWebFile("", file) : addLocalFile(file));
        done += 1;
      } catch {
        failed += 1;
      }
    }
    busy.current = false;
    notify(failed === 0
      ? t(IS_PWA ? "qd.uploaded" : "add.added", { count: done })
      : t(IS_PWA ? "add.uploadedPartial" : "add.addedPartial", { count: done, failed }));
    if (done > 0) reload();
  }, [notify, reload]);

  useEffect(() => {
    if (!enabled) return;
    let internal = false; // アプリの中のドラッグ（ジャケットの画像などは、ファイルに見えることがある）
    let depth = 0;
    const isFiles = (e: DragEvent) => !internal && !!e.dataTransfer?.types.includes("Files");
    const reset = () => {
      depth = 0;
      setOver(false);
    };
    const onDragStart = () => { internal = true; };
    const onDragEnd = () => { internal = false; reset(); };
    const onEnter = (e: DragEvent) => {
      if (!isFiles(e)) return;
      depth += 1;
      setOver(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!isFiles(e)) return;
      depth -= 1;
      if (depth <= 0) reset();
    };
    const onOver = (e: DragEvent) => {
      if (!isFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onDrop = (e: DragEvent) => {
      if (!isFiles(e) || !e.dataTransfer) return;
      e.preventDefault();
      reset();
      void droppedAudioFiles(e.dataTransfer).then((files) => {
        if (files.length === 0) notify(t("add.none"));
        else if (!IS_PWA) void run(files);
        else if (!online) notify(t("err.noServer"));
        else setWaiting(files);
      });
    };
    window.addEventListener("dragstart", onDragStart);
    window.addEventListener("dragend", onDragEnd);
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [enabled, online, notify, run]);

  return (
    <>
      {over && (
        <div className="drop-add" aria-hidden="true">
          <div className="drop-add-card">
            <UploadIcon />
            <p>{t(IS_PWA ? "add.dropUpload" : "add.dropDevice")}</p>
          </div>
        </div>
      )}
      {waiting && (
        <ConfirmDialog
          title={t("add.confirmUploadTitle", { count: waiting.length })}
          message={t("add.confirmUploadMsg")}
          confirmLabel={t("add.upload")}
          tone="primary"
          onConfirm={() => {
            const files = waiting;
            setWaiting(null);
            void run(files);
          }}
          onCancel={() => setWaiting(null)}
        />
      )}
    </>
  );
}
