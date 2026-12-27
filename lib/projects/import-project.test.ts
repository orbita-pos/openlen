// Bloque 4 — Multi-language project import (GitHub / ZIP / folder → OpenLen)
// (spec local docs/superpowers/specs/2026-12-11-importar-proyectos-multilenguaje-design.md, §5).
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  classifyImportPath,
  detectSingleRootPrefix,
  extractEnvVarNames,
  guessStackHint,
  isBinaryContent,
  normalizeImportPath,
  redactSecretsInText,
  unlinkedDocuments,
} from "./import-filter";
import { classifyImportedProject, extractZipArchive } from "./import-project";

async function makeZip(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [p, content] of Object.entries(files)) {
    zip.file(p, content);
  }
  return zip.generateAsync({ type: "uint8array" });
}

describe("1. import-filter — path normalization, cache & secret exclusions, redaction", () => {
  it("normalizes safe paths and rejects zip-slip / control chars", () => {
    expect(normalizeImportPath("./src/App.tsx")).toBe("src/App.tsx");
    expect(normalizeImportPath("src\\lib\\util.ts")).toBe("src/lib/util.ts");
    expect(normalizeImportPath("../etc/passwd")).toBeNull();
    expect(normalizeImportPath("a/../../b.txt")).toBeNull();
    expect(normalizeImportPath("bad\u0000name.js")).toBeNull();
  });

  it("detects single wrapper root (e.g. GitHub zipball repo-main/) only when all entries share it", () => {
    expect(detectSingleRootPrefix(["repo-main/package.json", "repo-main/src/App.tsx"])).toBe("repo-main/");
    expect(detectSingleRootPrefix(["package.json", "src/App.tsx"])).toBeNull();
    expect(detectSingleRootPrefix(["a/x.js", "b/y.js"])).toBeNull();
  });

  it("classifies caches, secret files (.env, .pem, .key) and keeps .env.example", () => {
    expect(classifyImportPath("node_modules/react/index.js")).toBe("skip-cache");
    expect(classifyImportPath("rust/target/release/app")).toBe("skip-cache");
    expect(classifyImportPath(".venv/lib/site.py")).toBe("skip-cache");
    expect(classifyImportPath("__pycache__/a.pyc")).toBe("skip-cache");
    expect(classifyImportPath(".pytest_cache/v/cache/nodeids")).toBe("skip-cache");
    expect(classifyImportPath(".git/HEAD")).toBe("skip-cache");
    expect(classifyImportPath(".svelte-kit/output/x.js")).toBe("skip-cache");

    expect(classifyImportPath(".env")).toBe("skip-secret-file");
    expect(classifyImportPath(".env.local")).toBe("skip-secret-file");
    expect(classifyImportPath("server/.env.production")).toBe("skip-secret-file");
    expect(classifyImportPath("certs/server.pem")).toBe("skip-secret-file");
    expect(classifyImportPath("certs/private.key")).toBe("skip-secret-file");
    expect(classifyImportPath("id_rsa")).toBe("skip-secret-file");

    expect(classifyImportPath(".env.example")).toBe("keep");
    expect(classifyImportPath(".env.sample")).toBe("keep");
    expect(classifyImportPath("src/App.svelte")).toBe("keep");
    expect(classifyImportPath("tests/test_app.py")).toBe("keep");
  });

  it("extracts only env variable names (never values) and redacts literal secrets in source code", () => {
    const names = extractEnvVarNames(
      "# comment\nDATABASE_URL=postgres://user:pass@host/db\nexport STRIPE_SECRET_KEY=sk_live_1234567890abcdef\nINVALID LINE\n",
    );
    expect(names).toEqual(["DATABASE_URL", "STRIPE_SECRET_KEY"]);

    const fakeStripe = "sk_live_ABCDEF1234567890";
    const fakeGh = "ghp_1234567890abcdefghij1234567890";
    const src = `const a = "${fakeStripe}";\nconst b = "${fakeGh}";\n`;
    const redacted = redactSecretsInText("src/config.ts", src);
    expect(redacted.text).not.toContain(fakeStripe);
    expect(redacted.text).not.toContain(fakeGh);
    expect(redacted.text).toContain("<REDACTED_SECRET:stripe>");
    expect(redacted.text).toContain("<REDACTED_SECRET:github>");
    expect(redacted.hits).toEqual([
      { path: "/src/config.ts", kind: "stripe" },
      { path: "/src/config.ts", kind: "github" },
    ]);
  });

  it("detects binary content by extension or NUL byte", () => {
    expect(isBinaryContent("pkg/engine.wasm", new Uint8Array([0, 97, 115, 109]))).toBe(true);
    expect(isBinaryContent("raw.unknown", new Uint8Array([1, 2, 0, 4]))).toBe(true);
    expect(isBinaryContent("src/index.ts", new TextEncoder().encode("export const x = 1;"))).toBe(false);
  });

  it("guesses stack hints accurately", () => {
    expect(guessStackHint(["package.json", "vite.config.ts", "src/App.svelte"], '{"devDependencies":{"svelte":"^5"}}')).toBe("svelte");
    expect(guessStackHint(["requirements.txt", "app.py"])).toBe("python");
    expect(guessStackHint(["Cargo.toml", "src/lib.rs"])).toBe("rust");
    expect(guessStackHint(["go.mod", "main.go"])).toBe("go");
    expect(guessStackHint(["index.html"])).toBe("html");
  });
});

describe("2. extractZipArchive — real ZIP extraction, root unwrapping, monorepo rootDir, binaries & guards", () => {
  it("unwraps GitHub wrapper folder, skips caches & .env (keeping var names), redacts code secrets, and preserves binary bytes", async () => {
    const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
    const zipBytes = await makeZip({
      "my-repo-main/index.html": "<!doctype html><html><head><title>Demo</title></head><body>Hi</body></html>",
      "my-repo-main/js/app.js": 'const key = "sk_live_0123456789abcdef"; console.log(key);',
      "my-repo-main/wasm/calc.wasm": wasmBytes,
      "my-repo-main/.env": "OPENAI_API_KEY=sk-proj-secretvalue123456789012\nPUBLIC_URL=https://example.com\n",
      "my-repo-main/.env.example": "OPENAI_API_KEY=\n",
      "my-repo-main/node_modules/pkg/index.js": "module.exports = 1;",
      "my-repo-main/__MACOSX/._index.html": "junk",
      "my-repo-main/.git/HEAD": "ref: refs/heads/main",
    });

    const res = await extractZipArchive(zipBytes);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const paths = res.archive.entries.map((e) => e.path).sort();
    expect(paths).toEqual(["/.env.example", "/index.html", "/js/app.js", "/wasm/calc.wasm"]);
    expect(res.archive.envVarNames).toEqual(["OPENAI_API_KEY", "PUBLIC_URL"]);
    expect(res.archive.secretFilesExcluded).toEqual(["/.env"]);
    expect(res.archive.redactedSecrets).toEqual([{ path: "/js/app.js", kind: "stripe" }]);

    const jsEntry = res.archive.entries.find((e) => e.path === "/js/app.js")!;
    expect(jsEntry.text).toContain("<REDACTED_SECRET:stripe>");
    expect(jsEntry.text).not.toContain("sk_live_0123456789abcdef");

    const wasmEntry = res.archive.entries.find((e) => e.path === "/wasm/calc.wasm")!;
    expect(wasmEntry.isBinary).toBe(true);
    expect(Array.from(wasmEntry.bytes!)).toEqual(Array.from(wasmBytes));
  });

  it("🔴 a few KB that open into gigabytes are cut while they are read, not after", async () => {
    const zip = new JSZip();
    const zeros = new Uint8Array(120 * 1024 * 1024);
    zip.file("index.html", "hi");
    zip.file("huge.txt", zeros);
    zip.file(".env", zeros);
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    expect(bytes.byteLength).toBeLessThan(400_000);
    const res = await extractZipArchive(bytes);
    expect(res.ok && res.archive.entries.map((e) => e.path)).toEqual(["/index.html"]);
    expect(res.ok && [res.archive.skippedCount, res.archive.envVarNames, res.archive.totalBytes]).toEqual([2, [], 2]);

    // The same ZIP, saying that each file weighs 9 bytes.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < bytes.byteLength - 46; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 9, true);
    let most = 0;
    const before = process.memoryUsage().arrayBuffers;
    const watch = setInterval(() => (most = Math.max(most, process.memoryUsage().arrayBuffers - before)), 1);
    expect(await extractZipArchive(bytes)).toMatchObject({ ok: false, error: "invalid_zip" });
    clearInterval(watch);
    expect(most).toBeLessThan(110 * 1024 * 1024);
  }, 30_000);

  it("🔴 many files that fit one by one still stop at the project's limit", async () => {
    const zip = new JSZip();
    for (let i = 0; i < 6; i++) zip.file(`${i}.txt`, new Uint8Array(40 * 1024 * 1024).fill(65));
    const bytes = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    expect(await extractZipArchive(bytes)).toMatchObject({ ok: false, error: "too_large" });
  }, 30_000);

  it("🔴 says which documents no page links to: publishing would make them public", () => {
    const files = {
      "/index.html": '<a href="docs/carta%20nueva.pdf">Carta</a>', "/js/app.js": 'fetch("/data/precios.csv")',
      "/docs/carta nueva.pdf": "x", "/data/precios.csv": "x", "/clientes.xlsx": "x", "/README.md": "clientes.xlsx",
    };
    expect(unlinkedDocuments(files)).toEqual(["/clientes.xlsx"]);
    expect(unlinkedDocuments({ "/index.html": "" })).toEqual([]);
  });

  it("supports monorepo rootDir slicing", async () => {
    const zipBytes = await makeZip({
      "mono-main/README.md": "root readme",
      "mono-main/apps/web/index.html": "<!doctype html><html><body>Web</body></html>",
      "mono-main/apps/web/style.css": "body{}",
      "mono-main/apps/api/main.py": "print('api')",
    });

    const res = await extractZipArchive(zipBytes, { rootDir: "apps/web" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.archive.entries.map((e) => e.path).sort()).toEqual(["/index.html", "/style.css"]);
  });

  it("rejects empty or corrupt ZIP archives cleanly", async () => {
    const empty = await extractZipArchive(new Uint8Array(0));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error).toBe("empty_archive");

    const corrupt = await extractZipArchive(new TextEncoder().encode("not a zip"));
    expect(corrupt.ok).toBe(false);
    if (!corrupt.ok) expect(corrupt.error).toBe("invalid_zip");

    const onlyCaches = await makeZip({ "repo/node_modules/a.js": "1", "repo/.env": "A=1" });
    const filteredEmpty = await extractZipArchive(onlyCaches);
    expect(filteredEmpty.ok).toBe(false);
    if (!filteredEmpty.ok) expect(filteredEmpty.error).toBe("empty_archive");
  });
});

describe("3. classifyImportedProject — automatic Carril 1 / 2 / 3 lane detection", () => {
  it("classifies multi-page static HTML into Carril 1 (data.html + data.pages) and blocks editor markers", () => {
    const shape = classifyImportedProject(
      {
        "/index.html": "<!doctype html><html><body><h1>Home</h1></body></html>",
        "/about/index.html": "<!doctype html><html><body><h1>About</h1></body></html>",
        "/css/site.css": "body{}",
      },
      "html",
    );
    expect(shape.lane).toBe("html");
    expect(shape.data.html).toContain("Home");
    expect(shape.data.pages?.about?.html).toContain("About");
    expect(Object.keys(shape.folderFiles)).toEqual(["/css/site.css"]);

    // Editor marker `data-slot-path` is refused by gateReservedMarker
    const tainted = classifyImportedProject(
      { "/index.html": '<!doctype html><html><body><h1 data-slot-path="hero">X</h1></body></html>' },
      "html",
    );
    expect(tainted.data.html).toBe("");
  });

  it("classifies standard React + TS (/src) into Carril 2 (data.app)", () => {
    const shape = classifyImportedProject(
      {
        "/index.html": '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
        "/src/main.tsx": "console.log('react');",
        "/package.json": '{"dependencies":{"react":"^19"}}',
      },
      "react",
    );
    expect(shape.lane).toBe("react");
    expect(shape.data.app?.entrada).toBe("/src/main.tsx");
    expect(shape.data.build).toBeUndefined();
  });

  it("classifies Svelte + Vite, Python scripts, and Rust crates into Carril 3 (data.build)", () => {
    const svelte = classifyImportedProject(
      {
        "/index.html": '<!doctype html><html><body><script type="module" src="/src/main.ts"></script></body></html>',
        "/package.json": '{"devDependencies":{"svelte":"^5","vite":"^6"},"scripts":{"build":"vite build"}}',
        "/vite.config.ts": "export default {};",
        "/src/App.svelte": "<h1>Svelte</h1>",
      },
      "svelte",
    );
    expect(svelte.lane).toBe("build");
    expect(svelte.data.app).toBeUndefined();
    expect(svelte.data.build).toEqual({ outDir: "/dist", command: "npm run build", stack: "svelte" });

    const python = classifyImportedProject(
      {
        "/app.py": "from fastapi import FastAPI\napp = FastAPI()",
        "/requirements.txt": "fastapi==0.115.0\n",
      },
      "python",
    );
    expect(python.lane).toBe("code");
    expect(python.data.build).toEqual({ outDir: "", command: "pytest", stack: "python" });

    const rust = classifyImportedProject(
      {
        "/Cargo.toml": '[package]\nname = "cli"\nversion = "0.1.0"\n',
        "/src/main.rs": "fn main() {}",
      },
      "rust",
    );
    expect(rust.lane).toBe("code");
    expect(rust.data.build).toEqual({ outDir: "", command: "cargo test", stack: "rust" });
  });
});
