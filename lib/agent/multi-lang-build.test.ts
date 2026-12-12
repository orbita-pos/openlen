// Bloque 2 — Multi-language & E2B build lane (`data.build`, `OPENLEN_MULTI_LANG=1`)
// Tests all 8 verification areas from spec 2026-12-11-multilenguaje-y-build-e2b-design.md (§6).
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildOutputFiles, resolveBuildOutputPath, validateOutDir } from "@/lib/projects/build-output";
import { computeBuildFreshness, isBuildSourcePath } from "@/lib/projects/build-freshness";
import { multiLangEnabled } from "@/lib/projects/multi-lang-enabled";
import { classifyFolderPath, isFolderPath } from "@/lib/agent/ficheros/folder";
import { paginaDeRuta } from "@/lib/agent/ficheros/sitio";
import { decideAppShapeTransition, decideBuildShapeTransition, detectCustomBuild } from "@/lib/agent/sync-app-shape";
import { answerBridgeRequest, routeBoxCommand } from "@/lib/agent/sandbox/bridge";
import { appToolsFor } from "@/lib/agent/terminal/herramientas-de-app";
import { BUILD_CACHE_DIRS, isSyncedPath } from "@/lib/agent/sandbox/paths";
import { BOX_ALLOW_OUT } from "@/lib/agent/sandbox/e2b-driver";
import { SANDBOX_TEMPLATE, sandboxConfig } from "@/lib/agent/sandbox/config";
import { cambiosDelTurnoParaDeshacer, conForma, formaDelProyecto, planearDeshacer } from "@/lib/projects/deshacer-turno-plan";
import { buildAgentSystemPrompt, buildFunctionDeclarations } from "@/lib/agent/catalog";
import { buildManualDeLaPlataforma } from "@/lib/agent/manual-de-la-plataforma";
import { bundledSkills } from "@/lib/agent/skills/bundled";
import { pythonDevSkillFiles } from "@/lib/agent/unified-project";
import { collectPathRules } from "@/lib/agent/ficheros/path-rules";
import { summarizeProjectState } from "@/lib/agent/tools";
import { carpetaServida } from "@/lib/lienzo/documento";
import { injectLienzoAlive } from "@/lib/lienzo/open-document";
import { publishToDir } from "@/lib/publish/filesystem";
import { makePointer } from "@/lib/files/blob-pointer";
import type { ProjectData } from "@/lib/projects/types";

const ENV_MULTI = {
  OPENLEN_UNIFIED_PROJECT: "1",
  OPENLEN_MULTI_LANG: "1",
  OPENLEN_SKILLS: "1",
} as const;

const ENV_UNIFIED_ONLY = {
  OPENLEN_UNIFIED_PROJECT: "1",
  OPENLEN_MULTI_LANG: "0",
  OPENLEN_SKILLS: "1",
} as const;

const ENV_OFF = {
  OPENLEN_UNIFIED_PROJECT: "0",
  OPENLEN_MULTI_LANG: "0",
} as const;

describe("1. feature gate & buildOutputFiles (re-rooting, binaries, reserved roots)", () => {
  it("multiLangEnabled is on by default and respects OPENLEN_UNIFIED_PROJECT=0 / OPENLEN_MULTI_LANG=0 kill switches", () => {
    expect(multiLangEnabled({})).toBe(true);
    expect(multiLangEnabled(ENV_MULTI)).toBe(true);
    expect(multiLangEnabled(ENV_OFF)).toBe(false);
    expect(multiLangEnabled(ENV_UNIFIED_ONLY)).toBe(false);
    expect(multiLangEnabled({ OPENLEN_UNIFIED_PROJECT: "0", OPENLEN_MULTI_LANG: "1" })).toBe(false);
  });

  it("validateOutDir normalizes valid paths, allows empty string for code-only, and rejects traversal/reserved", () => {
    expect(validateOutDir("")).toEqual({ ok: true, outDir: "" });
    expect(validateOutDir("dist")).toEqual({ ok: true, outDir: "/dist" });
    expect(validateOutDir("/dist/")).toEqual({ ok: true, outDir: "/dist" });
    expect(validateOutDir("apps/web/dist")).toEqual({ ok: true, outDir: "/apps/web/dist" });
    expect(validateOutDir("/").ok).toBe(false);
    expect(validateOutDir("../dist").ok).toBe(false);
    expect(validateOutDir("/api").ok).toBe(false);
    expect(validateOutDir("/openlen").ok).toBe(false);
  });

  it("re-roots /dist/** to /, preserves binary .wasm pointers and /assets/*, excludes raw sources, and catches reserved collisions", () => {
    const wasmPtr = makePointer({ sha256: "a".repeat(64), gitOid: "b".repeat(40), size: 1024 });
    const files: Record<string, string> = {
      "/src/App.svelte": "<script>let n = 0;</script>",
      "/rust/src/lib.rs": "pub fn add(a: i32, b: i32) -> i32 { a + b }",
      "/Cargo.toml": "[package]\nname = \"sim\"",
      "/vite.config.ts": "export default {}",
      "/package.json": "{\"name\":\"demo\"}",
      "/.env": "VITE_FOO=bar",
      "/dist/index.html": "<!doctype html><html><body><div id=\"app\"></div><script type=\"module\" src=\"/assets/main.js\"></script></body></html>",
      "/dist/assets/main.js": "console.log('svelte ok');",
      "/dist/assets/style.css": "body{margin:0}",
      "/dist/pkg/sim_bg.wasm": wasmPtr,
      "/dist/about/index.html": "<!doctype html><html><body><h1>About</h1></body></html>",
      "/dist/api/leak.json": "{\"bad\":true}",
      "/dist/rest/v1.json": "{\"bad\":true}",
    };

    const out = buildOutputFiles(files, "/dist");
    expect(out.html).toContain("main.js");
    expect(Object.keys(out.files).sort()).toEqual([
      "/about/index.html",
      "/assets/main.js",
      "/assets/style.css",
      "/pkg/sim_bg.wasm",
    ]);
    expect(out.files["/pkg/sim_bg.wasm"]).toBe(wasmPtr);
    expect(out.files["/src/App.svelte"]).toBeUndefined();
    expect(out.files["/Cargo.toml"]).toBeUndefined();
    expect(out.files["/.env"]).toBeUndefined();
    expect(out.reservedCollisions).toEqual(["/api/leak.json", "/rest/v1.json"]);

    expect(resolveBuildOutputPath(out, "/")).toMatchObject({ kind: "html", path: "/index.html" });
    expect(resolveBuildOutputPath(out, "/assets/main.js")).toMatchObject({ kind: "file", path: "/assets/main.js" });
    expect(resolveBuildOutputPath(out, "/pkg/sim_bg.wasm")).toMatchObject({ kind: "file", content: wasmPtr });
    expect(resolveBuildOutputPath(out, "/about")).toMatchObject({ kind: "html", path: "/about/index.html" });
    expect(resolveBuildOutputPath(out, "/src/App.svelte")).toBeNull();
  });

  it("classifies /dist/index.html as a folder file, never as a site page slug 'dist'", () => {
    expect(paginaDeRuta("/dist/index.html")).toBeNull();
    expect(isFolderPath("/dist/index.html")).toBe(true);
    expect(classifyFolderPath("/dist/index.html")).toEqual({ ok: true, kind: "file" });
    // Regular site pages stay untouched.
    expect(paginaDeRuta("/menu/index.html")).toEqual({ page: "menu" });
    expect(isFolderPath("/menu/index.html")).toBe(false);
  });
});

describe("2. detectCustomBuild & coexistence with Carril 2 (crates/bundler)", () => {
  const VITE_SHELL = `<!doctype html><html><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>`;

  it("Svelte / Vue / Astro / Solid / custom Vite NEVER activate data.app in multi-lang mode", () => {
    const svelteFolder = {
      "/package.json": JSON.stringify({ dependencies: { svelte: "^5.0.0" }, devDependencies: { vite: "^6.0.0" }, scripts: { build: "vite build" } }),
      "/vite.config.ts": "import { svelte } from '@sveltejs/vite-plugin-svelte'; export default { plugins: [svelte()] };",
      "/src/main.ts": "import App from './App.svelte';",
    };
    const detected = detectCustomBuild(svelteFolder, VITE_SHELL);
    expect(detected?.build).toEqual({ outDir: "/dist", command: "npm run build", stack: "svelte" });
    expect(detected?.explicitExternalWeb).toBe(true);

    const appTransition = decideAppShapeTransition({
      data: { html: "" },
      newHtml: VITE_SHELL,
      folder: svelteFolder,
      multiLang: true,
    });
    expect(appTransition).toEqual({ kind: "keep" });

    const buildTransition = decideBuildShapeTransition({
      data: { html: "" },
      folder: svelteFolder,
    });
    expect(buildTransition).toEqual({
      kind: "activate-build",
      nextBuild: { outDir: "/dist", command: "npm run build", stack: "svelte" },
      clearApp: false,
    });
  });

  it("plain React + TS app (no vite.config) stays in Carril 2 (crates/bundler)", () => {
    const reactFolder = {
      "/package.json": JSON.stringify({ dependencies: { react: "^19.0.0", "lucide-react": "^0.460.0" } }),
      "/src/main.tsx": "import { createRoot } from 'react-dom/client';",
      "/src/App.tsx": "export default function App() { return <h1>Hi</h1>; }",
    };
    expect(detectCustomBuild(reactFolder, VITE_SHELL)).toBeNull();
    const appTransition = decideAppShapeTransition({
      data: { html: "" },
      newHtml: `<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`,
      folder: reactFolder,
      multiLang: true,
    });
    expect(appTransition.kind).toBe("activate-blank");
  });

  it("hybrid Rust crate under /rust/Cargo.toml inside an existing React app preserves Carril 2", () => {
    const hybridFolder = {
      "/src/main.tsx": "import init from '/wasm/sim.js';",
      "/rust/Cargo.toml": "[package]\nname = \"sim\"",
      "/rust/src/lib.rs": "pub fn f() {}",
    };
    const data: ProjectData = {
      html: `<div id="root"></div><script type="module" src="/src/main.tsx"></script>`,
      app: { catalogo: "2026-11", entrada: "/src/main.tsx" },
    };
    expect(detectCustomBuild(hybridFolder, data.html)).toBeNull();
    expect(decideBuildShapeTransition({ data, folder: hybridFolder })).toEqual({ kind: "keep" });
  });

  it("standalone Rust / Go / Python projects without HTML activate code-only Carril 3 (outDir: '')", () => {
    expect(detectCustomBuild({ "/Cargo.toml": "[package]\nname='cli'", "/src/main.rs": "fn main() {}" }, "")?.build).toEqual({
      outDir: "",
      command: "cargo test",
      stack: "rust",
    });
    expect(detectCustomBuild({ "/go.mod": "module demo", "/main.go": "package main" }, "")?.build).toEqual({
      outDir: "",
      command: "go test ./...",
      stack: "go",
    });
    expect(detectCustomBuild({ "/pyproject.toml": "[project]\nname='demo'", "/app.py": "print(1)" }, "")?.build).toEqual({
      outDir: "",
      command: "pytest",
      stack: "python",
    });
  });

  it("supersedes accidentally auto-activated data.app if vite.config.ts is written afterwards", () => {
    const data: ProjectData = {
      html: VITE_SHELL,
      app: { catalogo: "2026-11", entrada: "/src/main.ts" },
    };
    const folder = {
      "/vite.config.ts": "export default {}",
      "/package.json": JSON.stringify({ dependencies: { vue: "^3.5.0" }, scripts: { build: "vite build" } }),
    };
    expect(decideBuildShapeTransition({ data, folder })).toEqual({
      kind: "activate-build",
      nextBuild: { outDir: "/dist", command: "npm run build", stack: "vue" },
      clearApp: true,
    });
  });
});

describe("3. E2B bridge & appToolsFor passthrough in Carril 3", () => {
  it("appToolsFor returns undefined when session.build is set, even with OPENLEN_UNIFIED_PROJECT=1", () => {
    const prev = process.env.OPENLEN_UNIFIED_PROJECT;
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    try {
      const dummyDeps = { checkApp: async () => ({ typescript: [], eslint: [] }) };
      const buildTools = appToolsFor(
        { app: null, build: { outDir: "/dist", stack: "svelte" }, projectId: "p1" },
        dummyDeps,
      );
      expect(buildTools).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.OPENLEN_UNIFIED_PROJECT;
      else process.env.OPENLEN_UNIFIED_PROJECT = prev;
    }
  });

  it("routes npm/npx/tsc/vitest to PASSTHROUGH in Carril 3 while keeping git/gh/supabase/stripe on the server bridge", async () => {
    const called: string[] = [];
    const handlers = {
      git: async () => (called.push("git"), { stdout: "git ok\n", stderr: "", exitCode: 0 }),
      gh: async () => (called.push("gh"), { stdout: "gh ok\n", stderr: "", exitCode: 0 }),
      supabase: async () => (called.push("supabase"), { stdout: "sb ok\n", stderr: "", exitCode: 0 }),
      stripe: async () => (called.push("stripe"), { stdout: "stripe ok\n", stderr: "", exitCode: 0 }),
      appTools: {
        run: async () => (called.push("appTools"), { stdout: "react bundler\n", stderr: "", exitCode: 0 }),
      },
      isCustomBuild: (files: Readonly<Record<string, string>>) => "/vite.config.ts" in files,
    };
    const svelteFiles = { "/vite.config.ts": "export default {}" };

    // npm, npx, tsc, vitest MUST passthrough to real E2B binaries
    for (const [program, args] of [
      ["npm", ["install"]],
      ["npm", ["run", "build"]],
      ["npx", ["tsc", "--noEmit"]],
      ["vitest", ["run"]],
    ] as const) {
      const ans = await answerBridgeRequest({ id: "1", program, args: [...args], cwd: "/" }, handlers, svelteFiles);
      expect(ans, `${program} ${args.join(" ")}`).toEqual({ passthrough: true });
    }
    expect(called).toEqual([]);

    // git, gh, supabase, stripe MUST stay on OpenLen's secure bridge
    for (const program of ["git", "gh", "supabase", "stripe"] as const) {
      const ans = await answerBridgeRequest({ id: "2", program, args: ["status"], cwd: "/" }, handlers, svelteFiles);
      expect("passthrough" in ans, program).toBe(false);
    }
    expect(called).toEqual(["git", "gh", "supabase", "stripe"]);

    // Verify routeBoxCommand directly when isApp=false
    expect(routeBoxCommand("npm", ["run", "build"], { isApp: false, functionsUrls: [] })).toEqual({ kind: "passthrough" });
  });
});

describe("4. E2B sync paths, registries & template override", () => {
  it("excludes heavy compiler/framework caches from sync while allowing /dist/** to sync", () => {
    for (const dir of BUILD_CACHE_DIRS) {
      expect(isSyncedPath(`/${dir}/artifact.o`), dir).toBe(false);
      expect(isSyncedPath(`/rust/${dir}/release/app.wasm`), `nested ${dir}`).toBe(false);
    }
    expect(isSyncedPath("/dist/index.html")).toBe(true);
    expect(isSyncedPath("/dist/assets/index-abc.js")).toBe(true);
    expect(isSyncedPath("/dist/pkg/sim_bg.wasm")).toBe(true);
  });

  it("BOX_ALLOW_OUT includes Rust and Go official registries", () => {
    for (const host of ["crates.io", "index.crates.io", "static.crates.io", "proxy.golang.org", "sum.golang.org"]) {
      expect(BOX_ALLOW_OUT).toContain(host);
    }
  });

  it("sandboxConfig allows OPENLEN_SANDBOX_TEMPLATE override while preserving default", () => {
    const base = { E2B_API_KEY: "test-key" };
    expect(sandboxConfig(base)?.template).toBe(SANDBOX_TEMPLATE);
    expect(sandboxConfig({ ...base, OPENLEN_SANDBOX_TEMPLATE: "openlen-terminal-v6" })?.template).toBe("openlen-terminal-v6");
  });
});

describe("5. real publishToDir & carpetaServida for Carril 3", () => {
  it("publishes /dist/** cleanly to disk without leaking raw source files, and rejects missing /dist/index.html", async () => {
    const root = await mkdtemp(join(tmpdir(), "openlen-carril3-pub-"));
    const prevRoot = process.env.PUBLISH_ROOT;
    process.env.PUBLISH_ROOT = root;
    try {
      const files = [
        { path: "/src/App.svelte", content: "<script>export let name = 'world';</script><h1>{name}</h1>" },
        { path: "/Cargo.toml", content: "[package]\nname = \"sim\"" },
        { path: "/vite.config.ts", content: "export default {}" },
        { path: "/dist/index.html", content: "<!doctype html><html lang=\"en\"><head><title>Svelte App</title></head><body><div id=\"app\"></div><script type=\"module\" src=\"/assets/index.js\"></script></body></html>" },
        { path: "/dist/assets/index.js", content: "console.log('built svelte bundle');" },
        { path: "/dist/about/index.html", content: "<!doctype html><html><body><h1>About</h1></body></html>" },
      ];

      const res = await publishToDir({
        subdomain: "svelte-demo",
        html: "",
        files,
        build: { outDir: "/dist", command: "npm run build", stack: "svelte" },
        analyticsEnabled: false,
      });

      expect(res.written).toBe(true);
      const releaseDir = join(root, "svelte-demo", "releases", res.sha);
      const topEntries = (await readdir(releaseDir)).sort();
      expect(topEntries).toContain("index.html");
      expect(topEntries).toContain("assets");
      expect(topEntries).toContain("about");
      // Raw sources and raw /dist folder must NEVER be written to the published release
      expect(topEntries).not.toContain("src");
      expect(topEntries).not.toContain("dist");
      expect(topEntries).not.toContain("Cargo.toml");
      expect(topEntries).not.toContain("vite.config.ts");

      const publishedIndex = await readFile(join(releaseDir, "index.html"), "utf8");
      expect(publishedIndex).toContain("/assets/index.js");
      const publishedJs = await readFile(join(releaseDir, "assets", "index.js"), "utf8");
      expect(publishedJs).toBe("console.log('built svelte bundle');");
      // Caddy serves `handle /assets/*` from `<subDir>/assets/` (sibling of `current/`), so Vite default assets must also be mirrored there.
      const mirroredAssetJs = await readFile(join(root, "svelte-demo", "assets", "index.js"), "utf8");
      expect(mirroredAssetJs).toBe("console.log('built svelte bundle');");

      // Missing /dist/index.html must reject cleanly
      await expect(
        publishToDir({
          subdomain: "svelte-missing",
          html: "",
          files: [{ path: "/src/App.svelte", content: "<h1/>" }],
          build: { outDir: "/dist", command: "npm run build", stack: "svelte" },
          analyticsEnabled: false,
        }),
      ).rejects.toThrow(/no built static web output/i);

      // Empty outDir (code-only CLI/server) must reject cleanly
      await expect(
        publishToDir({
          subdomain: "cli-only",
          html: "",
          files: [{ path: "/Cargo.toml", content: "[package]" }],
          build: { outDir: "", command: "cargo test", stack: "rust" },
          analyticsEnabled: false,
        }),
      ).rejects.toThrow(/no static web output/i);

      // Reserved root collision must reject cleanly
      await expect(
        publishToDir({
          subdomain: "bad-collision",
          html: "",
          files: [
            { path: "/dist/index.html", content: "<!doctype html><html><body>hi</body></html>" },
            { path: "/dist/api/data.json", content: "{}" },
          ],
          build: { outDir: "/dist", command: "npm run build", stack: "custom" },
          analyticsEnabled: false,
        }),
      ).rejects.toThrow(/reserved OpenLen route/i);
    } finally {
      if (prevRoot === undefined) delete process.env.PUBLISH_ROOT;
      else process.env.PUBLISH_ROOT = prevRoot;
      await rm(root, { recursive: true, force: true });
    }
  });

  it("carpetaServida re-roots build.outDir for Len's eyes without invoking crates/bundler", async () => {
    const served = await carpetaServida(
      {
        "/src/App.vue": "<template><h1>Hi</h1></template>",
        "/dist/index.html": "<!doctype html><html><body></body></html>",
        "/dist/assets/app.js": "console.log('vue');",
      },
      null,
      undefined,
      { outDir: "/dist", stack: "vue" },
    );
    expect(served.files).toEqual({ "/assets/app.js": "console.log('vue');" });
    expect(served.sourceMaps).toEqual({});
  });

  it("injectLienzoAlive stamps the iframe handshake script into compiled Carril 3 HTML once", () => {
    const raw = '<!doctype html><html lang="es"><head><meta charset="utf-8"></head><body><div id="app"></div></body></html>';
    const once = injectLienzoAlive(raw);
    expect(once).toContain("openlen:lienzo-vivo");
    expect(once.indexOf("openlen:lienzo-vivo")).toBeGreaterThan(once.indexOf("<head>"));
    expect(once.indexOf("openlen:lienzo-vivo")).toBeLessThan(once.indexOf('<meta charset="utf-8">'));
    // Idempotent if already present
    expect(injectLienzoAlive(once)).toBe(once);
    // Fallback when HTML has no <head>
    expect(injectLienzoAlive("<div>hi</div>")).toContain("openlen:lienzo-vivo");
  });
});

describe("6. atomic undo (deshacer-turno-plan.ts) preserves & restores data.build", () => {
  it("restores prior shape when undoing a transition into Carril 3, and leaves non-build forma byte-identical", () => {
    // Existing HTML project shape must remain byte-identical (no `build` key)
    expect(formaDelProyecto({ app: undefined, pages: undefined })).toBe('{"app":null,"paginas":{}}');

    const beforeData: ProjectData = { html: "<!doctype html><html><body>Old</body></html>" };
    const afterData: ProjectData = {
      html: "<!doctype html><html><body>Old</body></html>",
      build: { outDir: "/dist", command: "npm run build", stack: "svelte" },
    };

    const fotoAntes = conForma({ "/index.html": beforeData.html }, beforeData);
    const fotoDespues = conForma(
      {
        "/index.html": afterData.html,
        "/vite.config.ts": "export default {}",
      },
      afterData,
    );

    const cambios = cambiosDelTurnoParaDeshacer(fotoAntes, fotoDespues);
    const plan = planearDeshacer(cambios, {
      data: afterData,
      ficheros: { "/vite.config.ts": "export default {}" },
    });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.data.build).toBeUndefined();
      expect(plan.borrar).toContain("/vite.config.ts");
    }
  });
});

describe("7. KV cache stability, on-demand skills, path-rules & PROJECT STATE", () => {
  it("prompt, /AGENTS.md, and tool declarations stay 100% identical across blank, HTML, React, and Build", () => {
    const promptBlank = buildAgentSystemPrompt(ENV_MULTI, "len", null);
    const promptReact = buildAgentSystemPrompt(ENV_MULTI, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" });
    expect(promptBlank).toBe(promptReact);
    expect(promptBlank).toContain("Other languages and frameworks");

    const manualBlank = buildManualDeLaPlataforma(ENV_MULTI, "len", null, true);
    const manualReact = buildManualDeLaPlataforma(ENV_MULTI, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" }, true);
    expect(manualBlank).toBe(manualReact);
    expect(manualBlank).toContain("Custom web build / multi-language");

    const toolsBlank = buildFunctionDeclarations(ENV_MULTI, { realTerminal: true }, "len", null);
    const toolsReact = buildFunctionDeclarations(ENV_MULTI, { realTerminal: true }, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" });
    expect(JSON.stringify(toolsBlank)).toBe(JSON.stringify(toolsReact));
  });

  it("offers custom-web-build, rust-wasm, python-dev only when OPENLEN_MULTI_LANG=1 (and not on games/tools/themes)", () => {
    const names = (env: Record<string, string | undefined>, extra?: { game?: boolean; tool?: boolean; theme?: boolean }) =>
      bundledSkills({ app: null, env, ...extra }).map((s) => s.skill.name);

    expect(names(ENV_MULTI)).toEqual(expect.arrayContaining(["react-app", "custom-web-build", "rust-wasm", "python-dev"]));
    expect(names(ENV_UNIFIED_ONLY)).not.toContain("custom-web-build");
    expect(names(ENV_UNIFIED_ONLY)).not.toContain("rust-wasm");
    expect(names(ENV_UNIFIED_ONLY)).not.toContain("python-dev");
    expect(names(ENV_MULTI, { game: true })).not.toContain("custom-web-build");
    expect(names(ENV_MULTI, { tool: true })).not.toContain("rust-wasm");
    expect(names(ENV_MULTI, { theme: true })).not.toContain("python-dev");
  });

  it("collectPathRules injects custom-web, rust, and python rules once per turn only when OPENLEN_MULTI_LANG=1", () => {
    expect(collectPathRules("/vite.config.ts", new Set(), ENV_UNIFIED_ONLY)).toBeNull();
    expect(collectPathRules("/Cargo.toml", new Set(), ENV_UNIFIED_ONLY)).toBeNull();
    expect(collectPathRules("/main.py", new Set(), ENV_UNIFIED_ONLY)).toBeNull();

    const seen = new Set<string>();
    const viteRule = collectPathRules("/vite.config.ts", seen, ENV_MULTI);
    expect(viteRule).toContain('outDir: "dist"');
    expect(collectPathRules("/svelte.config.js", seen, ENV_MULTI)).toBeNull(); // fired once

    const rustRule = collectPathRules("/rust/src/lib.rs", seen, ENV_MULTI);
    expect(rustRule).toContain("wasm-pack build --target web");

    const pyRule = collectPathRules("/scripts/analyze.py", seen, ENV_MULTI);
    expect(pyRule).toContain("Pyodide");
  });

  it("summarizeProjectState reports project_mode build/code, has_dist_index, and real_terminal", () => {
    const prevU = process.env.OPENLEN_UNIFIED_PROJECT;
    const prevM = process.env.OPENLEN_MULTI_LANG;
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    process.env.OPENLEN_MULTI_LANG = "1";
    try {
      const buildState = summarizeProjectState({
        data: { html: "", build: { outDir: "/dist", command: "npm run build", stack: "svelte" } },
        title: "Svelte Counter",
        subdomain: null,
        publishedAt: null,
        ficherosDeLaCarpeta: ["/package.json", "/vite.config.ts", "/dist/index.html", "/dist/assets/index.js"],
        realTerminal: true,
      });
      expect(buildState.project_mode).toBe("build");
      expect(buildState.real_terminal).toBe(true);
      expect(buildState.build).toEqual({
        outDir: "/dist",
        command: "npm run build",
        stack: "svelte",
        has_dist_index: true,
      });

      const codeState = summarizeProjectState({
        data: { html: "", build: { outDir: "", command: "pytest", stack: "python" } },
        title: "CSV Tool",
        subdomain: null,
        publishedAt: null,
        ficherosDeLaCarpeta: ["/pyproject.toml", "/main.py"],
        realTerminal: false,
      });
      expect(codeState.project_mode).toBe("code");
      expect(codeState.real_terminal).toBe(false);
      expect(codeState.build).toEqual({
        outDir: "",
        command: "pytest",
        stack: "python",
        has_dist_index: false,
      });
    } finally {
      if (prevU === undefined) delete process.env.OPENLEN_UNIFIED_PROJECT;
      else process.env.OPENLEN_UNIFIED_PROJECT = prevU;
      if (prevM === undefined) delete process.env.OPENLEN_MULTI_LANG;
      else process.env.OPENLEN_MULTI_LANG = prevM;
    }
  });
});

describe("8. build freshness detection (stale/missing/fresh for Code lens banner)", () => {
  it("reports missing when outDir/index.html does not exist yet", () => {
    expect(
      computeBuildFreshness("/dist", {
        "/src/App.svelte": 10_000,
        "/vite.config.ts": 10_000,
      }),
    ).toEqual({ state: "missing" });
  });

  it("reports fresh for code-only projects (outDir '') and when dist is newer than sources (with tolerance)", () => {
    expect(computeBuildFreshness("", { "/Cargo.toml": 50_000 })).toEqual({ state: "fresh" });
    expect(
      computeBuildFreshness("/dist", {
        "/src/App.svelte": 10_000,
        "/dist/index.html": 11_000,
        "/dist/assets/index.js": 11_500,
      }),
    ).toEqual({ state: "fresh" });
    // Within 1500ms tolerance (same turn save) stays fresh
    expect(
      computeBuildFreshness("/dist", {
        "/src/App.svelte": 11_000,
        "/dist/index.html": 10_000,
      }),
    ).toEqual({ state: "fresh" });
  });

  it("reports stale when a source file is edited after the last build, while ignoring non-build files", () => {
    expect(
      computeBuildFreshness("/dist", {
        "/src/App.svelte": 20_000,
        "/vite.config.ts": 10_000,
        "/dist/index.html": 15_000,
        "/dist/assets/index.js": 15_100,
      }),
    ).toEqual({ state: "stale", newerFiles: ["/src/App.svelte"] });

    // Editing README.md, tests, or supabase migrations does NOT mark the frontend build stale
    expect(
      computeBuildFreshness("/dist", {
        "/README.md": 30_000,
        "/tests/app.spec.ts": 30_000,
        "/supabase/migrations/001.sql": 30_000,
        "/src/App.svelte": 10_000,
        "/dist/index.html": 15_000,
      }),
    ).toEqual({ state: "fresh" });

    expect(isBuildSourcePath("/src/App.svelte", "/dist")).toBe(true);
    expect(isBuildSourcePath("/dist/assets/app.js", "/dist")).toBe(false);
    expect(isBuildSourcePath("/README.md", "/dist")).toBe(false);
    expect(isBuildSourcePath("/tests/e2e.spec.ts", "/dist")).toBe(false);
  });
});

describe("9. multi-language test files, pure Python scripts & tool caches", () => {
  it("allows Python, Rust, Go and fixture test files under /tests/ without publishing them", () => {
    for (const p of [
      "/tests/conftest.py",
      "/tests/test_ventas.py",
      "/tests/fixtures/ventas.csv",
      "/tests/integration.rs",
      "/tests/main_test.go",
    ]) {
      expect(classifyFolderPath(p), p).toEqual({ ok: true, kind: "tests" });
    }
  });

  it("detects standalone root Python scripts (even without pyproject.toml) as code-only Python build", () => {
    const detected = detectCustomBuild(
      {
        "/ventas.py": "print('ok')",
        "/tests/test_ventas.py": "def test_ok(): assert True",
      },
      "",
    );
    expect(detected?.build).toEqual({ outDir: "", command: "pytest", stack: "python" });
    expect(detected?.explicitExternalWeb).toBe(false);

    // If a web HTML page exists (e.g. Pyodide HTML app), keep it as HTML, not code-only.
    expect(
      detectCustomBuild(
        { "/helper.py": "x = 1" },
        "<!doctype html><html><body><h1>Pyodide</h1></body></html>",
      ),
    ).toBeNull();
  });

  it("excludes pytest/mypy/ruff caches from E2B sync and documents scoped pytest in python-dev", () => {
    expect(isSyncedPath("/.pytest_cache/v/cache/nodeids")).toBe(false);
    expect(isSyncedPath("/.mypy_cache/3.12/app.meta.json")).toBe(false);
    expect(isSyncedPath("/.ruff_cache/CACHEDIR.TAG")).toBe(false);
    expect(isSyncedPath("/tests/test_ventas.py")).toBe(true);

    expect(pythonDevSkillFiles()["SKILL.md"]).toMatch(/norecursedirs/);
    const rule = collectPathRules("/ventas.py", new Set(), ENV_MULTI);
    expect(rule).toMatch(/pytest\.ini|testpaths|explicit test paths/i);
  });
});
