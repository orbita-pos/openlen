import { fileURLToPath } from "node:url";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig } from "vitest/config";
import tailwind from "../tailwind.config";

const here = fileURLToPath(new URL("./", import.meta.url)).replaceAll("\\", "/");
const repo = fileURLToPath(new URL("../", import.meta.url)).replaceAll("\\", "/");

// The chat is the web's own source, imported from the repository root: React, next-intl and the rest resolve from the
// root's node_modules, so there is one copy of each. Only Tauri's CLI and the fonts are installed here.
export default defineConfig({
  root: here,
  clearScreen: false,
  esbuild: { jsx: "automatic" },
  plugins: [
    {
      // The themes' list is the web's; there its scenes are read from the disk, here they are files of the app (`themes.ts`).
      name: "no-scenes-from-disk",
      enforce: "pre",
      resolveId: (id, from) => (id === "./read-scene" && from?.includes("/lib/themes/bundled/") ? "\0no-scenes" : null),
      load: (id) => (id === "\0no-scenes" ? "export const readBundledScene = () => '';" : null),
    },
    {
      // The shared CSS asks for "Inter", the name next/font gives it on the web; the package calls it "Inter Variable".
      name: "inter-by-its-web-name",
      enforce: "pre",
      transform: (code, id) => (id.includes("@fontsource-variable/inter/") ? code.replaceAll("Inter Variable", "Inter") : null),
    },
  ],
  // Shared modules read a few public variables, which the web inlines at build time. Here, only where pages are published.
  define: { "process.env": JSON.stringify({ NEXT_PUBLIC_PUBLISH_BASE_HOST: "openlen.app" }) },
  resolve: { alias: [{ find: /^@\//, replacement: repo }], dedupe: ["react", "react-dom"] },
  css: {
    postcss: {
      plugins: [
        tailwindcss({ ...tailwind, content: [`${here}src/**/*.tsx`, `${repo}components/**/*.{ts,tsx}`, `${repo}lib/**/*.{ts,tsx}`] }),
        autoprefixer(),
      ],
    },
  },
  server: { host: "127.0.0.1", port: 1420, strictPort: true, fs: { allow: [repo] }, watch: { ignored: ["**/src-tauri/**"] } },
  // Never the root's /public: it holds the web's own files (app catalogs, templates).
  publicDir: false,
  // No asset inlined as `data:`: the window's policy takes fonts only from the app's own files.
  build: { target: "chrome120", outDir: "dist", emptyOutDir: true, assetsInlineLimit: 0 },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], css: false },
});
