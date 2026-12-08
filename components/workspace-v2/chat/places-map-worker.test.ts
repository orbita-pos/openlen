// @vitest-environment node
// The map's worker is served from public/ (places-map-canvas.tsx): it must be the installed MapLibre's.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8").replaceAll(String.fromCharCode(13), "");

it("the served worker is the installed MapLibre's", () => {
  const { version } = JSON.parse(read("node_modules/maplibre-gl/package.json")) as { version: string };
  const worker = `maplibre-gl/${version}/maplibre-gl-worker.mjs`;
  expect(read("components/workspace-v2/chat/places-map-canvas.tsx")).toContain(`/${worker}`);
  expect(read(`public/${worker}`) === read("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs")).toBe(true);
});
