// lib/functions/bundler/wasm-modules.ts — Rust→WASM support for Edge Functions
// (Bloque 5, spec local docs/superpowers/specs/2026-12-11-edge-functions-rust-wasm-design.md).
//
// Strictly gated behind `OPENLEN_FUNCTIONS_WASM=1` (OFF by default).
// Bridges static ES `.wasm` imports inside `/supabase/functions/**` so:
//   - Cloudflare Workers receives real static `import __w0 from "./wasm/<sha>-<name>.wasm"`
//     + multipart `application/wasm` parts (zero dynamic `WebAssembly.compile`).
//   - LocalEngine (Node 22 worker_threads) precompiles each `.wasm` with
//     `new WebAssembly.Module(readFileSync(...))` before loading `index.mjs`.
//   - `crates/bundler` requires zero native Rust changes.

import { createHash } from "node:crypto";
import path from "node:path";
import type { Diagnostico } from "@/lib/agent/diagnosticos";
import { getBlob } from "@/lib/files/blob";
import { isBlobPointer } from "@/lib/files/blob-pointer";
import { functionsWasmEnabled } from "../enabled";
import { FUNCTIONS_DIR } from "../project-files";

export const MAX_EDGE_WASM_MODULE_BYTES = 4 * 1024 * 1024;
export const MAX_EDGE_WASM_TOTAL_BYTES = 8 * 1024 * 1024;
export const STORED_WASM_B64_PREFIX = "openlen-wasm-b64:";

const WASM_IMPORT_RE =
  /(import\s+[\s\S]*?\s+from\s*)(["'])([^"']+\.wasm)\2/g;

/** Check the standard WebAssembly binary header (`\0asm`). */
export function isWasmMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x73 &&
    bytes[3] === 0x6d
  );
}

function safeWasmBasename(absPath: string): string {
  const base = path.posix.basename(absPath, ".wasm").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 48);
  return base || "module";
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

async function loadWasmBytes(
  raw: string,
  resolveBlob: (pointer: string) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  if (isBlobPointer(raw)) return resolveBlob(raw);
  if (raw.startsWith(STORED_WASM_B64_PREFIX)) {
    return new Uint8Array(Buffer.from(raw.slice(STORED_WASM_B64_PREFIX.length), "base64"));
  }
  if (raw.startsWith("data:application/wasm;base64,")) {
    return new Uint8Array(Buffer.from(raw.slice("data:application/wasm;base64,".length), "base64"));
  }
  return new TextEncoder().encode(raw);
}

export type PrepareWasmResult =
  | {
      readonly ok: true;
      readonly sources: Record<string, string>;
      readonly wasm: Record<string, Uint8Array>;
    }
  | {
      readonly ok: false;
      readonly errors: readonly Diagnostico[];
    };

/** Scan JS/TS function sources for `.wasm` imports, validate & load binaries,
 *  and emit virtual ESM bridge modules so both Cloudflare and Local engines
 *  provide a ready-to-instantiate `WebAssembly.Module`. */
export async function prepareWasmForFunctionsBundle(args: {
  readonly files: Readonly<Record<string, string>>;
  readonly sources: Readonly<Record<string, string>>;
  readonly resolveBlob?: (pointer: string) => Promise<Uint8Array>;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): Promise<PrepareWasmResult> {
  const env = args.env ?? process.env;
  const resolveBlob = args.resolveBlob ?? getBlob;
  const enabled = functionsWasmEnabled(env);

  const errors: Diagnostico[] = [];
  const nextSources: Record<string, string> = { ...args.sources };
  const wasmByAbsPath = new Map<string, { readonly bundleName: string; readonly bridgePath: string }>();
  const wasm: Record<string, Uint8Array> = {};
  let totalWasmBytes = 0;
  let bridgeCounter = 0;

  for (const [srcPath, code] of Object.entries(args.sources).sort(([a], [b]) => a.localeCompare(b))) {
    if (!code.includes(".wasm")) continue;
    WASM_IMPORT_RE.lastIndex = 0;
    const matches = [...code.matchAll(WASM_IMPORT_RE)];
    if (matches.length === 0) continue;

    if (!enabled) {
      const first = matches[0]!;
      errors.push({
        ruta: srcPath,
        linea: lineNumberAt(code, first.index ?? 0),
        columna: 1,
        gravedad: "Error",
        mensaje: `WebAssembly imports in Edge Functions ("${first[3]}") are disabled on this server (OPENLEN_FUNCTIONS_WASM is off).`,
        codigo: "functions-wasm-disabled",
        fuente: "supabase",
      });
      continue;
    }

    let rewritten = code;
    // Process from end to start so offsets stay exact.
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]!;
      const fullStart = m.index ?? 0;
      const prefix = m[1]!;
      const quote = m[2]!;
      const spec = m[3]!;
      const line = lineNumberAt(code, fullStart);

      if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("/")) {
        errors.push({
          ruta: srcPath,
          linea: line,
          columna: 1,
          gravedad: "Error",
          mensaje: `Edge Function WASM import "${spec}" must be a relative or /supabase/functions/ path.`,
          codigo: "functions-wasm-path",
          fuente: "supabase",
        });
        continue;
      }

      const resolved = spec.startsWith("/")
        ? path.posix.normalize(spec)
        : path.posix.normalize(path.posix.join(path.posix.dirname(srcPath), spec));

      if (!resolved.startsWith(FUNCTIONS_DIR)) {
        errors.push({
          ruta: srcPath,
          linea: line,
          columna: 1,
          gravedad: "Error",
          mensaje: `WASM module "${spec}" resolves outside ${FUNCTIONS_DIR}. Place .wasm binaries inside your function folder.`,
          codigo: "functions-wasm-outside",
          fuente: "supabase",
        });
        continue;
      }

      if (!Object.hasOwn(args.files, resolved)) {
        errors.push({
          ruta: srcPath,
          linea: line,
          columna: 1,
          gravedad: "Error",
          mensaje: `WASM module not found: "${resolved}". Compile it first (e.g. wasm-pack build --target web).`,
          codigo: "functions-wasm-missing",
          fuente: "supabase",
        });
        continue;
      }

      let mapped = wasmByAbsPath.get(resolved);
      if (!mapped) {
        const bytes = await loadWasmBytes(args.files[resolved]!, resolveBlob);
        if (!isWasmMagic(bytes)) {
          errors.push({
            ruta: resolved,
            linea: 1,
            columna: 1,
            gravedad: "Error",
            mensaje: `${resolved} is not a valid WebAssembly binary (missing \\0asm magic header).`,
            codigo: "functions-wasm-invalid",
            fuente: "supabase",
          });
          continue;
        }
        if (bytes.byteLength > MAX_EDGE_WASM_MODULE_BYTES) {
          errors.push({
            ruta: resolved,
            linea: 1,
            columna: 1,
            gravedad: "Error",
            mensaje: `${resolved} is ${(bytes.byteLength / (1024 * 1024)).toFixed(2)} MB (Edge Function WASM module limit is ${MAX_EDGE_WASM_MODULE_BYTES / (1024 * 1024)} MB).`,
            codigo: "functions-wasm-size",
            fuente: "supabase",
          });
          continue;
        }
        totalWasmBytes += bytes.byteLength;
        if (totalWasmBytes > MAX_EDGE_WASM_TOTAL_BYTES) {
          errors.push({
            ruta: resolved,
            linea: 1,
            columna: 1,
            gravedad: "Error",
            mensaje: `Total Edge Function WASM size exceeds ${MAX_EDGE_WASM_TOTAL_BYTES / (1024 * 1024)} MB across the project.`,
            codigo: "functions-wasm-total-size",
            fuente: "supabase",
          });
          continue;
        }

        const sha12 = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
        const bundleName = `wasm/${sha12}-${safeWasmBasename(resolved)}.wasm`;
        const bridgePath = `${FUNCTIONS_DIR}__openlen_wasm_${bridgeCounter++}.mjs`;
        wasm[bundleName] = bytes;
        nextSources[bridgePath] =
          `const __mod = globalThis.__OPENLEN_WASM_MODULES__?.[${JSON.stringify(bundleName)}];\n` +
          `if (!__mod) throw new Error(${JSON.stringify(`WASM module ${bundleName} was not preloaded by the Edge runtime.`)});\n` +
          `export default __mod;\n`;
        mapped = { bundleName, bridgePath };
        wasmByAbsPath.set(resolved, mapped);
      }

      const relToBridge = path.posix.relative(path.posix.dirname(srcPath), mapped.bridgePath);
      const importSpec = relToBridge.startsWith(".") ? relToBridge : `./${relToBridge}`;
      rewritten =
        rewritten.slice(0, fullStart) +
        `${prefix}${quote}${importSpec}${quote}` +
        rewritten.slice(fullStart + m[0].length);
    }

    nextSources[srcPath] = rewritten;
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, sources: nextSources, wasm };
}

/** Generate `worker.mjs` with static Cloudflare-native `.wasm` ES module imports
 *  when `wasmNames` is non-empty; returns `baseWorkerEntry` byte-identical when empty. */
export function workerEntryWithWasm(
  wasmNames: readonly string[],
  baseWorkerEntry: string,
): string {
  if (wasmNames.length === 0) return baseWorkerEntry;
  const sorted = [...wasmNames].sort();
  const imports = sorted
    .map((name, i) => `import __openlenWasm${i} from ${JSON.stringify(`./${name}`)};`)
    .join("\n");
  const entries = sorted
    .map((name, i) => `  ${JSON.stringify(name)}: __openlenWasm${i},`)
    .join("\n");
  return (
    `${imports}\n` +
    `globalThis.__OPENLEN_WASM_MODULES__ = Object.freeze({\n${entries}\n});\n` +
    baseWorkerEntry
  );
}

/** Serialize JS files + optional WASM binaries into `Record<string, string>` for
 *  `functionDeployments.bundle` persistence without any SQL schema change. */
export function packStoredBundle(
  files: Readonly<Record<string, string>>,
  wasm?: Readonly<Record<string, Uint8Array>>,
): Record<string, string> {
  if (!wasm || Object.keys(wasm).length === 0) return { ...files };
  const out: Record<string, string> = { ...files };
  for (const [name, bytes] of Object.entries(wasm)) {
    out[name] = `${STORED_WASM_B64_PREFIX}${Buffer.from(bytes).toString("base64")}`;
  }
  return out;
}

/** Split a stored `functionDeployments.bundle` record back into JS `files` + binary `wasm`. */
export function unpackStoredBundle(stored: Readonly<Record<string, string>>): {
  readonly files: Record<string, string>;
  readonly wasm?: Record<string, Uint8Array>;
} {
  const files: Record<string, string> = {};
  const wasm: Record<string, Uint8Array> = {};
  for (const [name, value] of Object.entries(stored)) {
    if (name.endsWith(".wasm") && value.startsWith(STORED_WASM_B64_PREFIX)) {
      wasm[name] = new Uint8Array(Buffer.from(value.slice(STORED_WASM_B64_PREFIX.length), "base64"));
    } else {
      files[name] = value;
    }
  }
  return Object.keys(wasm).length > 0 ? { files, wasm } : { files };
}
