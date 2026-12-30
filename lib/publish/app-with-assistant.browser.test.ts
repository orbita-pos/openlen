// @vitest-environment node
//
// THE PERSON'S OWN ASSISTANT IN A PUBLISHED APP (29/12), whole: a real app published with her, opened in the eyes'
// Chromium. Her bubble is there and answers, and what she knows of the app is what its screens say. The model's answer is
// the only invented thing.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, it } from "vitest";

process.env.OPENLEN_IMAGE_BAKE = "0";
process.env.OPENLEN_FONT_BAKE = "0";
process.env.OPENLEN_LOCALIZE = "0";
const root = mkdtempSync(path.join(tmpdir(), "olappher-"));
process.env.PUBLISH_ROOT = root;

import { lanzarChromium } from "@/lib/ai/visual-quality-renderer";
import { stopBundlerWorker } from "@/lib/apps/bundler/bundle-app";
import { CATALOGO_ACTUAL } from "@/lib/apps/dependencias";
import { knowledgeOfScreens } from "@/lib/assistants/knowledge";
import { readAppScreens } from "@/lib/assistants/visitor/app-screens";
import { allowEgressOrigin } from "@/lib/security/egress-proxy";

import { publishToDir } from "./filesystem";
import { serveRelease } from "./serve-release";

afterAll(() => {
  stopBundlerWorker();
  rmSync(root, { recursive: true, force: true });
});

const SHELL =
  '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Barbería Lucas</title></head>' +
  '<body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>';
const FILES = [
  {
    path: "/src/main.jsx",
    content:
      'import { createRoot } from "react-dom/client";\nimport { HashRouter, Link, Route, Routes } from "react-router";\n' +
      "const Home = () => <main style={{ fontFamily: 'sans-serif', padding: 48 }}><h1>Barbería Lucas</h1><p>Cortes desde $120</p><Link to=\"/horarios\">Horarios</Link></main>;\n" +
      "const Hours = () => <main><p>Lunes cerrado</p><Link to=\"/\">Inicio</Link></main>;\n" +
      'createRoot(document.getElementById("root")).render(<HashRouter><Routes><Route path="/" element={<Home />} /><Route path="/horarios" element={<Hours />} /></Routes></HashRouter>);',
  },
];
const LOOK = { v: 1, shape: "heart", color: "#19c3b1", eyes: "round", eyewear: "none", accessory: "crown" } as const;

describe("her in a published app", () => {
  it("🔴 her bubble answers there, and she knows what its screens say", async () => {
    const asked: string[] = [];
    const api = createServer((req, res) => {
      res.setHeader("access-control-allow-origin", "*");
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("content-type", "application/json");
      if (req.method !== "POST") return void res.end(JSON.stringify({ asistente: true, chat: false, traspaso: false, figuras: false }));
      let body = "";
      req.on("data", (c) => (body += c)).on("end", () => {
        asked.push((JSON.parse(body) as { message: string }).message);
        res.end(JSON.stringify({ respuesta: "Los cortes empiezan en $120.", intent: "answer" }));
      });
    });
    await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
    const apiHost = `127.0.0.1:${(api.address() as AddressInfo).port}`;
    process.env.NEXT_PUBLIC_SITE_URL = `http://${apiHost}`;

    const { sha } = await publishToDir({
      subdomain: "barberia",
      html: SHELL,
      files: FILES,
      app: { catalogo: CATALOGO_ACTUAL, entrada: "/src/main.jsx" },
      assistant: { enabled: true, businessName: "Barbería Lucas", persona: { name: "Lucía", look: LOOK } },
    });
    assert.ok(!readFileSync(path.join(root, "barberia", "releases", sha, "index.html"), "utf8").includes("$120"), "the shell itself says nothing");
    const served = await serveRelease(path.join(root, "barberia"), sha);
    const releases = [allowEgressOrigin(served.origin), allowEgressOrigin(apiHost)];
    const browser = await lanzarChromium();
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 1000, height: 700 });
      await page.goto(served.url, { waitUntil: "networkidle0", timeout: 20_000 });
      const inBubble = (js: string) => `(function(){var root=document.querySelector("body > div[aria-live]").shadowRoot;${js}})()`;
      await page.evaluate(inBubble('root.querySelector(".btn").click();root.querySelector(".ip input").value="¿Cuánto cuesta un corte?";root.querySelector(".ip").requestSubmit();'));
      await page.waitForFunction(inBubble('return root.textContent.indexOf("Los cortes empiezan en $120.")>=0;'), { timeout: 10_000 });
      assert.deepEqual(asked, ["¿Cuánto cuesta un corte?"]);
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT as `${string}.png` });

      const screens = await readAppScreens(served.url, { allowOrigins: [served.origin, apiHost] });
      const knows = knowledgeOfScreens(screens, new Date("2026-12-29T00:00:00Z"));
      assert.deepEqual(screens.map((s) => s.path), ["/", "/#/horarios"]);
      assert.match(knows, /Cortes desde \$120/);
      assert.match(knows, /Lunes cerrado/);
    } finally {
      for (const release of releases) release();
      await browser.close();
      served.server.close();
      api.close();
    }
  }, 90_000);
});
