// Bloque 3 — Multi-language external deploy to Vercel & GitHub
// (spec local docs/superpowers/specs/2026-12-11-deploy-multilenguaje-vercel-github-design.md, §5).
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makePointer } from "@/lib/files/blob-pointer";
import {
  detectVercelSourceProject,
  isExcludedFromExternalDeploy,
  MAX_VERCEL_INLINE_BYTES,
  planExternalDeploy,
  type ExportFile,
} from "./deploy-plan";
import { deployToVercel } from "./vercel";
import { deployToGitHub } from "./github";

const identityHtml = async (raw: string) => raw;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("1. secret & cache exclusion rules", () => {
  it("excludes .env*, .artifacts, .git, .len, .openlen, AGENTS.md and build/tool caches at any depth", () => {
    for (const p of [
      "/.env",
      "/.env.local",
      "/.env.production",
      "/backend/.env",
      "/.artifacts/report/index.html",
      "/.git/HEAD",
      "/.len/memory/notes.md",
      "/.openlen/manual.md",
      "/AGENTS.md",
      "/LEN.md",
      "/node_modules/pkg/index.js",
      "/rust/target/release/app",
      "/.venv/bin/python",
      "/src/__pycache__/app.cpython-312.pyc",
      "/.pytest_cache/v/cache/nodeids",
      "/.mypy_cache/3.12/app.meta.json",
      "/.svelte-kit/output/index.js",
      "/.astro/types.d.ts",
      "/.next/cache/webpack/0.pack",
    ]) {
      expect(isExcludedFromExternalDeploy(p), p).toBe(true);
    }

    for (const p of [
      "/index.html",
      "/src/App.svelte",
      "/dist/assets/app.js",
      "/wasm/physics_bg.wasm",
      "/api/index.py",
      "/requirements.txt",
      "/vercel.json",
      "/tests/test_app.py",
      "/.gitignore",
    ]) {
      expect(isExcludedFromExternalDeploy(p), p).toBe(false);
    }
  });
});

describe("2. Carril 1 (HTML) — exact legacy SHA compatibility + folder assets & binaries", () => {
  it("preserves the exact legacy SHA when there are no folder files", async () => {
    const html = "<!doctype html><html><body><h1>Hola</h1></body></html>";
    const aboutHtml = "<!doctype html><html><body><h1>Acerca</h1></body></html>";
    const expectedSha = createHash("sha256")
      .update(html, "utf8")
      .update("\u0000about\u0000", "utf8")
      .update(aboutHtml, "utf8")
      .digest("hex")
      .slice(0, 12);

    const plan = await planExternalDeploy({
      provider: "vercel",
      title: "Mi Sitio",
      data: {
        html,
        pages: {
          about: { html: aboutHtml },
        },
      },
      folderFiles: {},
      optimizeHtml: identityHtml,
    });

    expect(plan.mode).toBe("static");
    expect(plan.stack).toBe("html");
    expect(plan.sha).toBe(expectedSha);
    expect(plan.files.map((f) => f.path)).toEqual(["about/index.html", "index.html"]);
  });

  it("includes publishable folder files (text + base64 binary .wasm) and excludes .env/tests/supabase", async () => {
    const wasmBytes = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const wasmPtr = makePointer({ sha256: "a".repeat(64), size: wasmBytes.byteLength, gitOid: "b".repeat(40) });

    const plan = await planExternalDeploy({
      provider: "vercel",
      title: "Hybrid WASM",
      data: { html: "<!doctype html><html><body><script type='module' src='/js/app.js'></script></body></html>" },
      folderFiles: {
        "/js/app.js": "console.log('hi');",
        "/wasm/calc_bg.wasm": wasmPtr,
        "/.env": "SECRET=123",
        "/tests/e2e.spec.ts": "test('x', () => {})",
        "/supabase/migrations/001.sql": "create table t(id int);",
        "/.artifacts/note.md": "internal",
      },
      optimizeHtml: identityHtml,
      resolveBlob: async () => wasmBytes,
    });

    expect(plan.mode).toBe("static");
    const paths = plan.files.map((f) => f.path);
    expect(paths).toContain("index.html");
    expect(paths).toContain("js/app.js");
    expect(paths).toContain("wasm/calc_bg.wasm");
    expect(paths).not.toContain(".env");
    expect(paths).not.toContain("tests/e2e.spec.ts");
    expect(paths).not.toContain("supabase/migrations/001.sql");
    expect(paths).not.toContain(".artifacts/note.md");

    const wasmFile = plan.files.find((f) => f.path === "wasm/calc_bg.wasm")!;
    expect(wasmFile.encoding).toBe("base64");
    expect(wasmFile.data).toBe(wasmBytes.toString("base64"));

    // Summary mode (includeBlobs: false) produces the exact same SHA without calling resolveBlob
    const resolveSpy = vi.fn(async () => wasmBytes);
    const summary = await planExternalDeploy({
      provider: "vercel",
      title: "Hybrid WASM",
      data: { html: "<!doctype html><html><body><script type='module' src='/js/app.js'></script></body></html>" },
      folderFiles: {
        "/js/app.js": "console.log('hi');",
        "/wasm/calc_bg.wasm": wasmPtr,
      },
      includeBlobs: false,
      optimizeHtml: identityHtml,
      resolveBlob: resolveSpy,
    });
    expect(resolveSpy).not.toHaveBeenCalled();
    expect(summary.sha).toBe(plan.sha);
  });
});

describe("3. Carril 2 (React + TS) — production bundle without leaking /src or .env", () => {
  it("bundles React+TS into the entry module, excludes raw /src/*.tsx and .env, and matches GET/POST SHA", async () => {
    const html = '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>';
    const data = {
      html,
      app: { catalogo: "2026-11", entrada: "/src/main.tsx" },
    };
    const folderFiles = {
      "/src/main.tsx": "import { App } from './App'; console.log(App);",
      "/src/App.tsx": "export function App() { return 'hi'; }",
      "/public/logo.svg": "<svg></svg>",
      "/.env": "VITE_SUPABASE_URL=https://x.openlen.app",
      "/package.json": '{"name":"pos"}',
    };

    const summary = await planExternalDeploy({
      provider: "vercel",
      title: "POS",
      data,
      folderFiles,
      includeBlobs: false,
      optimizeHtml: identityHtml,
    });

    const full = await planExternalDeploy({
      provider: "vercel",
      title: "POS",
      data,
      folderFiles,
      includeBlobs: true,
      optimizeHtml: identityHtml,
      compileApp: async () => ({ ok: true, js: "/* minified bundle */" }),
    });

    expect(full.mode).toBe("static");
    expect(full.stack).toBe("react");
    expect(full.sha).toBe(summary.sha);
    const paths = full.files.map((f) => f.path);
    expect(paths).toContain("index.html");
    expect(paths).toContain("src/main.tsx");
    expect(paths).toContain("public/logo.svg");
    expect(paths).not.toContain("src/App.tsx");
    expect(paths).not.toContain(".env");
    expect(paths).not.toContain("package.json");
    expect(full.files.find((f) => f.path === "src/main.tsx")?.data).toBe("/* minified bundle */");
  });

  it("reports compile-error cleanly when bundler fails", async () => {
    const plan = await planExternalDeploy({
      provider: "vercel",
      title: "Broken POS",
      data: { html: "<html></html>", app: { catalogo: "2026-11", entrada: "/src/main.tsx" } },
      folderFiles: { "/src/main.tsx": "broken(" },
      optimizeHtml: identityHtml,
      compileApp: async () => ({ ok: false, message: "/src/main.tsx:1: unexpected token" }),
    });
    expect(plan.mode).toBe("compile-error");
    expect(plan.reason).toContain("unexpected token");
  });
});

describe("4. Carril 3A (compiled static web build /dist) — re-rooting, .wasm, .nojekyll & build-missing", () => {
  it("re-roots /dist/** to /, excludes /src and target/, preserves .wasm base64, and adds .nojekyll on GitHub for _astro/", async () => {
    const wasmBytes = Buffer.from([0x00, 0x61, 0x73, 0x6d]);
    const wasmPtr = makePointer({ sha256: "c".repeat(64), size: 4, gitOid: "d".repeat(40) });
    const data = {
      html: "",
      build: { outDir: "/dist", command: "npm run build", stack: "astro" },
    };
    const folderFiles = {
      "/src/pages/index.astro": "<h1>Hi</h1>",
      "/astro.config.mjs": "export default {};",
      "/dist/index.html": "<!doctype html><html><body>Astro</body></html>",
      "/dist/_astro/app.js": "console.log('astro');",
      "/dist/pkg/engine_bg.wasm": wasmPtr,
      "/target/debug/out": "ignore",
    };

    const ghPlan = await planExternalDeploy({
      provider: "github",
      title: "Astro Site",
      data,
      folderFiles,
      resolveBlob: async () => wasmBytes,
    });
    expect(ghPlan.mode).toBe("static");
    expect(ghPlan.files.map((f) => f.path)).toEqual([
      ".nojekyll",
      "_astro/app.js",
      "index.html",
      "pkg/engine_bg.wasm",
    ]);
    expect(ghPlan.files.find((f) => f.path === "pkg/engine_bg.wasm")?.encoding).toBe("base64");

    const vercelPlan = await planExternalDeploy({
      provider: "vercel",
      title: "Astro Site",
      data,
      folderFiles,
      resolveBlob: async () => wasmBytes,
    });
    expect(vercelPlan.mode).toBe("static");
    expect(vercelPlan.files.map((f) => f.path)).toEqual([
      "_astro/app.js",
      "index.html",
      "pkg/engine_bg.wasm",
    ]);
  });

  it("returns build-missing when outDir/index.html has not been built yet", async () => {
    const plan = await planExternalDeploy({
      provider: "vercel",
      title: "Unbuilt Svelte",
      data: { html: "", build: { outDir: "/dist", command: "npm run build", stack: "svelte" } },
      folderFiles: { "/src/App.svelte": "<h1>Hi</h1>", "/vite.config.ts": "export default {};" },
    });
    expect(plan.mode).toBe("build-missing");
    expect(plan.reason).toMatch(/\/dist\/index\.html/);
  });
});

describe("5. Carril 3B (Backend / API / SSR) & Carril 3C (pure CLI)", () => {
  it("detects Python FastAPI app as Vercel source build and GitHub code-repo (stripping .env & caches)", async () => {
    const data = { html: "", build: { outDir: "", command: "pytest", stack: "python" } };
    const folderFiles = {
      "/api/index.py": "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/api')\ndef root(): return {'ok': True}",
      "/requirements.txt": "fastapi==0.115.0\n",
      "/vercel.json": '{"rewrites":[{"source":"/(.*)","destination":"/api/index"}]}',
      "/tests/test_api.py": "def test_ok(): assert True",
      "/.env": "DATABASE_URL=postgres://secret",
      "/.pytest_cache/v/cache/nodeids": "[]",
    };

    expect(detectVercelSourceProject(folderFiles, data)).toEqual({
      isSource: true,
      stack: "python",
    });

    const vercelPlan = await planExternalDeploy({
      provider: "vercel",
      title: "FastAPI Backend",
      data,
      folderFiles,
    });
    expect(vercelPlan.mode).toBe("source");
    expect(vercelPlan.stack).toBe("python");
    expect(vercelPlan.files.map((f) => f.path)).toEqual([
      "api/index.py",
      "requirements.txt",
      "tests/test_api.py",
      "vercel.json",
    ]);

    const ghPlan = await planExternalDeploy({
      provider: "github",
      title: "FastAPI Backend",
      data,
      folderFiles,
    });
    expect(ghPlan.mode).toBe("code-repo");
    expect(ghPlan.files.map((f) => f.path)).toEqual([
      "api/index.py",
      "requirements.txt",
      "tests/test_api.py",
      "vercel.json",
    ]);
  });

  it("detects Next.js and Go /api projects as Vercel source builds", async () => {
    expect(
      detectVercelSourceProject(
        { "/next.config.ts": "export default {};", "/package.json": '{"dependencies":{"next":"15"}}' },
        { html: "" },
      ),
    ).toEqual({ isSource: true, stack: "nextjs" });

    expect(
      detectVercelSourceProject(
        { "/go.mod": "module app", "/api/hello.go": "package handler" },
        { html: "", build: { outDir: "", command: "go test ./...", stack: "go" } },
      ),
    ).toEqual({ isSource: true, stack: "go" });
  });

  it("marks pure Python/Rust CLI without web entrypoint as unsupported-cli on Vercel and code-repo on GitHub", async () => {
    const data = { html: "", build: { outDir: "", command: "pytest", stack: "python" } };
    const folderFiles = {
      "/ventas.py": "import csv\nprint('ok')",
      "/tests/test_ventas.py": "def test_ok(): assert True",
      "/pytest.ini": "[pytest]\ntestpaths = tests\n",
      "/.pytest_cache/x": "ignored",
    };

    const vercelPlan = await planExternalDeploy({
      provider: "vercel",
      title: "CSV Script",
      data,
      folderFiles,
    });
    expect(vercelPlan.mode).toBe("unsupported-cli");
    expect(vercelPlan.reason).toMatch(/CLI\/script/i);

    const ghPlan = await planExternalDeploy({
      provider: "github",
      title: "CSV Script",
      data,
      folderFiles,
    });
    expect(ghPlan.mode).toBe("code-repo");
    expect(ghPlan.files.map((f) => f.path)).toEqual([
      "pytest.ini",
      "tests/test_ventas.py",
      "ventas.py",
    ]);
  });

  it("guards against exceeding Vercel inline payload limit", async () => {
    const hugePtr = makePointer({
      sha256: "f".repeat(64),
      size: MAX_VERCEL_INLINE_BYTES,
      gitOid: "e".repeat(40),
    });
    const plan = await planExternalDeploy({
      provider: "vercel",
      title: "Huge Site",
      data: { html: "<html></html>" },
      folderFiles: { "/video/big.bin": hugePtr },
      includeBlobs: false,
      optimizeHtml: identityHtml,
    });
    expect(plan.mode).toBe("payload-too-large");
  });
});

describe("6. HTTP drivers (deployToVercel & deployToGitHub) with mocked fetch", () => {
  it("deployToVercel sends encoding base64/utf-8, sets framework:null in static mode, and omits it in source mode", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            url: "my-app-123.vercel.app",
            alias: ["my-app.vercel.app"],
            inspectorUrl: "https://vercel.com/u/my-app/dpl_123",
          }),
          { status: 200 },
        );
      }),
    );

    const files: ExportFile[] = [
      { path: "index.html", data: "<h1>Hi</h1>", encoding: "utf-8", byteLength: 11 },
      { path: "wasm/a.wasm", data: "AGFzbQ==", encoding: "base64", byteLength: 4 },
    ];

    const staticRes = await deployToVercel("tok", null, "my-app", files, { mode: "static" });
    expect(staticRes).toEqual({
      liveUrl: "https://my-app.vercel.app",
      remoteName: "my-app",
      mode: "static",
      inspectorUrl: "https://vercel.com/u/my-app/dpl_123",
    });
    expect(bodies[0]?.projectSettings).toEqual({ framework: null });
    expect(bodies[0]?.files).toEqual([
      { file: "index.html", data: "<h1>Hi</h1>", encoding: "utf-8" },
      { file: "wasm/a.wasm", data: "AGFzbQ==", encoding: "base64" },
    ]);

    const sourceRes = await deployToVercel("tok", "team_1", "my-api", files, { mode: "source" });
    expect(sourceRes.mode).toBe("source");
    expect(bodies[1]?.projectSettings).toBeUndefined();
  });

  it("deployToGitHub performs a single atomic Git Data API commit and skips GitHub Pages in code-repo mode", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (rawUrl: string, init?: RequestInit) => {
        const url = String(rawUrl);
        const method = init?.method ?? "GET";
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ method, url, body });

        if (url.endsWith("/user")) return new Response(JSON.stringify({ login: "jesus" }), { status: 200 });
        if (url.endsWith("/user/repos")) return new Response(JSON.stringify({}), { status: 201 });
        if (url.endsWith("/repos/jesus/py-tool")) return new Response(JSON.stringify({ default_branch: "main" }), { status: 200 });
        if (url.endsWith("/git/ref/heads/main")) return new Response(JSON.stringify({ object: { sha: "commit_0" } }), { status: 200 });
        if (url.endsWith("/git/commits/commit_0")) return new Response(JSON.stringify({ tree: { sha: "tree_0" } }), { status: 200 });
        if (url.endsWith("/git/blobs")) return new Response(JSON.stringify({ sha: `blob_${calls.length}` }), { status: 201 });
        if (url.endsWith("/git/trees")) return new Response(JSON.stringify({ sha: "tree_1" }), { status: 201 });
        if (url.endsWith("/git/commits")) return new Response(JSON.stringify({ sha: "commit_1" }), { status: 201 });
        if (url.endsWith("/git/refs/heads/main")) return new Response(JSON.stringify({}), { status: 200 });
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    const files: ExportFile[] = [
      { path: "ventas.py", data: "print('ok')", encoding: "utf-8", byteLength: 11 },
      { path: "tests/test_ventas.py", data: "def test_ok(): pass", encoding: "utf-8", byteLength: 19 },
    ];
    const res = await deployToGitHub("gh_tok", "py-tool", files, { enablePages: false });

    expect(res).toEqual({
      owner: "jesus",
      remoteName: "py-tool",
      liveUrl: "https://github.com/jesus/py-tool",
      mode: "code-repo",
    });
    expect(calls.filter((c) => c.url.endsWith("/git/commits") && c.method === "POST")).toHaveLength(1);
    expect(calls.some((c) => c.url.endsWith("/pages"))).toBe(false);
  });
});
