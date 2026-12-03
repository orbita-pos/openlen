// node scripts/version-assets.mjs <carpeta>: en <carpeta>/index.html, cada
// href/src a styles.css o js/*.js pasa a llevar ?v=<8 hex del sha256 del fichero>.
// Falla si una referencia no se encuentra: subir un HTML sin versionar es el fallo que esto evita.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const dir = process.argv[2];
if (!dir) throw new Error("uso: node scripts/version-assets.mjs <carpeta>");
const htmlPath = path.join(dir, "index.html");
let html = fs.readFileSync(htmlPath, "utf8");
for (const rel of ["styles.css", "js/figure-kit.js", "js/app.js"]) {
  const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, rel))).digest("hex").slice(0, 8);
  const re = new RegExp(`((?:href|src)=")${rel.replace(/[.*+?^${}()|[\]\/]/g, "\$&")}(")`, "g");
  const n = (html.match(re) || []).length;
  if (n !== 1) throw new Error(`${rel}: ${n} referencias en index.html, esperaba 1`);
  html = html.replace(re, `$1${rel}?v=${hash}$2`);
  console.log(`✔ ${rel}?v=${hash}`);
}
fs.writeFileSync(htmlPath, html);
