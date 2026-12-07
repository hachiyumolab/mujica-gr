import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { pwaBuild } from "./pwa/build.mjs";

// @ts-expect-error process is a nodejs global
const { TAURI_DEV_HOST: host, MUJICA_PWA_API_URL: pwaApi } = process.env;

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const pwa = mode === "pwa";
  // 試作の開発・プレビューでも、ブラウザーからは同じ配信元の API としてアクセスする。
  const proxy = pwa && pwaApi ? { "/api/v1": { target: pwaApi, changeOrigin: true } } : undefined;
  return {
    plugins: pwa ? [react(), pwaBuild()] : [react()],
    build: { outDir: pwa ? "dist-pwa" : "dist" },
    preview: { proxy },

    // Tauri 開発時のポートは固定し、Rust 側のエラーを消したりファイルを監視したりしない。
    clearScreen: false,
    server: {
      proxy,
      port: pwa ? 5173 : 1420,
      strictPort: true,
      host: !pwa && host || false,
      hmr: !pwa && host ? { protocol: "ws", host, port: 1421 } : undefined,
      watch: { ignored: ["**/src-tauri/**"] },
    },
  };
});
