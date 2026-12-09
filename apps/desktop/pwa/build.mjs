import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const icons = ["any", "maskable"].flatMap((purpose) => [192, 512].map((size) => ({
  src: `/icon${purpose === "maskable" ? "-maskable" : ""}-${size}.png`,
  sizes: `${size}x${size}`,
  type: "image/png",
  purpose,
})));
const touchIcon = "apple-touch-icon.png";

export function pwaBuild() {
  return {
    name: "mujica-pwa",
    apply: "build",
    transformIndexHtml(html) {
      return {
        html: html.replace("initial-scale=1.0", "initial-scale=1.0, viewport-fit=cover"),
        tags: [
          { tag: "link", attrs: { rel: "manifest", href: "/manifest.webmanifest" } },
          { tag: "link", attrs: { rel: "apple-touch-icon", href: `/${touchIcon}` } },
          // iPhone のホーム画面から開いたとき、時計や電池の帯は透かさない。透かす指定（black-translucent）だと、
          // 画面の高さが帯の分だけ短くなって下に空白が残る iOS がある。帯の色は theme-color（src/pwa.ts）で地に合わせる
          { tag: "meta", attrs: { name: "apple-mobile-web-app-capable", content: "yes" } },
          { tag: "meta", attrs: { name: "apple-mobile-web-app-status-bar-style", content: "default" } },
        ],
      };
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const manifest = JSON.stringify({
          id: "/",
          name: "Muj¡c@",
          short_name: "Muj¡c@",
          start_url: "/",
          scope: "/",
          display: "standalone",
          icons,
        }, null, 2);
        this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: manifest });
        const iconFiles = [...icons.map(({ src }) => src.slice(1)), touchIcon].map((fileName) => {
          const source = readFileSync(new URL(`./icons/${fileName}`, import.meta.url));
          this.emitFile({ type: "asset", fileName, source });
          return { fileName, source };
        });

        // 音源を含めず、ビルドで生成した画面とアイコンだけを事前に保存する。
        const assets = Object.keys(bundle).filter((name) => name.startsWith("assets/")).sort();
        const worker = readFileSync(new URL("./service-worker.js", import.meta.url), "utf8");
        const stamp = createHash("sha256").update(worker).update(manifest).update(assets.join("\n"));
        stamp.update(bundle["index.html"].source);
        for (const { source } of iconFiles) stamp.update(source);
        const cache = `mujica-pwa-${stamp.digest("hex").slice(0, 16)}`;
        const files = ["index.html", "manifest.webmanifest", ...iconFiles.map(({ fileName }) => fileName), ...assets];
        const source = `const CACHE = ${JSON.stringify(cache)};\nconst FILES = ${JSON.stringify(files.map((name) => `/${name}`))};\n${worker}`;
        this.emitFile({ type: "asset", fileName: "service-worker.js", source });
      },
    },
  };
}
