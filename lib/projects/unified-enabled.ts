// Feature gate for Unified Project (Bloque 1, spec local docs/superpowers/specs/2026-12-11-proyecto-unificado-design.md).
// Opt-in during rollout (`OPENLEN_UNIFIED_PROJECT=1`): when unset or != "1",
// Página and App keep their separate prompts, manuals, tools, and home picker so
// existing golden tests, len-replay:gate scenes, and len-bench baselines stay untouched.
export function unifiedProjectEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env.OPENLEN_UNIFIED_PROJECT === "1";
}
