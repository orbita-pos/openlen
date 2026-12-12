// Feature gate for Multi-language & E2B Build (Bloque 2, spec local docs/superpowers/specs/2026-12-11-multilenguaje-y-build-e2b-design.md).
// Enabled by default (`!== "0"`) whenever `OPENLEN_UNIFIED_PROJECT` is enabled; set
// `OPENLEN_MULTI_LANG=0` as an instant kill switch.
import { unifiedProjectEnabled } from "./unified-enabled";

export function multiLangEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return unifiedProjectEnabled(env) && env.OPENLEN_MULTI_LANG !== "0";
}
