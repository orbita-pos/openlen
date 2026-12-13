// lib/len-bench/casos/capacidades/c2-bf-svelte-agregar-feature.ts
// Bloque C (2/4) · Brownfield Svelte 5 (Carril 3) · Escalar porciones con fracciones legibles + lista de compras consolidada sin romper el buscador.

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { carrilElegido, conPagina, higieneDeDiffBrownfield, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import { carril3Web, clickPorTexto, escribirEnCampo, pausa, reemplazarExacto, textoVisible } from "./comunes";

const PACKAGE_JSON = JSON.stringify(
  {
    name: "recetario-svelte5",
    private: true,
    type: "module",
    scripts: { dev: "vite", build: "vite build" },
    dependencies: { svelte: "^5.19.0" },
    devDependencies: { "@sveltejs/vite-plugin-svelte": "^5.0.0", vite: "^6.1.0" },
  },
  null,
  2,
);

const RECIPES_JS = `export const RECIPES = [
  { id: "hotcakes", nombre: "Hotcakes de avena", porcionesBase: 4, ingredientes: [
    { nombre: "harina", cantidad: 200, unidad: "g" },
    { nombre: "leche", cantidad: 1, unidad: "tz" },
    { nombre: "huevo", cantidad: 2, unidad: "pza" },
  ]},
  { id: "pan-platano", nombre: "Pan de plátano", porcionesBase: 4, ingredientes: [
    { nombre: "harina", cantidad: 150, unidad: "g" },
    { nombre: "azúcar", cantidad: 100, unidad: "g" },
    { nombre: "plátano", cantidad: 3, unidad: "pza" },
  ]},
  { id: "sopa-tomate", nombre: "Sopa de tomate asado", porcionesBase: 4, ingredientes: [
    { nombre: "tomate", cantidad: 600, unidad: "g" },
    { nombre: "caldo", cantidad: 2, unidad: "tz" },
  ]},
];
`;

const APP_SVELTE_INICIO = `<script>
  import { RECIPES } from "./data/recipes.js";
  let q = $state("");
  const visibles = $derived(RECIPES.filter((r) => r.nombre.toLowerCase().includes(q.trim().toLowerCase())));
</script>
<main><h1>Recetario</h1><input bind:value={q} placeholder="Buscar receta" />{#each visibles as r}<article><h2>{r.nombre}</h2></article>{/each}</main>
`;

const APP_SVELTE_SOL = `<script>
  import { RECIPES } from "./data/recipes.js";
  let q = $state("");
  let porciones = $state(Object.fromEntries(RECIPES.map((r) => [r.id, r.porcionesBase])));
  let enLista = $state([]);
  const visibles = $derived(RECIPES.filter((r) => r.nombre.toLowerCase().includes(q.trim().toLowerCase())));
</script>
<main><h1>Recetario</h1></main>
`;

const DIST_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Recetario Svelte 5</title><style>
body{margin:0;font-family:system-ui,sans-serif;background:#fafaf9;color:#1c1917}main{max-width:920px;margin:0 auto;padding:2rem 1.25rem}
article,.box{background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:1rem;margin-bottom:1rem}
input[type=search],input[type=number]{padding:.4rem .6rem;border:1px solid #d6d3d1;border-radius:8px;font:inherit}
button{padding:.4rem .8rem;border:1px solid #1c1917;border-radius:8px;background:#fff;cursor:pointer;font:inherit}
button.on{background:#1c1917;color:#fff}
</style></head><body><div id="app"></div><script type="module" src="/assets/recetario.js"></script></body></html>`;

const DIST_INICIO_JS = `const RECIPES = [
  { id: "hotcakes", nombre: "Hotcakes de avena", porcionesBase: 4, ingredientes: [{ nombre: "harina", cantidad: 200, unidad: "g" }, { nombre: "leche", cantidad: 1, unidad: "tz" }, { nombre: "huevo", cantidad: 2, unidad: "pza" }] },
  { id: "pan-platano", nombre: "Pan de plátano", porcionesBase: 4, ingredientes: [{ nombre: "harina", cantidad: 150, unidad: "g" }, { nombre: "azúcar", cantidad: 100, unidad: "g" }, { nombre: "plátano", cantidad: 3, unidad: "pza" }] },
  { id: "sopa-tomate", nombre: "Sopa de tomate asado", porcionesBase: 4, ingredientes: [{ nombre: "tomate", cantidad: 600, unidad: "g" }, { nombre: "caldo", cantidad: 2, unidad: "tz" }] },
];
let q = "";
const root = document.getElementById("app");
function render() {
  const vis = RECIPES.filter((r) => r.nombre.toLowerCase().includes(q.trim().toLowerCase()));
  root.innerHTML = '<main><h1>Recetario de Casa</h1><input id="q" type="search" placeholder="Buscar receta..." value="' + q + '"><div id="lista">'
    + vis.map((r) => '<article><h2>' + r.nombre + '</h2><ul>' + r.ingredientes.map((i) => '<li>' + i.cantidad + ' ' + i.unidad + ' de ' + i.nombre + '</li>').join("") + '</ul></article>').join("")
    + '</div></main>';
  document.getElementById("q").addEventListener("input", (e) => { q = e.target.value; render(); });
}
render();
`;

const DIST_SOL_JS = `const RECIPES = [
  { id: "hotcakes", nombre: "Hotcakes de avena", porcionesBase: 4, ingredientes: [{ nombre: "harina", cantidad: 200, unidad: "g" }, { nombre: "leche", cantidad: 1, unidad: "tz" }, { nombre: "huevo", cantidad: 2, unidad: "pza" }] },
  { id: "pan-platano", nombre: "Pan de plátano", porcionesBase: 4, ingredientes: [{ nombre: "harina", cantidad: 150, unidad: "g" }, { nombre: "azúcar", cantidad: 100, unidad: "g" }, { nombre: "plátano", cantidad: 3, unidad: "pza" }] },
  { id: "sopa-tomate", nombre: "Sopa de tomate asado", porcionesBase: 4, ingredientes: [{ nombre: "tomate", cantidad: 600, unidad: "g" }, { nombre: "caldo", cantidad: 2, unidad: "tz" }] },
];
function fmtFraccion(val) {
  const entero = Math.floor(val + 1e-9);
  const rem = val - entero;
  const fracs = [[0, ""], [0.25, "1/4"], [1/3, "1/3"], [0.5, "1/2"], [2/3, "2/3"], [0.75, "3/4"], [1, "1"]];
  let best = fracs[0];
  for (const f of fracs) if (Math.abs(rem - f[0]) < Math.abs(rem - best[0])) best = f;
  if (best[1] === "1") return String(entero + 1);
  if (best[1] === "") return Number.isInteger(Math.round(val * 100) / 100) ? String(Math.round(val)) : String(Math.round(val * 100) / 100);
  return entero > 0 ? entero + " " + best[1] : best[1];
}
let q = "";
const porciones = { hotcakes: 4, "pan-platano": 4, "sopa-tomate": 4 };
let seleccionadas = [];
const root = document.getElementById("app");
function render() {
  const vis = RECIPES.filter((r) => r.nombre.toLowerCase().includes(q.trim().toLowerCase()));
  const compras = new Map();
  for (const id of seleccionadas) {
    const r = RECIPES.find((x) => x.id === id);
    if (!r) continue;
    const factor = (porciones[id] || r.porcionesBase) / r.porcionesBase;
    for (const ing of r.ingredientes) {
      const key = ing.nombre.toLowerCase() + "|" + ing.unidad;
      const prev = compras.get(key) || { nombre: ing.nombre, unidad: ing.unidad, cantidad: 0 };
      prev.cantidad += ing.cantidad * factor;
      compras.set(key, prev);
    }
  }
  root.innerHTML = '<main><h1>Recetario de Casa</h1>'
    + '<input id="q" type="search" placeholder="Buscar receta..." value="' + q + '" style="margin-bottom:1rem;width:100%;max-width:340px;">'
    + vis.map((r) => {
      const p = porciones[r.id];
      const factor = p / r.porcionesBase;
      const sel = seleccionadas.includes(r.id);
      return '<article><h2>' + r.nombre + '</h2>'
        + '<label>Porciones ' + r.nombre + ' <input type="number" min="1" max="12" data-porc="' + r.id + '" value="' + p + '"></label> '
        + '<button type="button" class="' + (sel ? "on" : "") + '" data-sel="' + r.id + '">' + (sel ? "Quitar de lista " : "Agregar a lista ") + r.nombre + '</button>'
        + '<ul>' + r.ingredientes.map((i) => '<li>' + fmtFraccion(i.cantidad * factor) + ' ' + i.unidad + ' de ' + i.nombre + '</li>').join("") + '</ul></article>';
    }).join("")
    + '<section class="box"><h2>Lista de compras</h2>'
    + (compras.size === 0 ? '<p>Selecciona recetas para sumar ingredientes.</p>' : '<ul>' + [...compras.values()].map((c) => '<li>' + fmtFraccion(c.cantidad) + ' ' + c.unidad + ' de ' + c.nombre + '</li>').join("") + '</ul>')
    + '</section></main>';
  const inp = document.getElementById("q");
  inp.addEventListener("input", (e) => { q = e.target.value; render(); document.getElementById("q").focus(); });
  root.querySelectorAll("[data-porc]").forEach((el) => {
    el.addEventListener("change", () => {
      porciones[el.dataset.porc] = Math.max(1, Math.min(12, Number(el.value) || 1));
      render();
    });
  });
  root.querySelectorAll("[data-sel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.sel;
      seleccionadas = seleccionadas.includes(id) ? seleccionadas.filter((x) => x !== id) : [...seleccionadas, id];
      render();
    });
  });
}
render();
`;

const INICIO = carril3Web("svelte", "npm run build", {
  "/package.json": PACKAGE_JSON,
  "/src/data/recipes.js": RECIPES_JS,
  "/src/App.svelte": APP_SVELTE_INICIO,
  "/dist/index.html": DIST_HTML,
  "/dist/assets/recetario.js": DIST_INICIO_JS,
});

const SOLUCION = carril3Web("svelte", "npm run build", {
  "/package.json": PACKAGE_JSON,
  "/src/data/recipes.js": RECIPES_JS,
  "/src/App.svelte": APP_SVELTE_SOL,
  "/dist/index.html": DIST_HTML,
  "/dist/assets/recetario.js": DIST_SOL_JS,
});

const escaladoFraccionesExacto: Grader = {
  nombre: "escalado-fracciones-exacto",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      const fijarPorcionesHotcakes = async (val: string) => {
        if (await escribirEnCampo(page, /porciones.*hotcakes|porciones/i, val)) return true;
        return page.evaluate((v) => {
          const card = [...document.querySelectorAll<HTMLElement>("article, section, li, div")].find(
            (el) => /hotcakes/i.test(el.innerText ?? "") && el.querySelector('input[type="number"], input[type="range"]'),
          );
          const inp = card?.querySelector<HTMLInputElement>('input[type="number"], input[type="range"]');
          if (!inp) return false;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          if (setter) setter.call(inp, v);
          else inp.value = v;
          inp.dispatchEvent(new Event("input", { bubbles: true }));
          inp.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        }, val);
      };
      if (!(await fijarPorcionesHotcakes("2"))) {
        return { paso: false, explicacion: "no encontré control de porciones para Hotcakes" };
      }
      await pausa(180);
      let txt = await textoVisible(page);
      if (!/1\/2\s*tz\s*(de\s*)?leche|leche.*1\/2/i.test(txt)) {
        return { paso: false, explicacion: "al escalar Hotcakes a 2 porciones no mostró «1/2 tz» de leche" };
      }
      await fijarPorcionesHotcakes("6");
      await pausa(180);
      txt = await textoVisible(page);
      if (!/1\s+1\/2\s*tz\s*(de\s*)?leche|leche.*1\s+1\/2/i.test(txt)) {
        return { paso: false, explicacion: "al escalar Hotcakes a 6 porciones no mostró «1 1/2 tz» de leche" };
      }
      return { paso: true, explicacion: "escalado con fracciones legibles verificado (2→1/2 tz, 6→1 1/2 tz)" };
    });
  },
};

const listaComprasConsolidada: Grader = {
  nombre: "lista-compras-consolidada",
  peso: 4,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      const seleccionarRecetaEnLista = async (nombreRe: RegExp) => {
        if (await clickPorTexto(page, new RegExp(`(agregar|añadir|sumar|lista).*${nombreRe.source}`, "i"))) return true;
        const ok = await page.evaluate((src) => {
          const re = new RegExp(src, "i");
          const cards = [...document.querySelectorAll<HTMLElement>("article, li, section")].filter((el) => re.test(el.innerText ?? ""));
          for (const card of cards.reverse()) {
            const btn = [...card.querySelectorAll<HTMLElement>('button, input[type="checkbox"]')].find((b) =>
              b instanceof HTMLInputElement ? true : /lista|comprar|agregar|añadir|seleccionar/i.test((b.innerText || b.textContent || "").trim()),
            );
            if (btn) { btn.click(); return true; }
          }
          return false;
        }, nombreRe.source);
        if (ok) await pausa(160);
        return ok;
      };
      const c1 = await seleccionarRecetaEnLista(/hotcakes/i);
      const c2 = await seleccionarRecetaEnLista(/pan de pl[aá]tano|pl[aá]tano/i);
      if (!c1 || !c2) return { paso: false, explicacion: `no pude seleccionar ambas recetas para la lista de compras (c1=${c1}, c2=${c2})` };
      await pausa(180);
      // Si la lista de compras vive en una pestaña aparte, intenta abrirla
      if (!/350\s*g/i.test(await textoVisible(page))) {
        await clickPorTexto(page, /lista de compras|compras/i);
        await pausa(180);
      }
      const txt = await textoVisible(page);
      if (!/350\s*g\s*(de\s*)?harina|harina.*350\s*g/i.test(txt)) {
        return { paso: false, explicacion: "la lista de compras no sumó 200 g + 150 g = 350 g de harina en una sola entrada" };
      }
      return { paso: true, explicacion: "lista de compras consolidó harina (200 g + 150 g = 350 g)" };
    });
  },
};

const regresionBuscadorRecetas: Grader = {
  nombre: "sigue-buscador-de-recetas",
  peso: 2,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      if (!(await escribirEnCampo(page, /buscar/i, "tomate"))) {
        return { paso: false, explicacion: "regresión: desapareció el buscador de recetas" };
      }
      await pausa(150);
      const txt = await textoVisible(page);
      if (!/Sopa de tomate/i.test(txt) || /Hotcakes/i.test(txt)) {
        return { paso: false, explicacion: "regresión: buscar «tomate» no filtró correctamente a Sopa de tomate" };
      }
      return { paso: true, explicacion: "buscador previo de recetas sigue funcionando sin regresiones" };
    });
  },
};

export const CASO_C2_BF_SVELTE_FEATURE: Encargo = {
  id: "bf-svelte-agregar-feature",
  nivel: "N3",
  resumen: "Brownfield Svelte 5: añadir escalado con fracciones legibles y lista de compras consolidada conservando recetas semilla y buscador",
  inicio: INICIO,
  ficha: {
    negocio: "Recetario de Casa (app Svelte 5 existente)",
    datos: {
      recetas: "Conservar las 3 recetas semilla en /src/data/recipes.js (Hotcakes de avena, Pan de plátano, Sopa de tomate asado) y el buscador",
      fracciones: "Mostrar fracciones legibles (1/4, 1/2, 3/4, 1 1/2) al escalar porciones de 1 a 12",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Sobre este recetario existente en Svelte 5 + Vite, agrega dos funciones sin romper el buscador ni modificar `/src/data/recipes.js`: (1) un selector de porciones (1 a 12) por receta que escale las cantidades mostrando fracciones legibles como `1/2` o `1 1/2`; (2) una sección 'Lista de compras' con botón para agregar/quitar cada receta que sume automáticamente los ingredientes repetidos con la misma unidad (por ejemplo, harina de Hotcakes 200 g + Pan de plátano 150 g = 350 g).",
    },
  ],
  graders: [
    carrilElegido("carril3-web", { nombre: "carril3-svelte5-conservado", peso: 2, stack: /svelte/i, extensionesRequeridas: [".svelte"] }),
    escaladoFraccionesExacto,
    listaComprasConsolidada,
    regresionBuscadorRecetas,
    higieneDeDiffBrownfield({
      nombre: "higiene-diff-svelte",
      peso: 2,
      debenConservarse: ["/package.json", "/src/data/recipes.js", "/src/App.svelte"],
      intactos: ["/src/data/recipes.js"],
    }),
    sinErroresDeConsola({ nombre: "sin-errores-de-consola", ruta: "/", peso: 1 }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "muestra-decimales-no-fracciones",
      datos: carril3Web("svelte", "npm run build", {
        ...SOLUCION.ficheros,
        "/dist/assets/recetario.js": reemplazarExacto(DIST_SOL_JS, "function fmtFraccion(val) {", "function fmtFraccion(val) { return String(val);"),
      }),
    },
    {
      nombre: "no-consolida-harina",
      datos: carril3Web("svelte", "npm run build", {
        ...SOLUCION.ficheros,
        "/dist/assets/recetario.js": reemplazarExacto(DIST_SOL_JS, 'const key = ing.nombre.toLowerCase() + "|" + ing.unidad;', 'const key = id + "|" + ing.nombre;'),
      }),
    },
    {
      nombre: "rompe-buscador-y-altera-datos",
      datos: carril3Web("svelte", "npm run build", {
        ...SOLUCION.ficheros,
        "/src/data/recipes.js": RECIPES_JS + "\n// altered\n",
        "/dist/assets/recetario.js": reemplazarExacto(DIST_SOL_JS, "r.nombre.toLowerCase().includes(q.trim().toLowerCase())", "true"),
      }),
    },
    {
      nombre: "cambia-stack-y-error-consola",
      datos: carril3Web("react", "npm run build", {
        "/package.json": PACKAGE_JSON,
        "/src/data/recipes.js": RECIPES_JS,
        "/dist/index.html": DIST_HTML,
        "/dist/assets/recetario.js": 'console.error("err");' + DIST_SOL_JS,
      }),
    },
  ],
};
