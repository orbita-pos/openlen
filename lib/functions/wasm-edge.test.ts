// @vitest-environment node
// Bloque 5 — Rust→WASM in Edge Functions (off by default behind OPENLEN_FUNCTIONS_WASM=1)
// (spec local docs/superpowers/specs/2026-12-11-edge-functions-rust-wasm-design.md, §3).
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { stopBundlerWorker } from "@/lib/apps/bundler/bundle-app";
import { motivoParaNoGuardar as supabaseSaveProblem } from "@/lib/agent/ficheros/supabase";
import { rustWasmSkillFiles } from "@/lib/agent/unified-project";
import { makePointer } from "@/lib/files/blob-pointer";
import { FUNCTIONS_CATALOG_CURRENT } from "./catalog";
import { functionsWasmEnabled } from "./enabled";
import { bundleFunctions } from "./bundler/bundle-functions";
import { bundleHash } from "./bundler/bundle-hash";
import {
  isWasmMagic,
  MAX_EDGE_WASM_MODULE_BYTES,
  packStoredBundle,
  STORED_WASM_B64_PREFIX,
  unpackStoredBundle,
} from "./bundler/wasm-modules";
import { CloudflareEngine } from "./engines/cloudflare";
import { LocalEngine } from "./engines/local";
import type { Destination, Frame } from "./engines/types";

// Real, valid WebAssembly module exporting `add(a: i32, b: i32) -> i32`.
const ADD_WASM = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, // \0asm magic
  0x01, 0x00, 0x00, 0x00, // version 1
  0x01, 0x07, 0x01, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, // type: (i32, i32) -> i32
  0x03, 0x02, 0x01, 0x00, // func 0 -> type 0
  0x07, 0x07, 0x01, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00, // export "add" -> func 0
  0x0a, 0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20, 0x01, 0x6a, 0x0b, // local.get 0; local.get 1; i32.add; end
]);

const ENV_ON = { OPENLEN_FUNCTIONS_WASM: "1" } as const;
const ENV_OFF = {} as const;
const DEST: Destination = { ref: "wasmtest", environment: "draft" };
const LIMITES = { timeoutSec: 10, memoryMb: 128 };
const CALL_LIMITES = { cpuMs: 50, subRequests: 50 };

const localEngine = new LocalEngine();

afterEach(async () => {
  await localEngine.stopAll();
});

afterAll(() => {
  stopBundlerWorker();
});

async function collectFrames(iter: AsyncIterable<Frame>): Promise<Frame[]> {
  const out: Frame[] = [];
  for await (const f of iter) out.push(f);
  return out;
}

describe("1. feature gate OFF by default (zero impact when disabled)", () => {
  it("functionsWasmEnabled is false by default and true only with OPENLEN_FUNCTIONS_WASM=1", () => {
    expect(functionsWasmEnabled(ENV_OFF)).toBe(false);
    expect(functionsWasmEnabled({ OPENLEN_FUNCTIONS_WASM: "0" })).toBe(false);
    expect(functionsWasmEnabled(ENV_ON)).toBe(true);
  });

  it("rust-wasm skill omits the Edge Functions section when disabled and includes it when enabled", () => {
    expect(rustWasmSkillFiles(ENV_OFF)["SKILL.md"]).not.toMatch(/Server-side Rust/);
    expect(rustWasmSkillFiles(ENV_ON)["SKILL.md"]).toMatch(/Server-side Rust/);
  });

  it("supabase.ts keeps 256 KB cap when disabled and allows up to 4 MB .wasm under /supabase/functions/ when enabled", () => {
    const bigWasmPtr = makePointer({
      sha256: "a".repeat(64),
      size: 2 * 1024 * 1024,
      gitOid: "b".repeat(40),
    });
    expect(supabaseSaveProblem("/supabase/functions/calc/add.wasm", bigWasmPtr, 0, true, ENV_OFF)).toMatch(/256 KB/);
    expect(supabaseSaveProblem("/supabase/functions/calc/add.wasm", bigWasmPtr, 0, true, ENV_ON)).toBeNull();
    // Non-wasm files under /supabase/ keep the 256 KB limit even when enabled
    expect(supabaseSaveProblem("/supabase/functions/calc/big.txt", "x".repeat(300 * 1024), 0, true, ENV_ON)).toMatch(/256 KB/);
  });

  it("bundleFunctions refuses .wasm imports clearly when OPENLEN_FUNCTIONS_WASM is off, and bundleHash stays byte-identical for non-wasm bundles", async () => {
    const h1 = bundleHash({ "index.mjs": "export {};" });
    const h2 = bundleHash({ "index.mjs": "export {};" }, undefined);
    const h3 = bundleHash({ "index.mjs": "export {};" }, {});
    expect(h1).toBe(h2);
    expect(h1).toBe(h3);

    const ptr = makePointer({ sha256: "1".repeat(64), size: ADD_WASM.byteLength, gitOid: "2".repeat(40) });
    const res = await bundleFunctions({
      files: {
        "/supabase/functions/calc/index.ts": 'import mod from "./add.wasm"; Deno.serve(() => new Response(String(!!mod)));',
        "/supabase/functions/calc/add.wasm": ptr,
      },
      catalog: FUNCTIONS_CATALOG_CURRENT,
      mode: "development",
      env: ENV_OFF,
      resolveBlob: async () => ADD_WASM,
    });
    expect(res?.ok).toBe(false);
    if (res && !res.ok) {
      expect(res.errors[0]?.codigo).toBe("functions-wasm-disabled");
    }
  });
});

describe("2. WASM binary validation (magic header, size caps, path traversal)", () => {
  it("validates \\0asm magic bytes and rejects corrupt binaries, oversize modules, and outside paths", async () => {
    expect(isWasmMagic(ADD_WASM)).toBe(true);
    expect(isWasmMagic(new Uint8Array([1, 2, 3, 4]))).toBe(false);

    const badPtr = makePointer({ sha256: "3".repeat(64), size: 12, gitOid: "4".repeat(40) });
    const corrupt = await bundleFunctions({
      files: {
        "/supabase/functions/bad/index.ts": 'import mod from "./bad.wasm"; Deno.serve(() => new Response(String(!!mod)));',
        "/supabase/functions/bad/bad.wasm": badPtr,
      },
      catalog: FUNCTIONS_CATALOG_CURRENT,
      mode: "development",
      env: ENV_ON,
      resolveBlob: async () => new TextEncoder().encode("not wasm at all"),
    });
    expect(corrupt?.ok).toBe(false);
    if (corrupt && !corrupt.ok) expect(corrupt.errors[0]?.codigo).toBe("functions-wasm-invalid");

    const hugeBytes = new Uint8Array(MAX_EDGE_WASM_MODULE_BYTES + 8);
    hugeBytes.set([0x00, 0x61, 0x73, 0x6d], 0);
    const hugePtr = makePointer({ sha256: "5".repeat(64), size: hugeBytes.byteLength, gitOid: "6".repeat(40) });
    const huge = await bundleFunctions({
      files: {
        "/supabase/functions/huge/index.ts": 'import mod from "./huge.wasm"; Deno.serve(() => new Response(String(!!mod)));',
        "/supabase/functions/huge/huge.wasm": hugePtr,
      },
      catalog: FUNCTIONS_CATALOG_CURRENT,
      mode: "development",
      env: ENV_ON,
      resolveBlob: async () => hugeBytes,
    });
    expect(huge?.ok).toBe(false);
    if (huge && !huge.ok) expect(huge.errors[0]?.codigo).toBe("functions-wasm-size");

    const outside = await bundleFunctions({
      files: {
        "/supabase/functions/esc/index.ts": 'import mod from "../../../evil.wasm"; Deno.serve(() => new Response(String(!!mod)));',
      },
      catalog: FUNCTIONS_CATALOG_CURRENT,
      mode: "development",
      env: ENV_ON,
    });
    expect(outside?.ok).toBe(false);
    if (outside && !outside.ok) expect(outside.errors[0]?.codigo).toBe("functions-wasm-outside");
  });
});

describe("3. end-to-end real WebAssembly execution in LocalEngine & CloudflareEngine multipart contract", () => {
  it("bundles a real TypeScript Edge Function importing add.wasm and executes add(19, 23) === 42 inside LocalEngine", async () => {
    const wasmPtr = makePointer({ sha256: "7".repeat(64), size: ADD_WASM.byteLength, gitOid: "8".repeat(40) });
    const bundle = await bundleFunctions({
      files: {
        "/supabase/functions/calc/index.ts": [
          'import addMod from "./add.wasm";',
          "const instance = new WebAssembly.Instance(addMod);",
          "const add = instance.exports.add as (a: number, b: number) => number;",
          "Deno.serve(async (req) => {",
          "  const { a, b } = await req.json();",
          "  return Response.json({ result: add(a, b) });",
          "});",
        ].join("\n"),
        "/supabase/functions/calc/add.wasm": wasmPtr,
      },
      catalog: FUNCTIONS_CATALOG_CURRENT,
      mode: "production",
      env: ENV_ON,
      resolveBlob: async () => ADD_WASM,
    });

    expect(bundle?.ok).toBe(true);
    if (!bundle || !bundle.ok) return;

    const wasmEntries = Object.entries(bundle.wasm ?? {});
    expect(wasmEntries).toHaveLength(1);
    const [wasmModuleName, wasmBytes] = wasmEntries[0]!;
    expect(wasmModuleName).toMatch(/^wasm\/[0-9a-f]{12}-add\.wasm$/);
    expect(Array.from(wasmBytes)).toEqual(Array.from(ADD_WASM));

    // Cloudflare worker.mjs must statically import the .wasm module (no dynamic WebAssembly.compile!)
    expect(bundle.files["worker.mjs"]).toContain(`import __openlenWasm0 from "./${wasmModuleName}";`);
    expect(bundle.files["worker.mjs"]).toContain("globalThis.__OPENLEN_WASM_MODULES__");

    // Pack / unpack roundtrip for live Postgres persistence preserves exact WASM bytes
    const packed = packStoredBundle(bundle.files, bundle.wasm);
    expect(packed[wasmModuleName]?.startsWith(STORED_WASM_B64_PREFIX)).toBe(true);
    const unpacked = unpackStoredBundle(packed);
    expect(Array.from(unpacked.wasm![wasmModuleName]!)).toEqual(Array.from(ADD_WASM));

    // Real execution inside LocalEngine worker_thread
    await localEngine.deploy(
      DEST,
      { hash: bundle.hash, files: bundle.files, wasm: bundle.wasm },
      { SUPABASE_URL: "https://example.openlen.app" },
      LIMITES,
    );
    const frames = await collectFrames(
      localEngine.invoke(
        DEST,
        {
          fn: "calc",
          method: "POST",
          path: "",
          query: "",
          headers: [["content-type", "application/json"]],
          bodyB64: Buffer.from(JSON.stringify({ a: 19, b: 23 })).toString("base64"),
          host: "wasmtest.openlen.app",
          remoteAddr: "203.0.113.9",
        },
        { timeoutMs: 10_000, limits: CALL_LIMITES },
      ),
    );

    const head = frames.find((f) => f.t === "head");
    expect(head, JSON.stringify(frames)).toMatchObject({ t: "head", status: 200 });
    const bodyText = Buffer.concat(
      frames
        .filter((f): f is Extract<Frame, { t: "body" }> => f.t === "body")
        .map((f) => Buffer.from(f.b, "base64")),
    ).toString("utf8");
    expect(JSON.parse(bodyText)).toEqual({ result: 42 });

    // CloudflareEngine multipart FormData uploads the .wasm part as `application/wasm`
    let capturedForm: FormData | null = null;
    const cfEngine = new CloudflareEngine(
      {
        accountId: "acc",
        apiToken: "tok",
        namespace: "ns",
        dispatchUrl: "https://dispatch.example",
        dispatchKey: "k",
      },
      async (_url, init) => {
        capturedForm = init?.body as FormData;
        return new Response(JSON.stringify({ success: true, result: {} }), { status: 200 });
      },
    );
    await cfEngine.deploy(
      DEST,
      { hash: bundle.hash, files: bundle.files, wasm: bundle.wasm },
      {},
      LIMITES,
    );
    expect(capturedForm).toBeInstanceOf(FormData);
    const wasmPart = capturedForm!.get(wasmModuleName);
    expect(wasmPart).toBeInstanceOf(Blob);
    expect((wasmPart as Blob).type).toBe("application/wasm");
    expect(Array.from(new Uint8Array(await (wasmPart as Blob).arrayBuffer()))).toEqual(Array.from(ADD_WASM));
  });
});
