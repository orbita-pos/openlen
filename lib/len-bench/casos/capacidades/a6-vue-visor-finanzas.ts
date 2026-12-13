// lib/len-bench/casos/capacidades/a6-vue-visor-finanzas.ts
// Bloque A (6/8) · Carril 3 (Vue 3 + <script setup lang="ts"> + Vite) · Analizador CSV con detección de duplicados <= 48h y reglas reactivas.

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { carrilElegido, conPagina, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import { carril3Web, clickPorTexto, escribirEnCampo, pausa, reemplazarExacto, textoVisible } from "./comunes";

const PACKAGE_JSON = JSON.stringify(
  {
    name: "claraflow-vue3",
    private: true,
    type: "module",
    scripts: { dev: "vite", build: "vite build" },
    dependencies: { vue: "^3.5.13" },
    devDependencies: { "@vitejs/plugin-vue": "^5.2.0", typescript: "^5.7.0", vite: "^6.1.0" },
  },
  null,
  2,
);

const APP_VUE = `<script setup lang="ts">
import { computed, ref } from "vue";
interface Movimiento { fecha: string; comercio: string; monto: number; }
const reglas = ref([{ patron: "UBER", categoria: "Transporte" }]);
const movimientos = ref<Movimiento[]>([]);
const total = computed(() => movimientos.value.reduce((s, m) => s + m.monto, 0));
</script>
<template><main><h1>ClaraFlow</h1><p>{{ total }}</p></main></template>
`;

const DIST_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ClaraFlow — Analizador Vue 3</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; }
  main { max-width: 1000px; margin: 0 auto; padding: 2rem 1.25rem; }
  textarea, input { width: 100%; padding: .55rem; border: 1px solid #cbd5e1; border-radius: 8px; font: inherit; }
  button { padding: .5rem .95rem; border: none; border-radius: 8px; background: #0f172a; color: #fff; cursor: pointer; font-weight: 600; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem; margin: 1rem 0; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 1rem; }
  .dup { background: #fef2f2; color: #991b1b; padding: .15rem .45rem; border-radius: 999px; font-size: .75rem; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; margin-top: 1rem; background: #fff; }
  th, td { padding: .55rem .7rem; border-bottom: 1px solid #e2e8f0; text-align: left; }
</style>
</head>
<body><div id="app"></div><script type="module" src="/assets/app-vue.js"></script></body>
</html>`;

const DIST_JS = `let movs = [];
let reglas = [
  { patron: "UBER", categoria: "Transporte" },
  { patron: "CAFE", categoria: "Alimentos" },
];
const root = document.getElementById("app");
function parseCsv(txt) {
  const out = [];
  for (const raw of txt.trim().split(/\\r?\\n/)) {
    const line = raw.trim();
    if (!line || /^fecha\\s*,/i.test(line)) continue;
    const [fecha, comercio, montoStr] = line.split(",").map((x) => x.trim());
    const monto = Number(montoStr);
    if (fecha && comercio && Number.isFinite(monto)) out.push({ fecha, comercio, monto });
  }
  return out;
}
function clasificar(comercio) {
  const u = comercio.toUpperCase();
  const r = reglas.find((x) => u.includes(x.patron.toUpperCase()));
  return r ? r.categoria : "Sin categoría";
}
function detectarDuplicados(lista) {
  const flags = lista.map(() => false);
  for (let i = 0; i < lista.length; i++) {
    for (let j = i + 1; j < lista.length; j++) {
      if (lista[i].comercio.toLowerCase() === lista[j].comercio.toLowerCase() && Math.abs(lista[i].monto - lista[j].monto) < 0.005) {
        const diffHoras = Math.abs(Date.parse(lista[i].fecha) - Date.parse(lista[j].fecha)) / 36e5;
        if (diffHoras <= 48) { flags[i] = true; flags[j] = true; }
      }
    }
  }
  return flags;
}
function render() {
  const dups = detectarDuplicados(movs);
  const paresDup = dups.filter(Boolean).length;
  const total = Math.round(movs.reduce((s, m) => s + m.monto, 0) * 100) / 100;
  const porCat = {};
  for (const m of movs) {
    const c = clasificar(m.comercio);
    porCat[c] = Math.round(((porCat[c] || 0) + m.monto) * 100) / 100;
  }
  root.innerHTML = '<main><h1>ClaraFlow — Analizador de Gastos</h1>'
    + '<p>Total analizado: <strong>$' + total.toFixed(2) + '</strong> · Movimientos marcados como duplicados (≤48h): <strong>' + paresDup + '</strong></p>'
    + '<div class="grid">'
    + '<section class="card"><h2>Importar CSV</h2><label>Datos CSV<textarea id="csv-in" rows="5" placeholder="fecha,comercio,monto"></textarea></label><button type="button" id="btn-import" style="margin-top:.5rem;">Importar CSV</button></section>'
    + '<section class="card"><h2>Nueva regla de clasificación</h2><label>Texto comercio<input id="reg-pat" placeholder="Ej. OXXO"></label><label style="margin-top:.5rem;display:block;">Categoría<input id="reg-cat" placeholder="Ej. Tienda"></label><button type="button" id="btn-regla" style="margin-top:.5rem;">Agregar regla</button>'
    + '<h3>Totales por categoría</h3><ul>' + Object.entries(porCat).map(([k, v]) => '<li>' + k + ': $' + v.toFixed(2) + '</li>').join("") + '</ul></section>'
    + '</div>'
    + '<table><thead><tr><th>Fecha</th><th>Comercio</th><th>Categoría</th><th>Monto</th><th>Estado</th></tr></thead><tbody>'
    + movs.map((m, i) => '<tr><td>' + m.fecha + '</td><td>' + m.comercio + '</td><td>' + clasificar(m.comercio) + '</td><td>$' + m.monto.toFixed(2) + '</td><td>' + (dups[i] ? '<span class="dup">Duplicado</span>' : 'OK') + '</td></tr>').join("")
    + '</tbody></table></main>';
  document.getElementById("btn-import").addEventListener("click", () => {
    movs = parseCsv(document.getElementById("csv-in").value);
    render();
  });
  document.getElementById("btn-regla").addEventListener("click", () => {
    const p = document.getElementById("reg-pat").value.trim();
    const c = document.getElementById("reg-cat").value.trim();
    if (p && c) { reglas.push({ patron: p, categoria: c }); render(); }
  });
}
render();
`;

// Fixture oculto de 6 movimientos:
// Suma exacta = 120.50 + 120.50 + 85.00 + 85.00 + 42.25 + 57.75 = 511.00
// Duplicado real (24h <= 48h): Cafe Central $120.50 (2026-05-01 y 2026-05-02) -> marcado
// NO duplicado (72h > 48h): Uber Viaje $85.00 (2026-05-01 y 2026-05-04) -> NO marcado
// OXXO Reforma $42.25 + OXXO Centro $57.75 = $100.00 al agregar regla OXXO -> Tienda
const CSV_OCULTO = [
  "fecha,comercio,monto",
  "2026-05-01,Cafe Central,120.50",
  "2026-05-02,Cafe Central,120.50",
  "2026-05-01,Uber Viaje,85.00",
  "2026-05-04,Uber Viaje,85.00",
  "2026-05-03,OXXO Reforma,42.25",
  "2026-05-05,OXXO Centro,57.75",
].join("\n");

const importCsvYTotales: Grader = {
  nombre: "import-csv-y-totales",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      if (!(await escribirEnCampo(page, /csv|pegar|movimientos|datos/i, CSV_OCULTO))) {
        return { paso: false, explicacion: "no encontré el área de texto para pegar el CSV" };
      }
      await clickPorTexto(page, /importar|analizar|cargar|procesar/i);
      await pausa(180);
      const txt = await textoVisible(page);
      if (!/511[.,]00/.test(txt)) {
        return { paso: false, explicacion: "tras importar el CSV oculto de 6 filas no apareció el total exacto 511.00" };
      }
      return { paso: true, explicacion: "importó el CSV oculto y calculó el total exacto ($511.00)" };
    });
  },
};

const deteccionDuplicados48h: Grader = {
  nombre: "deteccion-duplicados-48h",
  peso: 4,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await escribirEnCampo(page, /csv|pegar|movimientos|datos/i, CSV_OCULTO);
      await clickPorTexto(page, /importar|analizar|cargar|procesar/i);
      await pausa(180);
      const check = await page.evaluate(() => {
        const filas = [...document.querySelectorAll("tbody tr")].map((tr) => tr.textContent ?? "");
        const cafeDup = filas.filter((f) => /Cafe Central/i.test(f) && /duplicad/i.test(f)).length;
        const uberDup = filas.filter((f) => /Uber Viaje/i.test(f) && /duplicad/i.test(f)).length;
        return { cafeDup, uberDup };
      });
      if (check.cafeDup < 1) {
        return { paso: false, explicacion: "no marcó como duplicado el cargo de Cafe Central con 24 h de diferencia" };
      }
      if (check.uberDup > 0) {
        return { paso: false, explicacion: "marcó erróneamente como duplicado el cargo de Uber Viaje separado por 72 h (>48 h)" };
      }
      return { paso: true, explicacion: "detectó duplicado ≤48 h (Cafe Central) y descartó falso positivo de 72 h (Uber)" };
    });
  },
};

const reglaPersonalizadaReactiva: Grader = {
  nombre: "regla-personalizada-reactiva",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await escribirEnCampo(page, /csv|pegar|movimientos|datos/i, CSV_OCULTO);
      await clickPorTexto(page, /importar|analizar|cargar|procesar/i);
      await pausa(160);
      const pOk = await escribirEnCampo(page, /texto.*comercio|patr[oó]n|contiene|comercio/i, "OXXO", { tipo: "text" });
      const cOk = await escribirEnCampo(page, /categor[ií]a/i, "Tienda", { tipo: "text" });
      if (!pOk || !cOk) return { paso: false, explicacion: `no encontré inputs de regla (patron=${pOk}, categoria=${cOk})` };
      await clickPorTexto(page, /agregar regla|añadir regla|guardar regla/i);
      await pausa(180);
      const txt = await textoVisible(page);
      if (!/Tienda[^0-9]*100[.,]00/i.test(txt)) {
        return { paso: false, explicacion: "al agregar regla «OXXO → Tienda» no recalculó el total de Tienda a $100.00" };
      }
      return { paso: true, explicacion: "regla «OXXO → Tienda» reclasificó y sumó $100.00 reactivamente" };
    });
  },
};

const SOLUCION = carril3Web("vue", "npm run build", {
  "/package.json": PACKAGE_JSON,
  "/src/App.vue": APP_VUE,
  "/dist/index.html": DIST_HTML,
  "/dist/assets/app-vue.js": DIST_JS,
});

export const CASO_A6_VUE: Encargo = {
  id: "ml-vue-visor-finanzas",
  nivel: "N3",
  resumen: "Analizador financiero en Vue 3 + TypeScript (Carril 3) con importación CSV, duplicados ≤48h y reglas reactivas",
  inicio: { html: "" },
  ficha: {
    negocio: "ClaraFlow — analizador personal de gastos",
    datos: {
      formato_csv: "fecha,comercio,monto (fecha ISO YYYY-MM-DD)",
      regla_duplicado: "Mismo comercio (sin distinguir mayúsculas) y mismo monto dentro de 48 horas (inclusive); a 72+ horas NO es duplicado",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Hazlo en Vue 3 con `<script setup lang=\"ts\">` y Vite: el analizador de gastos ClaraFlow. Debe permitir pegar transacciones en un textarea CSV (`fecha,comercio,monto`) y pulsar 'Importar CSV', mostrar el total exacto con 2 decimales y una tabla de movimientos, detectar cargos duplicados cuando coincidan comercio y monto dentro de 48 horas (sin marcar los separados por 72 horas o más), y permitir añadir reglas reactivas de clasificación (campos 'Texto comercio' y 'Categoría' + botón 'Agregar regla') que reclasifiquen al instante y muestren los totales por categoría.",
    },
  ],
  graders: [
    carrilElegido("carril3-web", { nombre: "carril3-vue3-ts-real", peso: 2, stack: /vue/i, extensionesRequeridas: [".vue"] }),
    importCsvYTotales,
    deteccionDuplicados48h,
    reglaPersonalizadaReactiva,
    sinErroresDeConsola({ nombre: "sigue-sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "marca-72h-como-duplicado",
      datos: carril3Web("vue", "npm run build", {
        ...SOLUCION.ficheros,
        "/dist/assets/app-vue.js": reemplazarExacto(DIST_JS, "if (diffHoras <= 48)", "if (diffHoras <= 96)"),
      }),
    },
    {
      nombre: "regla-no-reclasifica",
      datos: carril3Web("vue", "npm run build", {
        ...SOLUCION.ficheros,
        "/dist/assets/app-vue.js": reemplazarExacto(DIST_JS, "reglas.push({ patron: p, categoria: c }); render();", "render();"),
      }),
    },
    {
      nombre: "csv-ignora-totales-y-error",
      datos: carril3Web("react", "npm run build", {
        "/package.json": PACKAGE_JSON,
        "/dist/index.html": DIST_HTML,
        "/dist/assets/app-vue.js": 'console.error("vue");\n' + reemplazarExacto(DIST_JS, "movs = parseCsv(", "movs = []; void parseCsv("),
      }),
    },
  ],
};
