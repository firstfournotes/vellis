// Tauri doesn't have a Node.js server to do proper SSR
// so we use adapter-static with a fallback to index.html to put the site in SPA mode
// See: https://svelte.dev/docs/kit/single-page-apps
// See: https://v2.tauri.app/start/frontend/sveltekit/ for more info
import adapter from "@sveltejs/adapter-static";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter({
      fallback: "index.html",
    }),
    // private-tests/ (not published; tests that read private files — Issue #826)
    // is type-checked by `pnpm check` too. The generated include is kept as is.
    typescript: {
      config: (tsconfig) => {
        tsconfig.include = [...(tsconfig.include ?? []), "../private-tests/**/*.ts"];
      },
    },
  },
};

export default config;
