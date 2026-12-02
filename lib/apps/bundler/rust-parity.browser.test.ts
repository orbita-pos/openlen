// @vitest-environment node
//
// Differential parity + real Chromium verification + head-to-head benchmark
// between `esbuild-wasm` (`wasm`) and `@openlen/bundler` (`rust`).
import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import puppeteer, { type Browser } from "puppeteer";

import { traductorDeMapas, textoDelError } from "@/lib/ai/sitio-del-error";
import { FICHEROS } from "@/lib/apps/shadcn-fixture";
import { buildDashboard } from "@/lib/artifacts/adapters/dashboard/compile";
import { bundleFunctions } from "@/lib/functions/bundler/bundle-functions";
import {
  setBundlerShadowLogger,
  type BundlerShadowDivergence,
} from "./async-shadow";
import { bundleApp, stopBundlerWorker } from "./bundle-app";

const APP = { catalogo: "2026-11", entrada: "/src/main.jsx" } as const;

describe("Rust vs WASM bundler parity & Chromium execution", () => {
  const prevEngine = process.env.OPENLEN_BUNDLER_ENGINE;
  let browser: Browser | null = null;
  let server: Server | null = null;
  let baseUrl = "";
  let currentJs = "";

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/bundle.js") {
        res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
        res.end(currentJs);
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Parity</title></head>' +
          '<body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>',
      );
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("no server port");
    baseUrl = `http://127.0.0.1:${addr.port}`;
    browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
  }, 60_000);

  afterEach(() => {
    if (prevEngine === undefined) delete process.env.OPENLEN_BUNDLER_ENGINE;
    else process.env.OPENLEN_BUNDLER_ENGINE = prevEngine;
    setBundlerShadowLogger(null);
  });

  afterAll(async () => {
    stopBundlerWorker();
    await browser?.close();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  });

  it("renders identical interactive shadcn DOM & state transitions in Chromium under both engines", async () => {
    const runInChromium = async (engine: "wasm" | "rust") => {
      process.env.OPENLEN_BUNDLER_ENGINE = engine;
      const b = await bundleApp({
        carpeta: {
          ...FICHEROS,
          "/src/marca.ts": `export const ENGINE = ${JSON.stringify(engine)};\n`,
        },
        app: APP,
        modo: "produccion",
      });
      expect(b?.ok, `${engine} failed: ${JSON.stringify(b)}`).toBe(true);
      if (!b?.ok) throw new Error("bundle failed");
      currentJs = b.js;

      const page = await browser!.newPage();
      const pageErrors: string[] = [];
      page.on("pageerror", (e) => pageErrors.push(String(e)));
      try {
        await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
        const result = await page.evaluate(async () => {
          const wait = async <T>(fn: () => T | null | undefined | false) => {
            for (let i = 0; i < 200; i++) {
              const v = fn();
              if (v) return v;
              await new Promise((r) => setTimeout(r, 20));
            }
            return null;
          };
          const $ = (id: string) =>
            document.querySelector(`[data-prueba="${id}"]`) as HTMLElement | null;
          if (!(await wait(() => $("boton")))) return { error: "not mounted" };
          $("abrir")!.click();
          const dialogText =
            (await wait(() => document.querySelector('[role="dialog"]')))?.textContent ?? null;
          $("cerrar")!.click();
          const closed = !!(await wait(() => !document.querySelector('[role="dialog"]')));
          $("enviar")!.click();
          const validationErr = (await wait(() => $("error")?.textContent)) ?? null;
          const setter = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          )!.set!;
          setter.call($("nombre"), "Ana");
          $("nombre")!.dispatchEvent(new Event("input", { bubbles: true }));
          $("enviar")!.click();
          const greeting = await wait(() => $("hola")?.textContent);
          return {
            dialogText,
            closed,
            validationErr,
            greeting,
            bars: document.querySelectorAll(".recharts-bar-rectangle").length,
            dateText: $("fecha")?.textContent ?? null,
          };
        });
        expect(pageErrors).toEqual([]);
        return { result, gzipBytes: b.gzipBytes, ms: b.ms };
      } finally {
        await page.close();
      }
    };

    const wasmOut = await runInChromium("wasm");
    const rustOut = await runInChromium("rust");

    expect(rustOut.result).toEqual(wasmOut.result);
    expect(rustOut.gzipBytes).toBeLessThan(300_000);
  }, 120_000);

  it("maps runtime stack traces in Chromium back to exact project file & line via Rust sourcemaps", async () => {
    process.env.OPENLEN_BUNDLER_ENGINE = "rust";
    const files = {
      "/src/bomba.ts": "const x = 1;\nexport function explotar(): string {\n  throw new Error('fallo-controlado');\n}\n",
      "/src/App.tsx": "import { explotar } from './bomba';\nexport default function App() {\n  return <div>{explotar()}</div>;\n}\n",
      "/src/main.jsx": "import { createRoot } from 'react-dom/client';\nimport App from './App';\ncreateRoot(document.getElementById('root')).render(<App />);\n",
    };
    const b = await bundleApp({ carpeta: files, app: APP, modo: "desarrollo" });
    expect(b?.ok && b.map).toBeTruthy();
    if (!b?.ok || !b.map) return;

    currentJs = b.js;
    const page = await browser!.newPage();
    const caught: Error[] = [];
    page.on("pageerror", (err) => caught.push(err instanceof Error ? err : new Error(String(err))));
    try {
      await page.goto(`${baseUrl}/src/main.jsx`, { waitUntil: "networkidle0" });
    } finally {
      await page.close();
    }

    // Rewrite stack URL to `/src/main.jsx` as served in the canvas/eyes.
    const rawErr = caught[0];
    expect(rawErr).toBeDefined();
    const stackWithAppRoute = (rawErr!.stack ?? "").replaceAll("/bundle.js", "/src/main.jsx");
    const fakeErr = new Error(rawErr!.message);
    fakeErr.stack = stackWithAppRoute;

    const traducir = traductorDeMapas({ "/src/main.jsx": b.map });
    const formatted = textoDelError(fakeErr, 300, traducir);
    expect(formatted).toContain("fallo-controlado");
    expect(formatted).toContain("(at /src/bomba.ts:3:");
  }, 60_000);

  it("produces zero shadow divergences across App, Functions, and Dashboard deliverables", async () => {
    const divergences: BundlerShadowDivergence[] = [];
    setBundlerShadowLogger((d) => divergences.push(d));
    process.env.OPENLEN_BUNDLER_ENGINE = "shadow-prefer-rust";

    const appBundle = await bundleApp({
      carpeta: { ...FICHEROS, "/src/shadow.ts": "export const s = 1;\n" },
      app: APP,
      modo: "desarrollo",
    });
    expect(appBundle?.ok).toBe(true);

    const fnBundle = await bundleFunctions({
      catalog: "2026-11",
      mode: "production",
      files: {
        "/supabase/functions/ping/index.ts":
          'import { z } from "npm:zod";\nDeno.serve(async () => Response.json({ ok: z.boolean().parse(true) }));\n',
      },
    });
    expect(fnBundle?.ok).toBe(true);

    const dash = await buildDashboard({
      kind: "dashboard",
      artifactId: "a1",
      revision: {
        number: 1,
        files: {
          "dashboard.json": JSON.stringify({
            entry: "index.html",
            datasetIds: ["ventas.csv"],
            width: 1280,
            height: 800,
            probes: [],
            catalogo: "2026-11",
            datasets: { "ventas.csv": { title: "Ventas", description: "Escenario" } },
          }),
          "ventas.csv": "mes,total\nEne,120\n",
          "index.html":
            '<!doctype html><html><head><title>Ventas</title></head><body><div id="app"></div><script type="module" src="./app.tsx"></script></body></html>',
          "app.tsx":
            'import { createRoot } from "react-dom/client";\ncreateRoot(document.getElementById("app")!).render(<h1>Tablero</h1>);\n',
        },
      },
      datasets: [],
      assets: [],
    } as never);
    expect(dash.html).toContain("Tablero");

    expect(divergences).toEqual([]);
  }, 120_000);

  it("benchmarks 4 concurrent uncached shadcn builds: @openlen/bundler vs esbuild-wasm", async () => {
    const makeVariant = (tag: string) => ({
      ...FICHEROS,
      "/src/App.tsx": FICHEROS["/src/App.tsx"]!.replace("Guardar", tag),
    });

    // Warm up vendor cache once per engine.
    process.env.OPENLEN_BUNDLER_ENGINE = "wasm";
    await bundleApp({ carpeta: makeVariant("WarmWasm"), app: APP, modo: "produccion" });
    process.env.OPENLEN_BUNDLER_ENGINE = "rust";
    await bundleApp({ carpeta: makeVariant("WarmRust"), app: APP, modo: "produccion" });

    process.env.OPENLEN_BUNDLER_ENGINE = "wasm";
    const tWasm0 = performance.now();
    const wasmBatch = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        bundleApp({ carpeta: makeVariant(`WasmBatch${i}`), app: APP, modo: "produccion" }),
      ),
    );
    const wasmWallMs = Math.round(performance.now() - tWasm0);
    expect(wasmBatch.every((b) => b?.ok)).toBe(true);

    process.env.OPENLEN_BUNDLER_ENGINE = "rust";
    const tRust0 = performance.now();
    const rustBatch = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        bundleApp({ carpeta: makeVariant(`RustBatch${i}`), app: APP, modo: "produccion" }),
      ),
    );
    const rustWallMs = Math.round(performance.now() - tRust0);
    expect(rustBatch.every((b) => b?.ok)).toBe(true);

    // eslint-disable-next-line no-console
    console.info(
      `[benchmark] 4 concurrent shadcn prod bundles: esbuild-wasm=${wasmWallMs}ms vs @openlen/bundler=${rustWallMs}ms (${(wasmWallMs / Math.max(1, rustWallMs)).toFixed(1)}x faster)`,
    );
    expect(rustWallMs).toBeLessThan(wasmWallMs);
  }, 180_000);
});
