// scripts/len-vs-opus.ts — the $0 tools of plans/len-vs-opus, over two columns of `bench:len` runs. No model.
//
//   npm run bench:len:vs-opus -- diagnostico --a=<carpetas A, por comas> --b=<carpetas B> [--out=<fichero.md>]
//   npm run bench:len:vs-opus -- hoja --a=<carpetas A, por comas> --b=<carpetas B> --out=<carpeta> [--seed=<n>]
//   npm run bench:len:vs-opus -- puntuar-hoja --out=<carpeta de la hoja> --respuestas=<respuestas.json>
import fs from "node:fs";
import path from "node:path";

import { buildBlindSheet, scoreBlindSheet, type SheetAnswer, type SheetKey } from "@/lib/len-bench/blind-sheet";
import { cargarEncargos } from "@/lib/len-bench/casos/cargar";
import { diagnose, renderDiagnosis } from "@/lib/len-bench/diagnosis";
import { allRuns } from "@/lib/len-bench/table";

/** `--a=dir1,dir2`: an arm may span several folders (`bench:len` runs one game per folder). */
function runsOf(dirs: string) {
  const all = dirs.split(",").filter(Boolean).flatMap((dir) => allRuns(dir).map((r) => ({ ...r, dir })));
  const seen = new Set<string>();
  for (const r of all) {
    const k = `${r.caseId}#${r.run}`;
    if (seen.has(k)) throw new Error(`${r.caseId} #${r.run} está en dos carpetas del mismo brazo`);
    seen.add(k);
  }
  return all;
}

function arg(n: string): string | undefined {
  const a = process.argv.find((x) => x.startsWith(`${n}=`));
  return a?.slice(n.length + 1);
}

function need(n: string): string {
  const v = arg(n);
  if (!v) throw new Error(`falta ${n}=…`);
  return v;
}

/** Which game each synthetic case belongs to, for the report. */
async function gamesOfCases(): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  for (const game of ["dev", "hard", "agente", "resultados"] as const) {
    for (const e of await cargarEncargos(game)) m.set(e.id, game);
  }
  return m;
}

async function main(): Promise<void> {
  const cmd = process.argv[2];
  if (cmd === "diagnostico") {
    const a = need("--a");
    const b = need("--b");
    const report = renderDiagnosis(diagnose(runsOf(a), runsOf(b), await gamesOfCases()), { a, b });
    const out = arg("--out");
    if (out) {
      fs.writeFileSync(out, report);
      console.log(`diagnóstico → ${out}`);
    } else console.log(report);
    return;
  }
  if (cmd === "hoja") {
    const a = need("--a");
    const b = need("--b");
    const out = need("--out");
    const seed = arg("--seed") ? Number(arg("--seed")) : Math.floor(Math.random() * 2 ** 31);
    const r = buildBlindSheet({ a: runsOf(a), b: runsOf(b), outDir: out, seed });
    console.log(`hoja → ${path.join(out, "index.html")} · ${r.pairs.length} pares · semilla ${seed}`);
    if (r.skipped.length) console.log(`sin capturas de los dos brazos (fuera de la hoja): ${r.skipped.join(", ")}`);
    console.log(`la clave está en ${path.join(out, "clave.json")}: no la abras antes de marcar`);
    return;
  }
  if (cmd === "puntuar-hoja") {
    const out = need("--out");
    const key = JSON.parse(fs.readFileSync(path.join(out, "clave.json"), "utf8")) as SheetKey;
    const answers = JSON.parse(fs.readFileSync(need("--respuestas"), "utf8")) as Record<string, SheetAnswer>;
    console.log(scoreBlindSheet(answers, key));
    return;
  }
  throw new Error("uso: diagnostico | hoja | puntuar-hoja (ver la cabecera del script)");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
