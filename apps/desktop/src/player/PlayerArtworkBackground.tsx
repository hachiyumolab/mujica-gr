import { useState } from "react";

// ジャケットの上下から色を拾う。画像の描画だけで作るので、サーバーの画像もそのまま使える。
export function PlayerArtworkBackground({ art }: { art: string }) {
  const [ready, setReady] = useState(false);

  return (
    <div className="pl-artwork-backdrop" data-ready={ready} aria-hidden="true">
      <div className="pl-artwork-tints">
        <img src={art} alt="" draggable={false} onLoad={() => setReady(true)} />
        <img src={art} alt="" draggable={false} />
      </div>
    </div>
  );
}
