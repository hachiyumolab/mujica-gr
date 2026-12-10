// ゲームの記録を、サーバーと合わせる（F25）。サーバーを使っていないときは何もしない。
import { syncGameRecords } from "../qiDrive/client";
import { mergeRecords, recordsToSend } from "./gameRecords";

const BATCH = 1000; // サーバーが一度に受け取る数
const PREFIX = "server:"; // サーバーのライブラリの名前の先頭

/** 合わせて、この端末の記録が変わったら true。つながらないときは false（次の機会に合わせる） */
export async function syncGame(scope: string): Promise<boolean> {
  if (!scope.startsWith(PREFIX)) return false;
  const baseUrl = scope.slice(PREFIX.length);
  try {
    const mine = recordsToSend(scope);
    let records = (await syncGameRecords(baseUrl, mine.slice(0, BATCH))).records;
    for (let sent = BATCH; sent < mine.length; sent += BATCH) {
      records = (await syncGameRecords(baseUrl, mine.slice(sent, sent + BATCH))).records;
    }
    return mergeRecords(scope, records);
  } catch {
    return false;
  }
}
