import { defineConfig } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [sveltekit()],

  // Vite's default build target is ES2020, so esbuild lowers ES2021's logical
  // assignment (`||=`). xterm.js (要件76) ships TypeScript enums compiled to
  // `let r;(P=>…)(r||={})`, and the lowered form came out as
  // `(void 0||(i={}))` — a reference to an undeclared `i`. The terminal then
  // froze on the first DECRQM query (`CSI ? Ps $ p`, sent by vim and others).
  // Every browser in the default list supports ES2021 already, so only the
  // ES baseline moves (the WKWebView of every supported macOS has it).
  build: {
    target: ["es2021", "edge88", "firefox79", "chrome87", "safari14"],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
