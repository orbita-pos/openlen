// lib/len-bench/diagnosis.ts — LEN VS OPUS, CASE BY CASE (plans/len-vs-opus §5).
//
// The table says how often each arm finished; this says WHERE they parted. Same harness, only the model changes, so
// a case where the two arms end differently points at one place to look. It reads two columns of runs (A and B),
// sorts every case into a class and, for each case that is not a tie, puts side by side what the graders said and
// what each arm did (`trayectoria`, trajectory.ts). It does not diagnose: a person (or the session) reads each case
// and writes cause and fix under it — a failure is diagnosed before it is filed (rule of 12/11).
import { DEL_ARNES } from "./puntuar";
import type { RunOfColumn } from "./table";
import type { ResultadoDeCorrida } from "./tipos";
import type { TrajectoryStep } from "./trajectory";

/** A grader that crashed is the bench's failure, not Len's (conductor: «EL GRADER REVENTÓ»). */
const GRADER_CRASH = "EL GRADER REVENTÓ";

export type CaseClass =
  /** B finished more often than A. */
  | "b_better"
  /** A finished more often than B. */
  | "a_better"
  /** Neither finished in any run. */
  | "both_fail"
  /** Both finished every run, and A took ≥ 1.5× B's calls. */
  | "a_slower"
  /** Both finished every run, and B took ≥ 1.5× A's calls. */
  | "b_slower"
  /** Same result. */
  | "tie"
  /** Some run of either arm was the bench's (harness outcome or a crashed grader): read it before trusting it. */
  | "bench";

export const CLASS_TITLE: Readonly<Record<CaseClass, string>> = {
  b_better: "B termina más que A",
  a_better: "A termina más que B",
  both_fail: "Los dos fallan",
  a_slower: "Los dos terminan; A con muchas más llamadas",
  b_slower: "Los dos terminan; B con muchas más llamadas",
  tie: "Empate",
  bench: "Hay corridas del banco (arnés o calificador reventado)",
};

const CLASS_ORDER: readonly CaseClass[] = ["bench", "b_better", "both_fail", "a_better", "a_slower", "b_slower", "tie"];

/** A run finished: Len's outcome and every voting grader passed. */
export function finished(r: ResultadoDeCorrida): boolean {
  return r.desenlace === "completa" && r.graders.filter((g) => g.puntua).every((g) => g.paso);
}

export function isBenchRun(r: ResultadoDeCorrida): boolean {
  return DEL_ARNES.has(r.desenlace) || r.graders.some((g) => g.explicacion.startsWith(GRADER_CRASH));
}

export interface ArmOfCase {
  readonly runs: readonly ResultadoDeCorrida[];
  readonly finished: number;
  readonly meanCalls: number;
  readonly meanUsd: number;
  readonly meanSeconds: number;
}

export interface CaseDiagnosis {
  readonly caseId: string;
  readonly game?: string;
  readonly cls: CaseClass;
  readonly a: ArmOfCase;
  readonly b: ArmOfCase;
}

const mean = (xs: readonly number[]): number => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

function armOf(runs: readonly ResultadoDeCorrida[]): ArmOfCase {
  return {
    runs,
    finished: runs.filter(finished).length,
    meanCalls: mean(runs.map((r) => r.pasos ?? 0)),
    meanUsd: mean(runs.map((r) => r.usd)),
    meanSeconds: mean(runs.map((r) => r.segundos)),
  };
}

export function classify(a: ArmOfCase, b: ArmOfCase): CaseClass {
  if ([...a.runs, ...b.runs].some(isBenchRun)) return "bench";
  const ra = a.runs.length ? a.finished / a.runs.length : 0;
  const rb = b.runs.length ? b.finished / b.runs.length : 0;
  if (rb > ra) return "b_better";
  if (ra > rb) return "a_better";
  if (ra === 0) return "both_fail";
  if (ra === 1 && a.meanCalls >= 1.5 * b.meanCalls && a.meanCalls > 0) return "a_slower";
  if (ra === 1 && b.meanCalls >= 1.5 * a.meanCalls && b.meanCalls > 0) return "b_slower";
  return "tie";
}

/** Every case present in BOTH columns (a case one arm never ran cannot be compared, and is listed apart). */
export function diagnose(
  a: readonly RunOfColumn[],
  b: readonly RunOfColumn[],
  gameOf: ReadonlyMap<string, string> = new Map(),
): { readonly cases: CaseDiagnosis[]; readonly onlyA: string[]; readonly onlyB: string[] } {
  const group = (runs: readonly RunOfColumn[]) => {
    const m = new Map<string, ResultadoDeCorrida[]>();
    for (const r of runs) (m.get(r.caseId) ?? m.set(r.caseId, []).get(r.caseId)!).push(r.result);
    return m;
  };
  const ga = group(a);
  const gb = group(b);
  const cases: CaseDiagnosis[] = [];
  for (const [caseId, runsA] of ga) {
    const runsB = gb.get(caseId);
    if (!runsB) continue;
    const armA = armOf(runsA);
    const armB = armOf(runsB);
    const game = gameOf.get(caseId);
    cases.push({ caseId, ...(game ? { game } : {}), cls: classify(armA, armB), a: armA, b: armB });
  }
  cases.sort((x, y) => CLASS_ORDER.indexOf(x.cls) - CLASS_ORDER.indexOf(y.cls) || (x.caseId < y.caseId ? -1 : 1));
  return { cases, onlyA: [...ga.keys()].filter((k) => !gb.has(k)), onlyB: [...gb.keys()].filter((k) => !ga.has(k)) };
}

// ─── The report ────────────────────────────────────────────────────────────────────────────────────────────────

const esc = (s: string): string => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

function stepLine(s: TrajectoryStep, i: number): string {
  const mark = s.ok === false ? "✗" : s.ok === true ? "✓" : "·";
  return `${String(i + 1).padStart(2)}. ${mark} ${s.tool} ${s.args}${s.note ? `\n      → ${s.note}` : ""}`;
}

/** The run to show for an arm: its first failing run when it has one (that is what to diagnose), else its first. */
function shownRun(arm: ArmOfCase): ResultadoDeCorrida | undefined {
  return arm.runs.find((r) => !finished(r)) ?? arm.runs[0];
}

function lastLenText(r: ResultadoDeCorrida | undefined): string {
  const t = [...(r?.conversacion ?? [])].reverse().find((x) => x.quien === "len")?.texto ?? "";
  return t.length > 400 ? `${t.slice(0, 399)}…` : t;
}

function caseSection(c: CaseDiagnosis): string {
  const out: string[] = [];
  out.push(`### ${c.caseId}${c.game ? ` · ${c.game}` : ""} — ${CLASS_TITLE[c.cls]}`, "");
  out.push("| | A | B |", "|---|---|---|");
  out.push(`| Terminadas | ${c.a.finished}/${c.a.runs.length} | ${c.b.finished}/${c.b.runs.length} |`);
  out.push(`| Llamadas (media) | ${c.a.meanCalls.toFixed(1)} | ${c.b.meanCalls.toFixed(1)} |`);
  out.push(`| Coste (media) | $${c.a.meanUsd.toFixed(3)} | $${c.b.meanUsd.toFixed(3)} |`);
  out.push(`| Segundos (media) | ${c.a.meanSeconds.toFixed(0)} | ${c.b.meanSeconds.toFixed(0)} |`);
  // Graders whose pass count differs between the arms, or that failed anywhere.
  const names = [...new Set([...c.a.runs, ...c.b.runs].flatMap((r) => r.graders.map((g) => g.nombre)))];
  for (const name of names) {
    const count = (arm: ArmOfCase) => {
      const gs = arm.runs.map((r) => r.graders.find((g) => g.nombre === name)).filter((g) => g !== undefined);
      return { pass: gs.filter((g) => g.paso).length, of: gs.length, failure: gs.find((g) => !g.paso)?.explicacion };
    };
    const ca = count(c.a);
    const cb = count(c.b);
    if (ca.pass === ca.of && cb.pass === cb.of) continue;
    out.push(`| ✱ ${esc(name)} | ${ca.pass}/${ca.of}${ca.failure ? ` — ${esc(ca.failure).slice(0, 160)}` : ""} | ${cb.pass}/${cb.of}${cb.failure ? ` — ${esc(cb.failure).slice(0, 160)}` : ""} |`);
  }
  for (const [label, arm] of [["A", c.a], ["B", c.b]] as const) {
    const r = shownRun(arm);
    if (!r) continue;
    const which = finished(r) ? "una corrida que terminó" : `una corrida que NO terminó (${r.desenlace}${r.error ? `: ${r.error.slice(0, 160)}` : ""})`;
    out.push("", `**${label}**, ${which} — ${r.pasos ?? "?"} llamadas, Edit✗ ${r.editFallidos ?? "?"}, publish✗ ${r.publishRechazados ?? "?"}:`);
    out.push("", "```", ...(r.trayectoria?.length ? r.trayectoria.map(stepLine) : ["(sin trayectoria: corrida de antes del 03/12 o que no llegó a calificarse)"]), "```");
    const said = lastLenText(r);
    if (said) out.push("", `> Lo último que dijo: ${esc(said)}`);
  }
  out.push("", "**Diagnóstico** (modelo · arnés · caso o calificador · gusto): _pendiente_", "", "**Arreglo**: _pendiente_", "");
  return out.join("\n");
}

export function renderDiagnosis(
  d: ReturnType<typeof diagnose>,
  o: { readonly a: string; readonly b: string },
): string {
  const out: string[] = [`# Len vs Opus — diagnóstico por caso`, "", `A = \`${o.a}\` · B = \`${o.b}\``, ""];
  out.push("| Clase | Casos |", "|---|---|");
  for (const cls of CLASS_ORDER) {
    const n = d.cases.filter((c) => c.cls === cls).length;
    if (n) out.push(`| ${CLASS_TITLE[cls]} | ${n} |`);
  }
  if (d.onlyA.length || d.onlyB.length) out.push("", `Sólo en A: ${d.onlyA.join(", ") || "—"} · sólo en B: ${d.onlyB.join(", ") || "—"}`);
  out.push("", "Clave de la trayectoria: ✓ la herramienta contestó ok · ✗ contestó con error (→ por qué) · · sin `ok`.", "");
  const toRead = d.cases.filter((c) => c.cls !== "tie");
  out.push(`## Casos que leer (${toRead.length})`, "");
  for (const c of toRead) out.push(caseSection(c));
  const ties = d.cases.filter((c) => c.cls === "tie").map((c) => c.caseId);
  if (ties.length) out.push(`## Empates (${ties.length})`, "", ties.join(", "), "");
  return out.join("\n");
}
