// サーバーが「この画面に、音の中身を読ませてよい」（CORS）と知らせてくれるかを、確かめて覚える。
// DJ の技は、音を Web Audio に通して加工する。CORS の知らせが無い音は、通すと無音になるので、通す前に確かめる。
//
// ユーザーが何かを設定しなくても自動で使えるよう、次のようにする：
//   ・確かめるのは自動（アプリを開いたときと、曲を読み込むとき）。
//   ・「読めない」という結果は、一定の時間（RETRY_MS）がたったら、自動で確かめ直す。
//     サーバーを更新して許可が入っても、アプリを開き直さなくてよい（古い結果を、起動中ずっと信じ続けない）。
//   ・確かめ直しているあいだも、答えは今までのまま（読めない）。答えが null（確認中）になって、通常再生が止まることはない。
//   ・「読める」は、そのまま覚える。

export const RETRY_MS = 30_000; // 「読めない」と分かったサーバーを、確かめ直す間隔

export type ServerCheck = (server: string) => Promise<boolean>;

export type ServerProbe = {
  /** 今わかっている答え。まだ確かめていなければ null（確かめ始める）。「読めない」が古ければ、答えはそのままで確かめ直す */
  status: (server: string) => boolean | null;
};

export function createServerProbe(check: ServerCheck, now: () => number = Date.now, retryMs: number = RETRY_MS): ServerProbe {
  const answers = new Map<string, { ok: boolean; at: number }>();
  const running = new Set<string>();

  const start = (server: string) => {
    if (running.has(server)) return;
    running.add(server);
    void check(server)
      .catch(() => false)
      .then((ok) => {
        answers.set(server, { ok, at: now() });
        running.delete(server);
      });
  };

  return {
    status(server) {
      const known = answers.get(server);
      if (!known) {
        start(server);
        return null;
      }
      if (!known.ok && now() - known.at >= retryMs) start(server);
      return known.ok;
    },
  };
}
