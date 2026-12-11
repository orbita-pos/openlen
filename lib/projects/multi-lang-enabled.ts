// Feature gate for Multi-language & E2B Build (Bloque 2, spec local docs/superpowers/specs/2026-12-11-multilenguaje-y-build-e2b-design.md).
// Requires `OPENLEN_UNIFIED_PROJECT=1` (Bloque 1) and `OPENLEN_MULTI_LANG=1`.
// When unset or != "1", Bloque 1 and legacy behavior remain byte-for-byte unchanged.
import { unifiedProjectEnabled } from "./unified-enabled";

export function multiLangEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return unifiedProjectEnabled(env) && env.OPENLEN_MULTI_LANG === "1";
}
