import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

// Pages + service worker. The content script is built separately (vite.content.config.ts)
// because content scripts can't load shared ES-module chunks.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: resolve(__dirname, "src/popup/index.html"),
        sidepanel: resolve(__dirname, "src/sidepanel/index.html"),
        worker: resolve(__dirname, "src/background/worker.ts"),
      },
      output: { entryFileNames: (c) => (c.name === "worker" ? "worker.js" : "assets/[name]-[hash].js") },
    },
  },
  test: { environment: "jsdom", setupFiles: ["tests/setup.ts"], include: ["tests/**/*.test.{ts,tsx}"] },
});
