// 実行中の OS に合わせて、同じ操作を案内するキー表記を変える。
export const IS_MAC = /Mac/i.test(globalThis.navigator?.platform ?? "");

export function commandKey(key: string, isMac = IS_MAC): string {
  return isMac ? `⌘${key}` : `Ctrl+${key}`;
}

// 文字入力中や修飾キーとの組み合わせを、単独の文字キーとして扱わない。
export function playerLetterOf(event: Pick<KeyboardEvent,
  "key" | "defaultPrevented" | "repeat" | "isComposing" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): string | undefined {
  if (event.defaultPrevented || event.repeat || event.isComposing ||
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return undefined;
  return /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : undefined;
}
