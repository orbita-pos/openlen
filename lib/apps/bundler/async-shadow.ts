// Async shadow-soak harness for the WASM -> Rust bundler migration.
//
// Controlled via `OPENLEN_BUNDLER_ENGINE`:
//   - "rust":               only run `@openlen/bundler` (zero worker_threads, zero WASM)
//   - "wasm":               only run legacy `esbuild-wasm` worker
//   - "shadow-prefer-wasm": run both, log structural/error divergences, return WASM (safe soak)
//   - "shadow-prefer-rust": run both, log divergences, return Rust (falls back to WASM if Rust returns null)

export type BundlerEngineMode =
  | "rust"
  | "wasm"
  | "shadow-prefer-wasm"
  | "shadow-prefer-rust";

export interface BundlerShadowDivergence {
  readonly surface: "app" | "functions";
  readonly summary: string;
  readonly reason: string;
  readonly wasmMs: number;
  readonly rustMs: number;
  readonly wasmErrors: number;
  readonly rustErrors: number;
  readonly wasmFiles: readonly string[];
  readonly rustFiles: readonly string[];
}

export interface ComparableBundleResult {
  readonly outputs: Readonly<Record<string, string>>;
  readonly errors: readonly { readonly text: string }[];
  readonly warnings?: readonly { readonly text: string }[];
}

const DEFAULT_ENGINE_MODE: BundlerEngineMode = "rust";

export function resolveBundlerEngineMode(
  fallback: BundlerEngineMode = DEFAULT_ENGINE_MODE,
): BundlerEngineMode {
  const raw = process.env.OPENLEN_BUNDLER_ENGINE?.trim().toLowerCase();
  if (
    raw === "rust" ||
    raw === "wasm" ||
    raw === "shadow-prefer-wasm" ||
    raw === "shadow-prefer-rust"
  ) {
    return raw;
  }
  return fallback;
}

let customLogger: ((record: BundlerShadowDivergence) => void) | null = null;

export function setBundlerShadowLogger(
  logger: ((record: BundlerShadowDivergence) => void) | null,
): void {
  customLogger = logger;
}

function emitDivergence(record: BundlerShadowDivergence): void {
  if (customLogger) {
    customLogger(record);
    return;
  }
  // eslint-disable-next-line no-console
  console.warn("[bundler-shadow] divergence " + JSON.stringify(record));
}

function outputShapeKeys(
  outputs: Readonly<Record<string, string>>,
  surface: "app" | "functions",
): string[] {
  return Object.keys(outputs)
    .filter((k) =>
      // Functions with `splitting: true` emit hash-named `chunks/...`; compare
      // deterministic entry/map filenames so hash naming differences don't false-positive.
      surface === "functions" ? !k.startsWith("chunks/") : true,
    )
    .sort();
}

export async function runBundlerWithShadow<T extends ComparableBundleResult>(args: {
  readonly surface: "app" | "functions";
  readonly summary: string;
  readonly runWasm: () => Promise<T | null>;
  readonly runRust: () => Promise<T | null>;
  readonly fallbackMode?: BundlerEngineMode;
}): Promise<T | null> {
  const mode = resolveBundlerEngineMode(args.fallbackMode);
  // A Rust run that THROWS could not run at all (missing binding, internal failure): WASM answers instead.
  // One that returns null timed out: running WASM after it would only double the wait.
  if (mode === "rust") return args.runRust().catch(() => args.runWasm());
  if (mode === "wasm") return args.runWasm();

  const tWasm = performance.now();
  const tRust = performance.now();
  const [wasmRes, rustRes] = await Promise.all([
    args
      .runWasm()
      .then((v) => ({ v, ms: Math.round(performance.now() - tWasm) }))
      .catch(() => ({ v: null, ms: Math.round(performance.now() - tWasm) })),
    args
      .runRust()
      .then((v) => ({ v, ms: Math.round(performance.now() - tRust) }))
      .catch(() => ({ v: null, ms: Math.round(performance.now() - tRust) })),
  ]);

  const w = wasmRes.v;
  const r = rustRes.v;
  let reason: string | null = null;
  if ((w === null) !== (r === null)) {
    reason = `null_mismatch(wasm=${w === null},rust=${r === null})`;
  } else if (w && r) {
    const wOk = w.errors.length === 0;
    const rOk = r.errors.length === 0;
    if (wOk !== rOk) {
      reason = `status_mismatch(wasmOk=${wOk},rustOk=${rOk})`;
    } else if (wOk && rOk) {
      const wKeys = outputShapeKeys(w.outputs, args.surface);
      const rKeys = outputShapeKeys(r.outputs, args.surface);
      if (wKeys.join(",") !== rKeys.join(",")) {
        reason = `output_keys_mismatch(wasm=[${wKeys.join(",")}],rust=[${rKeys.join(",")}])`;
      }
    }
  }

  if (reason) {
    emitDivergence({
      surface: args.surface,
      summary: args.summary,
      reason,
      wasmMs: wasmRes.ms,
      rustMs: rustRes.ms,
      wasmErrors: w?.errors.length ?? -1,
      rustErrors: r?.errors.length ?? -1,
      wasmFiles: w ? Object.keys(w.outputs).sort() : [],
      rustFiles: r ? Object.keys(r.outputs).sort() : [],
    });
  }

  if (mode === "shadow-prefer-rust") {
    return r ?? w;
  }
  return w;
}
