// Whether the real terminal is on, and with what (spec local 2026-10-21-real-terminal-e2b, §8–§9).
// Off by the switch (`OPENLEN_SANDBOX=0`), without a key, or with Len's terminal itself off: then
// every turn uses today's terminal and nothing says so, because it is off on purpose.

import { terminalEncendida } from "@/lib/agent/terminal/declaracion";

/** The E2B template the boxes start from (infra/e2b/openlen-terminal). A new template is a new name. */
// v3 (spec local 2026-10-26-len-skills): LibreOffice and the office Python packages.
// v4 (spec local 2026-10-27-len-pdf-skill): qpdf, tesseract, CJK fonts and the PDF Python packages.
// v5 (spec local 2026-10-28): 50 MB binaries and bridged `gh`.
// v6 (spec local 2026-12-11-multilenguaje-y-build-e2b-design): build-essential, pnpm, Rust (+ wasm32-unknown-unknown + wasm-pack), Go, pytest, and build-cache exclusions in openlen-manifest.
export const SANDBOX_TEMPLATE = "openlen-terminal-v6";

/** OpenLen's daily cap on all E2B spend, in dollars, unless the box sets another. */
export const DEFAULT_SANDBOX_DAILY_USD = 5;
/** The Free plan's own daily cap inside that one (18/12/2026): Free owners never take the whole day's box from
 *  paying ones. */
export const DEFAULT_SANDBOX_FREE_DAILY_USD = 2;

export interface SandboxConfig {
  readonly apiKey: string;
  readonly template: string;
  readonly dailyUsd: number;
  /** What Free owners' boxes may spend in a day (`OPENLEN_SANDBOX_FREE_DAILY_USD`), within `dailyUsd`. */
  readonly freeDailyUsd: number;
}

function dollars(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw !== undefined && Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function sandboxConfig(env: Readonly<Record<string, string | undefined>> = process.env): SandboxConfig | null {
  if (env.OPENLEN_SANDBOX === "0" || !terminalEncendida(env)) return null;
  const apiKey = env.E2B_API_KEY?.trim();
  if (!apiKey) return null;
  const dailyUsd = dollars(env.OPENLEN_SANDBOX_DAILY_USD, DEFAULT_SANDBOX_DAILY_USD);
  const freeDailyUsd = dollars(env.OPENLEN_SANDBOX_FREE_DAILY_USD, DEFAULT_SANDBOX_FREE_DAILY_USD);
  const template = env.OPENLEN_SANDBOX_TEMPLATE?.trim() || SANDBOX_TEMPLATE;
  return { apiKey, template, dailyUsd, freeDailyUsd };
}

/** Whether the turns of the project's owner `userId` get the box (as terminalForTurn decides, ./choose.ts):
 *  whenever the box is on, on every plan (Jesús, 18/12/2026: «dejemos E2B para todos»; it is charged per second
 *  to the owner's credits, Free ones included). From 05/11 until then only a paid plan or
 *  `OPENLEN_SANDBOX_ONLY_USERS` got it (spec local 2026-11-05-modo-juego-design, §11). What Len is told about
 *  its terminal —bash's description, the manual— follows this. Without a person (scripts, Len-Bench, the MCP
 *  docs), nobody. */
export function realTerminalFor(
  userId: string | null | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return sandboxConfig(env) !== null && typeof userId === "string";
}
