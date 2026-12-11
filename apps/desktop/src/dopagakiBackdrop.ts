// D.P.G.K.モードの「着せ替え」：スキンごとに、背景のモチーフと、飛ぶものの形を変える。
// 動きの仕組み（拍で弾む・盛り上がりの入りで光る・限界突破）は共通で、ここは「何を描くか」だけを受け持つ。
// 色は呼び出し側がデザイントークン（--dopa-1〜3）から読んで渡す。

/** 着せ替えの種類。標準は宇宙、オーシャンはビーチ（夜は夜光虫の海）、フォレストは森、ラテはカフェ、Terminal は端末 */
export type Motif = "galaxy" | "ocean" | "forest" | "latte" | "terminal";

/** スキンの名前（<html data-theme>）から、着せ替えの種類を決める。知らない名前は宇宙 */
export function motifOf(theme: string | undefined): Motif {
  switch (theme) {
    case "ocean":
    case "forest":
    case "latte":
    case "terminal":
      return theme;
    default:
      return "galaxy";
  }
}

/** 今のスキンの着せ替え */
export function currentMotif(): Motif {
  return motifOf(document.documentElement.dataset.theme);
}

// Terminal の文字の雨に使う文字（数字・カタカナ・記号）
const GLYPHS = "01アイウエオカキクケコサシスセソタチツテト<>/{}=+*#$";

/** 番号から、文字の雨の 1 文字を選ぶ（同じ番号なら同じ文字。負の数でもよい） */
export function glyphOf(n: number): string {
  const i = Math.floor(n) % GLYPHS.length;
  return GLYPHS[i < 0 ? i + GLYPHS.length : i];
}

/** 毎回同じ並びの、背景の粒の素（位置 0〜1・奥行き z・位相） */
export type Seed = { x: number; y: number; z: number; phase: number };

/** 背景を描くのに要るもの */
export type Backdrop = {
  g: CanvasRenderingContext2D;
  width: number;
  height: number;
  clock: number; // 停止中はゆっくり進む演出の時計（ミリ秒）
  yaw: number; // マウスによる向き（奥行きのずれに使う）
  pitch: number;
  bass: number; // 0〜1 くらいの低音
  high: number; // 0〜1 くらいの高音
  power: number; // 強さ（0〜1）
  dark: boolean;
  colors: readonly [string, string, string]; // --dopa-1, --dopa-2, --dopa-3
  ink: string; // 文字色（ダークの星などの白い光）
  seeds: readonly Seed[];
};

const wrap = (v: number) => ((v % 1) + 1) % 1;

/** 背景のモチーフを描く。呼ぶ前に、合成の方法（ダークは lighter）を決めておく */
export function drawBackdrop(motif: Motif, b: Backdrop): void {
  switch (motif) {
    case "ocean":
      return ocean(b);
    case "forest":
      return forest(b);
    case "latte":
      return latte(b);
    case "terminal":
      return terminal(b);
    default:
      return galaxy(b);
  }
}

// 宇宙：またたく星
function galaxy({ g, width, height, clock, yaw, pitch, high, power, dark, colors, ink, seeds }: Backdrop) {
  g.fillStyle = dark ? ink : colors[1];
  for (const star of seeds) {
    const x = wrap(star.x + clock * 0.0000045 * star.z - yaw * 0.02 * star.z) * width;
    const y = wrap(star.y - pitch * 0.02 * star.z) * height;
    g.globalAlpha = Math.min(1, (0.25 + 0.45 * star.z) * (0.75 + 0.25 * Math.sin(clock / 900 + star.phase) * (1 + high)));
    g.beginPath();
    g.arc(x, y, star.z * (0.9 + high * power * 0.9), 0, Math.PI * 2);
    g.fill();
  }
}

// ビーチ：立ちのぼる泡と、低音で寄せては返す波。夜（ダーク）は波打ち際が夜光虫のように青く光る
function ocean({ g, width, height, clock, yaw, pitch, bass, high, power, dark, colors, seeds }: Backdrop) {
  // 泡：ゆらゆら揺れながら上へ
  g.lineWidth = 0.9;
  for (let i = 0; i < Math.min(110, seeds.length); i += 1) {
    const s = seeds[i];
    const x = wrap(s.x - yaw * 0.02 * s.z + 0.012 * Math.sin(clock / 1400 + s.phase * 3)) * width;
    const y = wrap(s.y - clock * 0.000012 * (0.5 + s.z) - pitch * 0.02 * s.z) * height;
    const r = 1.2 + s.z * 3.4 * (1 + high * power * 0.5);
    g.globalAlpha = (0.18 + 0.4 * s.z) * (dark ? 0.9 : 0.7);
    g.strokeStyle = g.fillStyle = dark ? colors[2] : colors[0];
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(x - r * 0.35, y - r * 0.35, r * 0.25, 0, Math.PI * 2);
    g.fill();
  }
  // 波：奥から手前へ 3 本。低音で大きくうねる
  for (let k = 0; k < 3; k += 1) {
    const base = height * (0.83 + k * 0.055);
    const amp = (5 + k * 4) * (1 + bass * power * 1.8);
    const color = colors[[1, 0, 2][k]];
    g.beginPath();
    for (let x = -16; x <= width + 16; x += 16) {
      const y = base + Math.sin(x / (150 + k * 40) + clock / (1700 - k * 300) + k * 1.7) * amp + Math.sin(x / 57 - clock / 900) * amp * 0.25;
      if (x === -16) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokeStyle = color;
    if (dark && k === 2) {
      // 夜光虫：一番手前の波頭が、太くにじんで光る
      g.globalAlpha = 0.12 + 0.25 * bass * power;
      g.lineWidth = 10;
      g.stroke();
    }
    g.globalAlpha = (dark ? 0.55 : 0.4) * (1 - k * 0.15);
    g.lineWidth = 1.6;
    g.stroke();
    // 波の下の水を、ごく淡く塗る
    g.lineTo(width + 16, height);
    g.lineTo(-16, height);
    g.closePath();
    g.globalAlpha = dark ? 0.05 : 0.06;
    g.fillStyle = color;
    g.fill();
  }
}

// 森：右上から差す木漏れ日の光の柱、ふわふわ光る蛍（ライトは花粉）、ゆっくり舞い落ちる葉
function forest({ g, width, height, clock, yaw, pitch, bass, high, power, dark, colors, seeds }: Backdrop) {
  // 光の柱
  for (let k = 0; k < 4; k += 1) {
    const top = width * (0.5 + k * 0.13) + Math.sin(clock / 4000 + k) * 20 - yaw * 20;
    const spread = 60 + k * 25;
    const shaft = g.createLinearGradient(top, 0, top - height * 0.55, height);
    shaft.addColorStop(0, colors[2]);
    shaft.addColorStop(1, "transparent");
    g.globalAlpha = (dark ? 0.07 : 0.1) * (1 + bass * power * 0.6);
    g.fillStyle = shaft;
    g.beginPath();
    g.moveTo(top - spread * 0.3, -10);
    g.lineTo(top + spread * 0.3, -10);
    g.lineTo(top - height * 0.55 + spread, height);
    g.lineTo(top - height * 0.55 - spread, height);
    g.closePath();
    g.fill();
  }
  // 蛍：あちこちをさまよい、ゆっくり明滅する（1 匹ずつ別の速さ。画面全体は明滅しない）
  for (let i = 0; i < Math.min(70, seeds.length); i += 1) {
    const s = seeds[i];
    const x = wrap(s.x + 0.015 * Math.sin(clock / (2300 + s.phase * 400) + s.phase * 7) - yaw * 0.02 * s.z) * width;
    const y = wrap(s.y + 0.012 * Math.cos(clock / (1900 + s.phase * 300) + s.phase * 5) - clock * 0.000003 * s.z - pitch * 0.02 * s.z) * height;
    const pulse = Math.max(0, Math.sin(clock / (1100 + s.phase * 200) + s.phase * 9)) ** 2 * (0.6 + 0.4 * (1 + high * power));
    if (pulse < 0.02) continue;
    const r = 5 + s.z * 8;
    const halo = g.createRadialGradient(x, y, 0, x, y, r);
    halo.addColorStop(0, colors[2]);
    halo.addColorStop(1, "transparent");
    g.globalAlpha = pulse * (dark ? 0.55 : 0.3);
    g.fillStyle = halo;
    g.fillRect(x - r, y - r, r * 2, r * 2);
    g.globalAlpha = Math.min(1, pulse * (dark ? 1 : 0.6));
    g.fillStyle = colors[2];
    g.beginPath();
    g.arc(x, y, 0.8 + s.z, 0, Math.PI * 2);
    g.fill();
  }
  // 葉：左右に揺れながら、くるくる落ちる
  g.fillStyle = colors[1];
  for (let i = 70; i < Math.min(100, seeds.length); i += 1) {
    const s = seeds[i];
    const x = wrap(s.x + 0.03 * Math.sin(clock / 1700 + s.phase * 4) - yaw * 0.02 * s.z) * width;
    const y = wrap(s.y + clock * 0.00001 * (0.6 + s.z) - pitch * 0.02 * s.z) * height;
    g.globalAlpha = (0.15 + 0.35 * s.z) * (dark ? 0.8 : 0.9);
    g.save();
    g.translate(x, y);
    g.rotate((clock / 900) * ((s.phase - 3) / 3));
    leaf(g, 2 + s.z * 5);
    g.restore();
  }
}

// カフェ：カップから立ちのぼる湯気の渦と、ゆっくり上がるミルクの泡
function latte({ g, width, height, clock, yaw, bass, power, dark, colors, seeds }: Backdrop) {
  for (let k = 0; k < 9; k += 1) {
    const x0 = width * (0.08 + k * 0.11 + 0.02 * Math.sin(k * 3.1)) - yaw * 15;
    const steam = g.createLinearGradient(0, height, 0, height * 0.15);
    steam.addColorStop(0, colors[2]);
    steam.addColorStop(1, "transparent");
    g.strokeStyle = steam;
    g.beginPath();
    for (let y = height + 10; y >= height * 0.15; y -= 20) {
      const rise = 1 - y / height;
      const x = x0 + Math.sin(y / 90 + clock / (700 + k * 90) + k) * (14 + rise * 40) * (1 + bass * power * 0.7);
      if (y === height + 10) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    for (const [lineWidth, alpha] of [[14, dark ? 0.05 : 0.07], [2, dark ? 0.16 : 0.2]]) {
      g.globalAlpha = alpha;
      g.lineWidth = lineWidth;
      g.stroke();
    }
  }
  g.fillStyle = colors[2];
  for (let i = 0; i < Math.min(60, seeds.length); i += 1) {
    const s = seeds[i];
    const x = wrap(s.x + 0.01 * Math.sin(clock / 1500 + s.phase * 2)) * width;
    const y = wrap(s.y - clock * 0.000006 * (0.5 + s.z)) * height;
    g.globalAlpha = (0.12 + 0.3 * s.z) * (dark ? 1 : 0.8);
    g.beginPath();
    g.arc(x, y, 1 + s.z * 2.4, 0, Math.PI * 2);
    g.fill();
  }
}

// 端末：降ってくる文字の雨と、走査線。ゆっくり下へ流れる明るい帯（昔の画面の書き換え）
const scanlinePatterns = new Map<string, CanvasPattern | null>();
function terminal({ g, width, height, clock, yaw, bass, power, dark, colors, seeds }: Backdrop) {
  const column = 18;
  const row = 16;
  g.font = `13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const columns = Math.ceil(width / column);
  for (let c = 0; c < columns; c += 1) {
    const s = seeds[c % seeds.length];
    if (s.phase < 2.4) continue; // 6 割ほどの列だけに降らせる
    const trail = 6 + Math.floor(s.z * 10);
    const head = wrap(s.y + clock * (0.00004 + s.z * 0.00006) * (1 + bass * power * 0.8)) * (height + trail * row) - row;
    const x = c * column + column / 2 - yaw * 10 * s.z;
    for (let k = 0; k < trail; k += 1) {
      const y = head - k * row;
      if (y < -row || y > height + row) continue;
      g.globalAlpha = (k === 0 ? 0.9 : 0.55 * (1 - k / trail)) * (0.35 + 0.65 * s.z) * (dark ? 0.75 : 0.4);
      g.fillStyle = k === 0 ? colors[0] : colors[1];
      g.fillText(glyphOf(c * 13 + k * 7 + Math.floor(clock / (180 + s.phase * 50))), x, y);
    }
  }
  // 走査線と書き換えの帯は、色を足すのではなく重ねる
  g.save();
  g.globalCompositeOperation = "source-over";
  const key = dark ? "dark" : "light";
  if (!scanlinePatterns.has(key)) {
    const tile = document.createElement("canvas");
    tile.width = 1;
    tile.height = 3;
    const t = tile.getContext("2d");
    if (t) {
      t.fillStyle = dark ? "rgba(0, 0, 0, 0.35)" : "rgba(0, 0, 0, 0.05)"; // 走査線は色ではなく影なので、黒の濃さで表す
      t.fillRect(0, 0, 1, 1);
    }
    scanlinePatterns.set(key, g.createPattern(tile, "repeat"));
  }
  const pattern = scanlinePatterns.get(key);
  if (pattern) {
    g.globalAlpha = 1;
    g.fillStyle = pattern;
    g.fillRect(0, 0, width, height);
  }
  const band = ((clock / 6000) % 1) * (height + 160) - 80;
  const refresh = g.createLinearGradient(0, band - 80, 0, band + 80);
  refresh.addColorStop(0, "transparent");
  refresh.addColorStop(0.5, colors[0]);
  refresh.addColorStop(1, "transparent");
  g.globalAlpha = dark ? 0.05 : 0.04;
  g.fillStyle = refresh;
  g.fillRect(0, band - 80, width, 160);
  g.restore();
}

// 葉の形（原点が中心。大きさ size）
function leaf(g: CanvasRenderingContext2D, size: number) {
  g.beginPath();
  g.ellipse(0, 0, size, size * 0.45, 0, 0, Math.PI * 2);
  g.fill();
}

/**
 * 球体のまわりを回る破片を 1 つ描く（原点が破片の中心。色は fillStyle に入れておく）。
 * 宇宙はひし形、ビーチは泡、森は葉、カフェはコーヒー豆、端末は文字。
 */
export function drawShard(g: CanvasRenderingContext2D, motif: Motif, size: number, index: number): void {
  switch (motif) {
    case "ocean":
      g.strokeStyle = g.fillStyle;
      g.lineWidth = 1.2;
      g.beginPath();
      g.arc(0, 0, size * 0.6, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(-size * 0.2, -size * 0.2, size * 0.15, 0, Math.PI * 2);
      g.fill();
      return;
    case "forest":
      leaf(g, size * 0.9);
      return;
    case "latte":
      g.beginPath();
      g.ellipse(0, 0, size * 0.75, size * 0.5, 0, 0, Math.PI * 2);
      g.fill();
      g.save();
      g.globalCompositeOperation = "destination-out"; // 豆の真ん中の割れ目
      g.lineWidth = Math.max(1, size * 0.12);
      g.beginPath();
      g.moveTo(-size * 0.6, 0);
      g.quadraticCurveTo(0, size * 0.25, size * 0.6, 0);
      g.stroke();
      g.restore();
      return;
    case "terminal":
      g.font = `${Math.round(size * 1.8)}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(glyphOf(index * 5), 0, 0);
      return;
    default:
      g.beginPath();
      g.moveTo(0, -size);
      g.lineTo(size * 0.45, 0);
      g.lineTo(0, size);
      g.lineTo(-size * 0.45, 0);
      g.fill();
  }
}
