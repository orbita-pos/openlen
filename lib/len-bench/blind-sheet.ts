// lib/len-bench/blind-sheet.ts — THE BLIND SHEET (plans/len-vs-opus §6): which final page is better, A or B,
// without knowing which is which. The graders cannot judge beauty; a person can.
//
// For each case both columns ran, the screenshots of each arm's FIRST run (desktop and mobile, lib/len-bench/
// capturas.ts) are copied under neutral names, the two sides are put in a seeded random order, and a local page
// asks «1 mejor / 2 mejor / igual» and «¿cumple lo pedido?» for each side. The answers stay in the browser and are
// exported as JSON. The key (which side was which arm) is written next to the page in a file the page never loads.
import fs from "node:fs";
import path from "node:path";

import type { RunOfColumn } from "./table";
import type { ResultadoDeCorrida } from "./tipos";

export const VIEWS = ["escritorio", "movil"] as const;

export type Arm = "A" | "B";

export interface SheetPair {
  /** Position in the sheet, from 1. */
  readonly n: number;
  readonly caseId: string;
  /** What the owner asked first: what «cumple lo pedido» is judged against. */
  readonly ask: string;
}

export interface SheetKey {
  readonly seed: number;
  /** n → which arm is side 1 and side 2. */
  readonly sides: Readonly<Record<string, { readonly "1": Arm; readonly "2": Arm; readonly caseId: string }>>;
}

export interface SheetAnswer {
  readonly better?: "1" | "2" | "igual";
  readonly meets1?: boolean;
  readonly meets2?: boolean;
  readonly note?: string;
}

/** A small seeded generator (mulberry32): the same seed gives the same sheet, so it can be rebuilt. */
export function seeded(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = t;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function capturesOf(dir: string, r: ResultadoDeCorrida | undefined): Record<string, string> | null {
  if (!r?.sub) return null;
  const out: Record<string, string> = {};
  for (const v of VIEWS) {
    const f = path.join(dir, "capturas", `${r.sub}-${v}.webp`);
    if (!fs.existsSync(f)) return null;
    out[v] = f;
  }
  return out;
}

export type RunInFolder = RunOfColumn & { readonly dir: string };

const firstRun = (runs: readonly RunInFolder[], caseId: string) => runs.find((r) => r.caseId === caseId && r.run === 1);

/** Builds the sheet in `outDir`: `index.html`, `img/`, and `clave.json` (the key; do not open it before marking). */
export function buildBlindSheet(o: {
  /** Each arm's runs with the folder each came from (an arm may span several `bench:len` folders, one per game). */
  readonly a: readonly RunInFolder[];
  readonly b: readonly RunInFolder[];
  readonly outDir: string;
  readonly seed: number;
}): { readonly pairs: SheetPair[]; readonly key: SheetKey; readonly skipped: string[] } {
  const rand = seeded(o.seed);
  const ids = [...new Set(o.a.map((r) => r.caseId))].filter((id) => o.b.some((r) => r.caseId === id)).sort();
  // Seeded Fisher–Yates: the order of the cases says nothing either.
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  fs.mkdirSync(path.join(o.outDir, "img"), { recursive: true });
  const pairs: SheetPair[] = [];
  const sides: Record<string, { "1": Arm; "2": Arm; caseId: string }> = {};
  const skipped: string[] = [];
  for (const caseId of ids) {
    const fa = firstRun(o.a, caseId);
    const fb = firstRun(o.b, caseId);
    const ra = fa?.result;
    const ca = fa ? capturesOf(fa.dir, fa.result) : null;
    const cb = fb ? capturesOf(fb.dir, fb.result) : null;
    if (!ca || !cb) {
      skipped.push(caseId);
      continue;
    }
    const n = pairs.length + 1;
    const first: Arm = rand() < 0.5 ? "A" : "B";
    const side = { "1": first, "2": (first === "A" ? "B" : "A") as Arm };
    for (const s of ["1", "2"] as const) {
      const src = side[s] === "A" ? ca : cb;
      for (const v of VIEWS) fs.copyFileSync(src[v]!, path.join(o.outDir, "img", `${n}-${s}-${v}.webp`));
    }
    const ask = (ra?.conversacion ?? []).find((x) => x.quien === "dueno")?.texto ?? "";
    pairs.push({ n, caseId, ask });
    sides[String(n)] = { ...side, caseId };
  }
  const key: SheetKey = { seed: o.seed, sides };
  fs.writeFileSync(path.join(o.outDir, "clave.json"), JSON.stringify(key, null, 2));
  fs.writeFileSync(path.join(o.outDir, "index.html"), sheetHtml(pairs, o.seed));
  return { pairs, key, skipped };
}

const html = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function sheetHtml(pairs: readonly SheetPair[], seed: number): string {
  const items = pairs
    .map(
      (p) => `<section data-n="${p.n}">
  <h2>${p.n} / ${pairs.length}</h2>
  <p class="ask"><b>Lo que pidió el dueño:</b> ${html(p.ask)}</p>
  <div class="sides">${(["1", "2"] as const)
    .map(
      (s) => `<figure><figcaption>Página ${s}</figcaption>
      <div class="views"><img loading="lazy" src="img/${p.n}-${s}-escritorio.webp" alt="Página ${s}, escritorio"><img loading="lazy" class="m" src="img/${p.n}-${s}-movil.webp" alt="Página ${s}, móvil"></div>
      <label><input type="checkbox" name="meets${s}"> cumple lo pedido</label></figure>`,
    )
    .join("")}</div>
  <div class="pick"><label><input type="radio" name="better-${p.n}" value="1"> 1 es mejor</label>
  <label><input type="radio" name="better-${p.n}" value="igual"> igual</label>
  <label><input type="radio" name="better-${p.n}" value="2"> 2 es mejor</label>
  <input class="note" type="text" placeholder="nota (opcional)"></div>
</section>`,
    )
    .join("\n");
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>Hoja a ciegas · Len vs Opus</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f4f2ee;color:#1d1b18}
header{position:sticky;top:0;background:#1d1b18;color:#f4f2ee;padding:10px 20px;display:flex;gap:16px;align-items:center;z-index:2}
header button{font:inherit;padding:6px 14px;border-radius:6px;border:0;background:#e8643c;color:#fff;cursor:pointer}
section{background:#fff;margin:20px;padding:16px 20px;border-radius:10px}
h2{margin:0 0 6px;font-size:16px}.ask{margin:0 0 12px;color:#4a463f}
.sides{display:grid;grid-template-columns:1fr 1fr;gap:16px}figure{margin:0}
figcaption{font-weight:600;margin-bottom:6px}.views{display:flex;gap:8px;align-items:flex-start}
.views img{width:70%;border:1px solid #ddd;border-radius:4px}.views img.m{width:28%}
.pick{margin-top:12px;display:flex;gap:18px;align-items:center;flex-wrap:wrap}.note{flex:1;min-width:200px;padding:4px 8px}
section.done{outline:2px solid #3c9e6a}
</style></head><body>
<header><b>Hoja a ciegas</b><span id="count"></span><button id="export">Exportar respuestas</button></header>
<p style="margin:16px 20px">Para cada par: ¿cuál de las dos páginas es mejor (diseño y contenido), y cada una cumple lo pedido? No sabes cuál es de quién. Se guarda solo en este navegador.</p>
${items}
<script>
const KEY = "len-vs-opus-blind-${seed}";
const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
const sections = [...document.querySelectorAll("section")];
function read(sec){const n=sec.dataset.n;const b=sec.querySelector('input[type=radio]:checked');
  return {better:b?b.value:undefined,meets1:sec.querySelector('[name=meets1]').checked,meets2:sec.querySelector('[name=meets2]').checked,note:sec.querySelector('.note').value||undefined};}
function save(){const all={};for(const s of sections){all[s.dataset.n]=read(s);s.classList.toggle("done",!!all[s.dataset.n].better);}
  localStorage.setItem(KEY,JSON.stringify(all));document.getElementById("count").textContent=Object.values(all).filter(a=>a.better).length+" de "+sections.length+" marcadas";}
for(const s of sections){const a=saved[s.dataset.n]||{};
  if(a.better){const r=s.querySelector('input[type=radio][value="'+a.better+'"]');if(r)r.checked=true;}
  s.querySelector('[name=meets1]').checked=!!a.meets1;s.querySelector('[name=meets2]').checked=!!a.meets2;s.querySelector('.note').value=a.note||"";
  s.addEventListener("change",save);s.querySelector('.note').addEventListener("input",save);}
save();
document.getElementById("export").onclick=()=>{const blob=new Blob([localStorage.getItem(KEY)||"{}"],{type:"application/json"});
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="respuestas.json";a.click();};
</script></body></html>
`;
}

/** The marks, read through the key: how often each arm was preferred, and how often each met the ask. */
export function scoreBlindSheet(answers: Readonly<Record<string, SheetAnswer>>, key: SheetKey) {
  const t = { A: 0, B: 0, igual: 0, sinMarcar: 0, cumpleA: 0, cumpleB: 0, pares: 0 };
  for (const [n, side] of Object.entries(key.sides)) {
    t.pares += 1;
    const ans = answers[n];
    if (!ans?.better) t.sinMarcar += 1;
    else if (ans.better === "igual") t.igual += 1;
    else t[side[ans.better]] += 1;
    if (ans?.meets1) t[side["1"] === "A" ? "cumpleA" : "cumpleB"] += 1;
    if (ans?.meets2) t[side["2"] === "A" ? "cumpleA" : "cumpleB"] += 1;
  }
  return t;
}
