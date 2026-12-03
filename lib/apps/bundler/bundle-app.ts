// lib/apps/bundler/bundle-app.ts — LA APP, EMPAQUETADA: un fichero con sus
// fuentes y SÓLO lo que usa del catálogo.
//
// Motor nativo por defecto: `@openlen/bundler` (Rust + Rolldown + OXC + Tokio,
// en proceso, sin `child_process` ni `worker_threads`), con arnés de shadow-soak
// y rollback instantáneo a `esbuild-wasm` vía `OPENLEN_BUNDLER_ENGINE`
// (`rust` | `wasm` | `shadow-prefer-wasm` | `shadow-prefer-rust`).
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import type { NapiDiagnosticMessage } from "@openlen/bundler";
import {
  compilarCarpeta,
  esFuenteCompilable,
  JSX_DEV_RUNTIME,
  type Diagnostico,
} from "@/lib/apps/compilador";
import { JSX_DEV_RUNTIME_MODULE } from "@/lib/apps/design/jsx-dev-runtime";
import { catalogo, RAIZ_VENDOR, type ModoVendor } from "@/lib/apps/dependencias";
import { npmForBundle, type NpmBundleInput } from "@/lib/apps/npm/for-bundle";
import { ESM_LOCK_PATH, PACKAGE_JSON_PATH } from "@/lib/apps/npm/paths";
import { parseBareSpecifier } from "@/lib/apps/npm/specifier";
import { defaultModuleStore } from "@/lib/apps/npm/store";
import { BUNDLER_DID_NOT_ANSWER, directorioVendor } from "@/lib/apps/servir";
import { WorkerQueue } from "@/lib/apps/worker-queue";
import type { AppDeProyecto } from "@/lib/projects/types";
import { runBundlerWithShadow } from "./async-shadow";

const RUTA_DEL_HILO = path.join(
  process.cwd(),
  "lib",
  "apps",
  "bundler",
  "bundler-worker.mjs",
);
const TOPE_MS = 30_000;
const CACHE_MAX = 20;

export { BUNDLER_DID_NOT_ANSWER };

export type AppBundle =
  | {
      readonly ok: true;
      readonly js: string;
      readonly map: string | null;
      readonly bytes: number;
      readonly gzipBytes: number;
      readonly ms: number;
    }
  | { readonly ok: false; readonly errores: readonly Diagnostico[] };

export type BundlerMessage = {
  readonly entries: readonly string[];
  readonly modules: Readonly<Record<string, string>>;
  readonly virtual: Readonly<Record<string, string>>;
  readonly mocked: readonly string[];
  readonly empty: readonly string[];
  readonly catalogFiles: Readonly<Record<string, string>>;
  readonly vendorRoots: Readonly<Record<string, string>>;
  readonly minify: boolean;
  readonly nodeEnv: string;
  readonly sourcemap: boolean;
  readonly npm?: NpmBundleInput | null;
};

export interface BundlerDiagnosticWire {
  readonly file: string | null;
  readonly line: number | null;
  readonly column: number | null;
  readonly text: string;
}

export interface BundlerOutput {
  readonly outputs: Readonly<Record<string, string>>;
  readonly errors: readonly BundlerDiagnosticWire[];
  readonly ms: number;
}

interface FunctionsWorkerPayload {
  readonly kind: "functions";
  readonly entry: string;
  readonly sources: Readonly<Record<string, string>>;
  readonly importMaps: Readonly<Record<string, Readonly<Record<string, string>> | null>>;
  readonly sharedImportMap: Readonly<Record<string, string>> | null;
  readonly catalog: unknown;
  readonly vendorDir: string;
  readonly runtimeFile: string;
  readonly minify: boolean;
}

interface FunctionsBundlerOutput extends BundlerOutput {
  readonly warnings: readonly BundlerDiagnosticWire[];
}

// Lazy WASM worker queue: never allocated when running in pure `rust` mode.
let colaWasm: WorkerQueue<BundlerOutput> | null = null;
function getWasmQueue(): WorkerQueue<BundlerOutput> {
  if (!colaWasm) {
    colaWasm = new WorkerQueue<BundlerOutput>({
      workerPath: RUTA_DEL_HILO,
      resourceLimits: { maxOldGenerationSizeMb: 1024 },
    });
  }
  return colaWasm;
}

// Lightweight microtask + bounded-concurrency scheduler for native Rust builds.
// Preserves `supersedes` coalescing (so rapid canvas reloads drop stale queued
// requests from the same `lienzo:<id>`) while executing distinct projects in parallel.
function maxNativeConcurrency(): number {
  const raw = Number(process.env.OPENLEN_BUNDLER_CONCURRENCY);
  if (Number.isInteger(raw) && raw >= 1 && raw <= 32) return raw;
  return Math.max(2, Math.min(4, os.availableParallelism?.() ?? 4));
}

interface NativeTask<T> {
  readonly supersedes?: object;
  readonly execute: () => Promise<T | null>;
  readonly resolve: (value: T | null) => void;
  readonly reject: (err: unknown) => void;
}

class NativeBundlerScheduler {
  readonly #pending: NativeTask<unknown>[] = [];
  #active = 0;
  #scheduled = false;

  enqueue<T>(execute: () => Promise<T | null>, supersedes?: object): Promise<T | null> {
    return new Promise<T | null>((resolve, reject) => {
      if (supersedes) {
        for (let i = this.#pending.length - 1; i >= 0; i--) {
          if (this.#pending[i]!.supersedes !== supersedes) continue;
          this.#pending[i]!.resolve(null);
          this.#pending.splice(i, 1);
        }
      }
      this.#pending.push({
        ...(supersedes ? { supersedes } : {}),
        execute: execute as () => Promise<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      if (!this.#scheduled) {
        this.#scheduled = true;
        queueMicrotask(() => {
          this.#scheduled = false;
          this.#pump();
        });
      }
    });
  }

  #pump(): void {
    const cap = maxNativeConcurrency();
    while (this.#active < cap && this.#pending.length > 0) {
      const next = this.#pending.shift()!;
      this.#active++;
      next
        .execute()
        .then(
          (val) => next.resolve(val),
          // A native failure reaches the caller, which falls back to esbuild-wasm (async-shadow.ts).
          (err: unknown) => next.reject(err),
        )
        .finally(() => {
          this.#active--;
          this.#pump();
        });
    }
  }

  drain(): void {
    for (const item of this.#pending.splice(0)) {
      item.resolve(null);
    }
  }
}

const nativeScheduler = new NativeBundlerScheduler();
const hechos = new Map<string, AppBundle>();
const enCamino = new Map<string, Promise<AppBundle | null>>();
const marcas = new Map<string, object>();

function normalizeDiag(d: NapiDiagnosticMessage): BundlerDiagnosticWire {
  return {
    file: d.file ?? null,
    line: d.line ?? null,
    column: d.column ?? null,
    text: d.text,
  };
}

type NativeBundler = typeof import("@openlen/bundler");

// LOADED LAZILY: a static import made every importer of this module (canvas, eyes, publish, functions,
// deliverables) crash when the binding is missing, before OPENLEN_BUNDLER_ENGINE=wasm could be read.
let nativeLoad: Promise<NativeBundler | null> | null = null;
function loadNative(): Promise<NativeBundler | null> {
  nativeLoad ??= import("@openlen/bundler").then(
    (m) => m as NativeBundler,
    (err: unknown) => {
      console.error("[bundler] the native @openlen/bundler binding did not load; using esbuild-wasm", err);
      return null;
    },
  );
  return nativeLoad;
}

/** The native engine could not run this job (missing binding or an internal failure, never a timeout). */
class NativeUnavailable extends Error {}

function rustFailed(surface: string, err: unknown): null {
  const message = err instanceof Error ? err.message : String(err);
  if (/bundler_timeout/.test(message)) {
    console.warn(`[bundler] native ${surface} bundle timed out`);
    return null;
  }
  console.error(`[bundler] native ${surface} bundle failed; falling back to esbuild-wasm`, err);
  throw new NativeUnavailable(message);
}

async function runAppRust(
  m: BundlerMessage,
  timeoutMs: number,
  supersedes?: object,
): Promise<BundlerOutput | null> {
  const native = await loadNative();
  if (!native) throw new NativeUnavailable("binding not loaded");
  return nativeScheduler.enqueue(async () => {
    try {
      const out = await native.bundleAppNative({
        entries: [...m.entries],
        modules: { ...m.modules },
        virtualModules: { ...m.virtual },
        mocked: [...m.mocked],
        empty: [...m.empty],
        catalogFiles: { ...m.catalogFiles },
        vendorRoots: { ...m.vendorRoots },
        minify: m.minify,
        nodeEnv: m.nodeEnv,
        sourcemap: m.sourcemap,
        ...(m.npm
          ? {
              npm: {
                entries: { ...m.npm.entries },
                modules: { ...m.npm.modules },
                styles: { ...m.npm.styles },
                urls: { ...m.npm.urls },
              },
            }
          : {}),
        timeoutMs: Math.max(1, Math.floor(timeoutMs)),
      });
      return {
        outputs: out.outputs,
        errors: out.errors.map(normalizeDiag),
        ms: out.ms,
      };
    } catch (err) {
      return rustFailed("app", err);
    }
  }, supersedes);
}

async function runFunctionsRust(
  m: FunctionsWorkerPayload,
  timeoutMs: number,
): Promise<FunctionsBundlerOutput | null> {
  const native = await loadNative();
  if (!native) throw new NativeUnavailable("binding not loaded");
  return nativeScheduler.enqueue(async () => {
    try {
      const out = await native.bundleFunctionsNative({
        entry: m.entry,
        sources: { ...m.sources },
        importMapsJson: JSON.stringify(m.importMaps ?? {}),
        sharedImportMapJson: JSON.stringify(m.sharedImportMap ?? null),
        catalogJson: JSON.stringify(m.catalog),
        vendorDir: m.vendorDir,
        runtimeFile: m.runtimeFile,
        minify: m.minify,
        timeoutMs: Math.max(1, Math.floor(timeoutMs)),
      });
      return {
        outputs: out.outputs,
        errors: out.errors.map(normalizeDiag),
        warnings: out.warnings.map(normalizeDiag),
        ms: out.ms,
      };
    } catch (err) {
      return rustFailed("functions", err);
    }
  });
}

/** El empaquetador, tal cual: para `bundleApp`, `bundleAppTests` y `compileArtifactHtml`. */
export function runBundler(
  m: BundlerMessage,
  timeoutMs: number,
  supersedes?: object,
): Promise<BundlerOutput | null> {
  return runBundlerWithShadow({
    surface: "app",
    summary: m.entries.join(","),
    runWasm: () =>
      getWasmQueue().run(m, {
        timeoutMs,
        ...(supersedes ? { supersedes } : {}),
      }),
    runRust: () => runAppRust(m, timeoutMs, supersedes),
  });
}

/** LAS EDGE FUNCTIONS (`lib/functions/bundler/`) usan el mismo motor nativo (o shadow). */
export function runOnBundlerThread<T>(
  m: Record<string, unknown>,
  timeoutMs: number,
): Promise<T | null> {
  if (m.kind === "functions") {
    return runBundlerWithShadow({
      surface: "functions",
      summary: "functions",
      runWasm: () =>
        (getWasmQueue() as unknown as WorkerQueue<FunctionsBundlerOutput>).run(m, {
          timeoutMs,
        }),
      runRust: () =>
        runFunctionsRust(m as unknown as FunctionsWorkerPayload, timeoutMs),
    }) as Promise<T | null>;
  }
  return (getWasmQueue() as unknown as WorkerQueue<T>).run(m, { timeoutMs });
}

const NAMESPACE =
  /(?:\/__ol__\/)?\b(?:app|virtual|mock|empty|vendor):(?:(?:hoist|suite):)?(?=\/)|(?:\/__ol__\/)?\bnpm:(?=https?:)|(?:\/__ol__\/)?\bnpm-(?:style|url):|\/__ol__\//g;

export function stripNamespaces(texto: string): string {
  return texto.replace(NAMESPACE, "");
}

/** Un error del empaquetador como diagnóstico: su ruta (o `ruta`, si no trae) y su texto, sin espacios de nombres. */
export function esbuildDiagnostic(
  e: BundlerOutput["errors"][number],
  ruta: string,
): Diagnostico {
  return {
    ruta: e.file ? stripNamespaces(e.file) : ruta,
    linea: e.line,
    columna: e.column === null ? null : e.column + 1,
    mensaje: stripNamespaces(e.text),
  };
}

function aBundle(r: BundlerOutput, entrada: string): AppBundle {
  if (r.errors.length > 0) {
    return {
      ok: false,
      errores: r.errors.map((e) => esbuildDiagnostic(e, entrada)),
    };
  }
  const nombre = path.posix.basename(entrada).replace(/\.[cm]?[jt]sx?$/, ".js");
  const js = r.outputs[nombre] ?? "";
  return {
    ok: true,
    js,
    map: r.outputs[`${nombre}.map`] ?? null,
    bytes: Buffer.byteLength(js),
    gzipBytes: gzipSync(js).length,
    ms: r.ms,
  };
}

export async function bundleApp(args: {
  readonly carpeta: Readonly<Record<string, string>>;
  readonly app: AppDeProyecto;
  readonly entorno?: Readonly<Record<string, string>>;
  readonly modo: ModoVendor;
  readonly timeoutMs?: number;
  readonly supersedes?: string;
}): Promise<AppBundle | null> {
  const { app, modo, supersedes } = args;
  const compilada = compilarCarpeta({
    carpeta: args.carpeta,
    catalogo: app.catalogo,
    ...(args.entorno ? { entorno: args.entorno } : {}),
    ...(modo === "desarrollo" ? { development: true } : {}),
  });
  if (compilada.errores.length > 0) return { ok: false, errores: compilada.errores };
  if (!Object.hasOwn(compilada.ficheros, app.entrada)) {
    return {
      ok: false,
      errores: [
        {
          ruta: app.entrada,
          linea: null,
          columna: null,
          mensaje: "the app's entry module does not exist",
        },
      ],
    };
  }
  const npm = await npmForBundle(
    args.carpeta,
    app,
    modo === "produccion" ? "production" : "development",
    { store: defaultModuleStore(), fetch },
  );
  if (!npm.ok) return { ok: false, errores: npm.errores };
  const servedByEsm = new Set(npm.npm?.servedByEsm ?? []);
  const modules = Object.fromEntries(
    Object.entries(compilada.ficheros).filter(
      ([r]) =>
        r !== PACKAGE_JSON_PATH &&
        r !== ESM_LOCK_PATH &&
        (esFuenteCompilable(r, true) || r.endsWith(".json")),
    ),
  );
  const engineKey = process.env.OPENLEN_BUNDLER_ENGINE?.trim().toLowerCase() || "rust";
  const clave = createHash("sha256")
    .update(
      JSON.stringify([
        engineKey,
        modo,
        app.catalogo,
        app.entrada,
        Object.entries(modules).sort(([a], [b]) => a.localeCompare(b)),
        npm.key,
      ]),
    )
    .digest("hex");
  const hecho = hechos.get(clave);
  if (hecho) return hecho;
  const claveEnCamino = supersedes ? `${clave}|${supersedes}` : clave;
  const ya = enCamino.get(clave) ?? enCamino.get(claveEnCamino);
  if (ya) return ya;
  let marca: object | undefined;
  if (supersedes) {
    marca = marcas.get(supersedes);
    if (!marca) marcas.set(supersedes, (marca = {}));
  }
  const raiz = `${RAIZ_VENDOR}/${app.catalogo}/`;
  const promesa = runBundler(
    {
      entries: [app.entrada],
      modules,
      virtual: modo === "desarrollo" ? { [JSX_DEV_RUNTIME]: JSX_DEV_RUNTIME_MODULE } : {},
      mocked: [],
      empty: [],
      catalogFiles: Object.fromEntries(
        (catalogo(app.catalogo)?.dependencias ?? [])
          .filter((d) => !servedByEsm.has(parseBareSpecifier(d.especificador)?.name ?? ""))
          .map((d) => [d.especificador, raiz + d.fichero]),
      ),
      vendorRoots: { [raiz]: path.join(directorioVendor(), app.catalogo, modo) },
      minify: modo === "produccion",
      nodeEnv: modo === "produccion" ? "production" : "development",
      sourcemap: modo === "desarrollo",
      npm: npm.npm,
    },
    args.timeoutMs ?? TOPE_MS,
    marca,
  ).then((r) => {
    enCamino.delete(claveEnCamino);
    if (!r) return null;
    const bundle = aBundle(r, app.entrada);
    hechos.set(clave, bundle);
    if (hechos.size > CACHE_MAX) hechos.delete(hechos.keys().next().value!);
    return bundle;
  });
  enCamino.set(claveEnCamino, promesa);
  return promesa;
}

/** Para las pruebas y el apagado. */
export function stopBundlerWorker(): void {
  nativeScheduler.drain();
  colaWasm?.stop();
}

/** NUNCA se llama: está para el trazador del standalone (como `toolchainForTracing`). */
export const bundlerForTracing = () =>
  Promise.all([import("@openlen/bundler"), import("esbuild-wasm/lib/browser.js")]);
