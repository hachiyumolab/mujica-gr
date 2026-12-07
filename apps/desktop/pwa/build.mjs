import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const icons = [
  ["icon-192.png", "android/mipmap-xxxhdpi/ic_launcher.png", "192x192"],
  ["icon-512.png", "icon.png", "512x512"],
  ["touch-icon.png", "ios/AppIcon-60x60@3x.png", "180x180"],
];

export function pwaBuild() {
  return {
    name: "mujica-pwa",
    apply: "build",
    transformIndexHtml(html) {
      return {
        html: html.replace("initial-scale=1.0", "initial-scale=1.0, viewport-fit=cover"),
        tags: [
          { tag: "link", attrs: { rel: "manifest", href: "/manifest.webmanifest" } },
          { tag: "link", attrs: { rel: "apple-touch-icon", href: "/touch-icon.png" } },
        ],
      };
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const manifest = JSON.stringify({
          id: "/",
          name: "Mujic@ GR",
          short_name: "Mujic@ GR",
          start_url: "/",
          scope: "/",
          display: "standalone",
          icons: icons.slice(0, 2).map(([fileName, , sizes]) => ({ src: `/${fileName}`, sizes, type: "image/png" })),
        }, null, 2);
        this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: manifest });
        const iconFiles = icons.map(([fileName, original]) => {
          const source = readFileSync(new URL(`../src-tauri/icons/${original}`, import.meta.url));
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
