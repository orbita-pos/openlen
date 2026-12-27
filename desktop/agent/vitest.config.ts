import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Len's own agent runs in Node, not in the window: its tests go apart from the page's.
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url)).replaceAll("\\", "/");
export default defineConfig({
  root: at("./"),
  resolve: { alias: [{ find: /^@\//, replacement: at("../../") }] },
  test: { environment: "node", include: ["**/*.test.ts"], testTimeout: 30_000 },
});
