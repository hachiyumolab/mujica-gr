import { useState } from "react";
import { coverAt } from "../screens/libraryData";

// ジャケットの上下から色を拾う。画像の描画だけで作るので、サーバーの画像もそのまま使える。
export function PlayerArtworkBackground({ art }: { art: string }) {
  const [ready, setReady] = useState(false);
  const small = coverAt(art, 160); // 色を拾うだけなので、小さい版で足りる

  return (
    <div className="pl-artwork-backdrop" data-ready={ready} aria-hidden="true">
      <div className="pl-artwork-tints">
        <img src={small} alt="" draggable={false} onLoad={() => setReady(true)} />
        <img src={small} alt="" draggable={false} />
      </div>
    </div>
  );
}
