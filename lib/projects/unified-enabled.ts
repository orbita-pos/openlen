// Feature gate for Unified Project (Bloque 1, spec local docs/superpowers/specs/2026-12-11-proyecto-unificado-design.md).
// Enabled by default (`!== "0"`); set `OPENLEN_UNIFIED_PROJECT=0` as an instant kill switch
// to restore the legacy separate Página / App flows.
export function unifiedProjectEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env.OPENLEN_UNIFIED_PROJECT !== "0";
}
