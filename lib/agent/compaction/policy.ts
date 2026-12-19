// CUÁNDO COMPACTAR, con la fórmula del arnés de DeepSeek
// (`packages/compaction/compaction-basic/src/config.ts` @ 5badb15, MIT):
// umbral = floor(min(W × 0,8, W − O − 65.536)) y cola literal = 16 % de (W − O).
// W es la ventana EFECTIVA de Len —la decide el coste, no el modelo: ver §2 de
// plans/len-agente-2026/INVESTIGACION-2-5-AL-LIMITE.md—. Una política imposible
// falla al cargar, como allí: mejor un error en el arranque que un turno raro.
export interface CompactionPolicyInput {
  readonly windowTokens: number;
  readonly maxOutputTokens: number;
  readonly thresholdRatio?: number;
  readonly headroomTokens?: number;
  readonly retainRatio?: number;
}

export interface CompactionPolicy {
  readonly thresholdTokens: number;
  readonly retainTokens: number;
}

export function resolveCompaction(input: CompactionPolicyInput): CompactionPolicy {
  const ratio = input.thresholdRatio ?? 0.8;
  const headroom = input.headroomTokens ?? 65_536;
  const retain = input.retainRatio ?? 0.16;
  const usable = input.windowTokens - input.maxOutputTokens;
  const thresholdTokens = Math.floor(Math.min(input.windowTokens * ratio, usable - headroom));
  const retainTokens = Math.floor(usable * retain);
  if (thresholdTokens <= 0 || retainTokens >= thresholdTokens) {
    throw new Error(
      `compaction policy: threshold ${thresholdTokens} and retain ${retainTokens} don't fit window ${input.windowTokens} with output ${input.maxOutputTokens}`,
    );
  }
  return { thresholdTokens, retainTokens };
}

// The window of Len mini: the 200k that Claude Code's own compaction threshold is
// worked out for. Len itself keeps the 1M window above.
export const MINI_WINDOW_TOKENS = 200_000;

// WHEN TO COMPACT, as Claude Code does for a 200k window:
// threshold = window - min(output, 20,000) - 13,000. That formula is Claude Code's.
// On 2026-12-18 its 2.1.3xx binary could not be re-read for the numbers (only its
// strings are visible, e.g. "effectiveWindow="), so the 20,000 and the 13,000 are
// the values already known, not re-measured.
// The literal tail keeps DeepSeek's 16 % of (window - output) because Len's
// compaction IS DeepSeek's (summary + a literal tail); Claude Code keeps no literal
// tail, so it has no number to give here.
// Why not `resolveCompaction` on 200k: its headroom is a fixed 65,536, a third of
// the window, so the threshold lands at 101,696 with 32,768 of output (68,928 with
// 65,536). Claude Code reserves at most 33,000 (20,000 + 13,000), which leaves
// 167,000, and Len's first call already weighs 27-36k before the conversation adds
// anything, so long turns would compact far sooner than Claude Code's own do.
// A policy that cannot fit fails on load, with the same error as `resolveCompaction`.
export function claudeCodeCompaction(input: {
  readonly windowTokens: number;
  readonly maxOutputTokens: number;
}): CompactionPolicy {
  const reservedForOutput = Math.min(input.maxOutputTokens, 20_000);
  const usable = input.windowTokens - input.maxOutputTokens;
  const thresholdTokens = input.windowTokens - reservedForOutput - 13_000;
  const retainTokens = Math.floor(usable * 0.16);
  if (usable <= 0 || thresholdTokens <= 0 || retainTokens >= thresholdTokens) {
    throw new Error(
      `compaction policy: threshold ${thresholdTokens} and retain ${retainTokens} don't fit window ${input.windowTokens} with output ${input.maxOutputTokens}`,
    );
  }
  return { thresholdTokens, retainTokens };
}
