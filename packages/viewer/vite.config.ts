// Dev server for the viewer. /ground/<token>/<table>.arrow, /world/<table>, /aircraft and /auth/ are
// proxied to the Rust cell generator (`cellgen serve`, which builds cells on a
// miss; CELLGEN_SERVER overrides its URL).
// CELLGEN_SERVER="" turns the proxy off, so cells are served as static files
// from a public directory instead (VIEWER_DATA, or the harness's), as the
// hermetic e2e test does. `vite build` writes the release build to dist/,
// which `cellgen serve --static` serves (the container, docs/serverless-plan.md).

import { defineConfig } from "vite";

const cellgenServer = process.env.CELLGEN_SERVER ?? "http://127.0.0.1:5175";
/** Where the game's code goes in the build (not the entry's). */
const GAME = "game/[name]-[hash].js";

export default defineConfig({
  root: import.meta.dirname,
  publicDir: process.env.VIEWER_DATA ?? false,
  // The voices' worker (voice-worker.ts) imports, and splits into chunks; it's the game's, under /game/ too.
  worker: { format: "es", rollupOptions: { output: { entryFileNames: GAME, chunkFileNames: GAME } } },
  // The entry (boot.ts: sign-in) and the promo pictures behind it are public, under /assets/; the game's code, loaded
  // once the player is let in, is under /game/, behind CloudFront's signed cookies (deploy/app.yml).
  // The game is the chunk boot.ts imports dynamically; a chunk it shares with the entry (sign-in.ts) stays public.
  build: { rollupOptions: { output: { chunkFileNames: (c) => (c.isDynamicEntry ? GAME : "assets/[name]-[hash].js") } } },
  server: {
    port: 5173,
    proxy: cellgenServer ? {
      "/aircraft": { target: cellgenServer },
      "/world": { target: cellgenServer },
      "/auth": { target: cellgenServer },
      "/ground": { target: cellgenServer, timeout: 600_000, proxyTimeout: 600_000 },
    } : undefined,
  },
});
