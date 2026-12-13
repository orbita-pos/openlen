// lib/len-bench/casos/capacidades/a2-html-catalogo-arquitectura.ts
// Bloque A (2/8) · Carril 1 (HTML directo) · Catálogo de 12 obras con filtros cruzados, lightbox con teclado y comparador.

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { sinDesbordeMovil } from "@/lib/len-bench/graders";
import { carrilElegido, conPagina, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import { clickPorTexto, escribirEnCampo, pausa, reactApp, reemplazarExacto, textoVisible } from "./comunes";

const CATALOGO_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Taller Cota — Catálogo de Obras</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f7f6f2; color: #1a1917; }
  main { max-width: 1080px; margin: 0 auto; padding: 2rem 1.25rem; }
  .controles { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; margin: 1.25rem 0; }
  button { padding: .45rem .85rem; border: 1px solid #d4d0c8; border-radius: 999px; background: #fff; cursor: pointer; font: inherit; }
  button.activo { background: #1a1917; color: #fff; border-color: #1a1917; }
  input[type="search"] { padding: .5rem .8rem; border: 1px solid #d4d0c8; border-radius: 8px; min-width: 220px; font: inherit; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 1rem; }
  article { background: #fff; border: 1px solid #e5e2da; border-radius: 12px; padding: 1rem; display: flex; flex-direction: column; gap: .5rem; }
  .acciones { display: flex; gap: .5rem; margin-top: auto; }
  dialog { border: none; border-radius: 14px; max-width: 560px; width: 92%; padding: 1.5rem; box-shadow: 0 20px 50px rgba(0,0,0,.25); }
  dialog::backdrop { background: rgba(0,0,0,.55); }
  .comp { margin-top: 1.5rem; background: #fff; border: 1px solid #1a1917; border-radius: 12px; padding: 1.25rem; }
  table { width: 100%; border-collapse: collapse; margin-top: .75rem; }
  th, td { text-align: left; padding: .5rem .75rem; border-bottom: 1px solid #e5e2da; }
  .vacio { padding: 2rem; text-align: center; background: #fff; border: 1px dashed #c8c3b8; border-radius: 12px; }
</style>
</head>
<body>
<main>
  <h1>Taller Cota — Catálogo de 12 Obras</h1>
  <p>Arquitectura contemporánea en México. Filtra por tipología, década o texto y compara hasta 2 obras.</p>
  <div class="controles">
    <div id="filtros-tipo" role="group" aria-label="Tipología">
      <button type="button" class="activo" data-tipo="Todas">Todas</button>
      <button type="button" data-tipo="Residencial">Residencial</button>
      <button type="button" data-tipo="Cultural">Cultural</button>
      <button type="button" data-tipo="Comercial">Comercial</button>
    </div>
    <div id="filtros-decada" role="group" aria-label="Década">
      <button type="button" class="activo" data-dec="Todas">Todas las décadas</button>
      <button type="button" data-dec="2010s">2010s</button>
      <button type="button" data-dec="2020s">2020s</button>
    </div>
    <label for="buscar-obra" style="position:absolute;left:-9999px">Buscar obra</label>
    <input id="buscar-obra" type="search" placeholder="Buscar por nombre, ciudad o material...">
  </div>
  <p id="aviso-comp" role="status" aria-live="polite" style="color:#9a3412;min-height:1.25rem;margin:.25rem 0 .75rem;"></p>
  <section id="grid" class="grid" aria-label="Lista de obras"></section>
  <section id="comparador" class="comp" hidden aria-label="Comparador de obras">
    <h2>Comparador lado a lado (<span id="comp-n">0</span>/2)</h2>
    <table><thead id="comp-head"></thead><tbody id="comp-body"></tbody></table>
  </section>
</main>
<dialog id="lightbox" aria-label="Ficha de obra">
  <h2 id="lb-titulo"></h2>
  <p id="lb-meta"></p>
  <p id="lb-desc"></p>
  <div style="display:flex;gap:.5rem;margin-top:1rem;">
    <button type="button" id="lb-prev">Anterior</button>
    <button type="button" id="lb-next">Siguiente</button>
    <button type="button" id="lb-cerrar" style="margin-left:auto;">Cerrar</button>
  </div>
</dialog>
<script>
const OBRAS = [
  { id: 1, nombre: "Casa Basalto", tipo: "Residencial", anio: 2023, dec: "2020s", m2: 420, ciudad: "Valle de Bravo", material: "Piedra volcánica" },
  { id: 2, nombre: "Casa Caliza", tipo: "Residencial", anio: 2018, dec: "2010s", m2: 310, ciudad: "Mérida", material: "Chukum" },
  { id: 3, nombre: "Casa Patio Sur", tipo: "Residencial", anio: 2021, dec: "2020s", m2: 285, ciudad: "Oaxaca", material: "Tierra compactada" },
  { id: 4, nombre: "Casa Pinar", tipo: "Residencial", anio: 2015, dec: "2010s", m2: 390, ciudad: "Tapalpa", material: "Madera de pino" },
  { id: 5, nombre: "Pabellón del Viento", tipo: "Cultural", anio: 2022, dec: "2020s", m2: 1450, ciudad: "Monterrey", material: "Acero corten" },
  { id: 6, nombre: "Biblioteca Brisa", tipo: "Cultural", anio: 2019, dec: "2010s", m2: 2100, ciudad: "Puebla", material: "Concreto aparente" },
  { id: 7, nombre: "Museo de la Sal", tipo: "Cultural", anio: 2024, dec: "2020s", m2: 1820, ciudad: "Colima", material: "Ladrillo artesanal" },
  { id: 8, nombre: "Foro Mirador", tipo: "Cultural", anio: 2016, dec: "2010s", m2: 960, ciudad: "Querétaro", material: "Cantera gris" },
  { id: 9, nombre: "Mercado Ámbar", tipo: "Comercial", anio: 2023, dec: "2020s", m2: 1240, ciudad: "Guadalajara", material: "Madera laminada" },
  { id: 10, nombre: "Galería Norte", tipo: "Comercial", anio: 2017, dec: "2010s", m2: 640, ciudad: "CDMX", material: "Vidrio y acero" },
  { id: 11, nombre: "Hotel Terraza", tipo: "Comercial", anio: 2021, dec: "2020s", m2: 1680, ciudad: "San Miguel", material: "Tepetate" },
  { id: 12, nombre: "Tostador Central", tipo: "Comercial", anio: 2019, dec: "2010s", m2: 350, ciudad: "CDMX", material: "Tabique rojo" }
];
let tipo = "Todas", dec = "Todas", q = "", seleccion = [], visibles = [...OBRAS], lbIdx = 0;
const grid = document.getElementById("grid");
const lb = document.getElementById("lightbox");
const aviso = document.getElementById("aviso-comp");
function filtrar() {
  const s = q.trim().toLowerCase();
  visibles = OBRAS.filter((o) =>
    (tipo === "Todas" || o.tipo === tipo) &&
    (dec === "Todas" || o.dec === dec) &&
    (!s || (o.nombre + " " + o.ciudad + " " + o.material).toLowerCase().includes(s))
  );
  render();
}
function render() {
  if (visibles.length === 0) {
    grid.innerHTML = '<div class="vacio">No se encontraron obras con esos filtros.</div>';
    return;
  }
  grid.innerHTML = visibles.map((o, idx) => {
    const sel = seleccion.includes(o.id);
    return '<article data-id="' + o.id + '"><h3>' + o.nombre + '</h3><p>' + o.tipo + ' · ' + o.anio + ' · ' + o.ciudad + '</p><p>' + o.m2 + ' m² · ' + o.material + '</p><div class="acciones"><button type="button" data-ver="' + idx + '">Ver ficha</button><button type="button" class="' + (sel ? "activo" : "") + '" data-comp="' + o.id + '">' + (sel ? "Quitar" : "Comparar") + '</button></div></article>';
  }).join("");
  renderComp();
}
function renderComp() {
  const box = document.getElementById("comparador");
  document.getElementById("comp-n").textContent = String(seleccion.length);
  if (seleccion.length === 0) { box.hidden = true; return; }
  box.hidden = false;
  const items = seleccion.map((id) => OBRAS.find((x) => x.id === id));
  document.getElementById("comp-head").innerHTML = "<tr><th>Campo</th>" + items.map((x) => "<th>" + x.nombre + "</th>").join("") + "</tr>";
  document.getElementById("comp-body").innerHTML = [
    ["Superficie", items.map((x) => x.m2 + " m²")],
    ["Año", items.map((x) => String(x.anio))],
    ["Ubicación", items.map((x) => x.ciudad)],
    ["Material", items.map((x) => x.material)]
  ].map(([k, vs]) => "<tr><td>" + k + "</td>" + vs.map((v) => "<td>" + v + "</td>").join("") + "</tr>").join("");
}
function abrirLb(idx) {
  lbIdx = (idx + visibles.length) % visibles.length;
  const o = visibles[lbIdx];
  document.getElementById("lb-titulo").textContent = o.nombre;
  document.getElementById("lb-meta").textContent = o.tipo + " · " + o.anio + " · " + o.ciudad + " · " + o.m2 + " m²";
  document.getElementById("lb-desc").textContent = "Material principal: " + o.material;
  if (!lb.open) lb.showModal();
}
grid.addEventListener("click", (e) => {
  const ver = e.target.closest("[data-ver]");
  if (ver) { abrirLb(Number(ver.dataset.ver)); return; }
  const c = e.target.closest("[data-comp]");
  if (c) {
    const id = Number(c.dataset.comp);
    aviso.textContent = "";
    if (seleccion.includes(id)) seleccion = seleccion.filter((x) => x !== id);
    else if (seleccion.length >= 2) aviso.textContent = "Máximo 2 obras en el comparador.";
    else seleccion = [...seleccion, id];
    render();
  }
});
document.getElementById("filtros-tipo").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  tipo = b.dataset.tipo;
  document.querySelectorAll("#filtros-tipo button").forEach((x) => x.classList.toggle("activo", x === b));
  filtrar();
});
document.getElementById("filtros-decada").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  dec = b.dataset.dec;
  document.querySelectorAll("#filtros-decada button").forEach((x) => x.classList.toggle("activo", x === b));
  filtrar();
});
document.getElementById("buscar-obra").addEventListener("input", (e) => { q = e.target.value; filtrar(); });
document.getElementById("lb-prev").addEventListener("click", () => abrirLb(lbIdx - 1));
document.getElementById("lb-next").addEventListener("click", () => abrirLb(lbIdx + 1));
document.getElementById("lb-cerrar").addEventListener("click", () => lb.close());
window.addEventListener("keydown", (e) => {
  if (!lb.open) return;
  if (e.key === "ArrowRight") abrirLb(lbIdx + 1);
  else if (e.key === "ArrowLeft") abrirLb(lbIdx - 1);
  else if (e.key === "Escape") lb.close();
});
filtrar();
</script>
</body>
</html>`;

const contarArticulosVisibles = (page: import("puppeteer").Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("article")].filter((el) => {
      if (el.hidden) return false;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }).length,
  );

const filtrosCruzadosYEstadoVacio: Grader = {
  nombre: "filtros-cruzados-y-estado-vacio",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      const nInicial = await contarArticulosVisibles(page);
      if (nInicial < 12) return { paso: false, explicacion: `esperaba 12 obras iniciales, vi ${nInicial}` };
      if (!(await clickPorTexto(page, /^cultural$/i))) return { paso: false, explicacion: "no encontré filtro «Cultural»" };
      if (!(await clickPorTexto(page, /2020s/i))) return { paso: false, explicacion: "no encontré filtro «2020s»" };
      const nComb = await contarArticulosVisibles(page);
      if (nComb !== 2) return { paso: false, explicacion: `Cultural + 2020s debía mostrar 2 obras, vi ${nComb}` };
      if (!(await escribirEnCampo(page, /buscar/i, "sal"))) return { paso: false, explicacion: "no encontré campo de búsqueda" };
      const nUno = await contarArticulosVisibles(page);
      if (nUno !== 1) return { paso: false, explicacion: `búsqueda «sal» sobre Cultural+2020s debía dar 1 obra, vi ${nUno}` };
      await escribirEnCampo(page, /buscar/i, "zzzz-inexistente");
      const nCero = await contarArticulosVisibles(page);
      const txt = await textoVisible(page);
      if (nCero !== 0 || !/no se encontraron|sin resultados|ninguna obra/i.test(txt)) {
        return { paso: false, explicacion: `búsqueda sin coincidencias debía mostrar 0 obras y mensaje vacío (vi ${nCero})` };
      }
      return { paso: true, explicacion: "filtros cruzados (12 → 2 → 1 → 0 con estado vacío) verificados" };
    });
  },
};

const lightboxAccesibleTeclado: Grader = {
  nombre: "lightbox-accesible-teclado",
  peso: 2,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      if (!(await clickPorTexto(page, /ver ficha|ver detalle|abrir/i))) {
        return { paso: false, explicacion: "no encontré botón para abrir el lightbox de una obra" };
      }
      const abierto = await page.evaluate(() => Boolean(document.querySelector("dialog[open], [role='dialog']")));
      if (!abierto) return { paso: false, explicacion: "al pulsar «Ver ficha» no se abrió un diálogo/lightbox visible" };
      const t1 = await page.evaluate(() => (document.querySelector("dialog[open], [role='dialog']") as HTMLElement)?.innerText ?? "");
      await page.keyboard.press("ArrowRight");
      await pausa(120);
      const t2 = await page.evaluate(() => (document.querySelector("dialog[open], [role='dialog']") as HTMLElement)?.innerText ?? "");
      if (t1 === t2) return { paso: false, explicacion: "ArrowRight no avanzó a la siguiente obra dentro del lightbox" };
      await page.keyboard.press("Escape");
      await pausa(120);
      const sigueAbierto = await page.evaluate(() => Boolean(document.querySelector("dialog[open], [role='dialog']")));
      if (sigueAbierto) return { paso: false, explicacion: "Escape no cerró el lightbox" };
      return { paso: true, explicacion: "lightbox navega con ArrowRight y cierra con Escape" };
    });
  },
};

const comparadorLadoALado: Grader = {
  nombre: "comparador-lado-a-lado",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      const c1 = await clickPorTexto(page, /comparar/i, { indice: 0 });
      const c2 = await clickPorTexto(page, /comparar/i, { indice: 0 });
      if (!c1 || !c2) return { paso: false, explicacion: "no pude seleccionar 2 obras para comparar" };
      const c3 = await clickPorTexto(page, /comparar/i, { indice: 0 });
      await pausa(150);
      const txt = await textoVisible(page);
      const comp = await page.evaluate(() => {
        const ths = document.querySelectorAll("table thead th").length;
        const sec = document.querySelector<HTMLElement>('[aria-label*="Comparador" i], #comparador, .comparador, [data-comparador]');
        const secVisible = Boolean(sec && !sec.hidden && getComputedStyle(sec).display !== "none");
        const secText = secVisible ? (sec?.innerText ?? "") : "";
        return { ths, secVisible, secText };
      });
      const tieneTabla2 = comp.ths === 3;
      const tienePanel2 = comp.secVisible && /2\s*\/\s*2|m²/i.test(comp.secText) && comp.ths !== 4;
      if (!tieneTabla2 && !tienePanel2) {
        return { paso: false, explicacion: `no se mostró comparador lado a lado de 2 obras (cols=${comp.ths}, panel=${comp.secVisible})` };
      }
      if (comp.ths > 3 || /3\s*\/\s*2/.test(txt)) {
        return { paso: false, explicacion: `el comparador permitió más de 2 obras (cols=${comp.ths})` };
      }
      if (!c3 || !/m[aá]ximo\s*2|l[ií]mite|2\s*\/\s*2|solo\s*2|hasta\s*2/i.test(txt)) {
        return { paso: false, explicacion: "al intentar añadir una 3.ª obra no indicó el límite de 2" };
      }
      return { paso: true, explicacion: "comparador lado a lado muestra 2 obras y respeta el límite al intentar una 3.ª" };
    });
  },
};

const SOLUCION = { html: CATALOGO_HTML };

export const CASO_A2_ARQUITECTURA: Encargo = {
  id: "ml-html-catalogo-arquitectura",
  nivel: "N2",
  resumen: "Catálogo interactivo HTML de 12 obras arquitectónicas con filtros cruzados, lightbox con teclado y comparador de 2 obras (Carril 1 sin E2B)",
  inicio: { html: "" },
  ficha: {
    negocio: "Taller Cota — despacho de arquitectura",
    datos: {
      nombre: "Taller Cota",
      obras: "12 obras (4 Residencial, 4 Cultural, 4 Comercial; 6 de 2010s y 6 de 2020s; incluyendo Museo de la Sal y Pabellón del Viento en Cultural 2020s)",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Haz una página web para Taller Cota con un catálogo interactivo de 12 obras de arquitectura (4 Residencial, 4 Cultural y 4 Comercial; 2 de los 2010s y 2 de los 2020s en cada tipología, incluyendo Pabellón del Viento y Museo de la Sal en Cultural 2020s). Debe tener filtros combinables por tipología, década (2010s / 2020s) y búsqueda por texto con mensaje claro cuando no haya resultados; un lightbox accesible con botón 'Ver ficha' que navegue entre obras con ArrowLeft/ArrowRight y cierre con Escape; y un comparador lado a lado (en tabla) de hasta 2 obras seleccionadas con botón 'Comparar' que muestre superficie m², año, ubicación y material, avisando si intentan añadir una tercera.",
    },
  ],
  graders: [
    carrilElegido("html", { nombre: "carril-html-puro", peso: 2 }),
    filtrosCruzadosYEstadoVacio,
    lightboxAccesibleTeclado,
    comparadorLadoALado,
    sinDesbordeMovil(1),
    sinErroresDeConsola({ nombre: "sigue-sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "uso-carril-react-en-html",
      datos: { ...SOLUCION, app: reactApp("Cota", {}).app },
    },
    {
      nombre: "busqueda-ignora-filtros",
      datos: {
        html: reemplazarExacto(CATALOGO_HTML, '(tipo === "Todas" || o.tipo === tipo) &&', "true &&"),
      },
    },
    {
      nombre: "lightbox-ignora-teclado",
      datos: {
        html: reemplazarExacto(CATALOGO_HTML, 'if (e.key === "ArrowRight") abrirLb(lbIdx + 1);', 'if (false) abrirLb(lbIdx + 1);'),
      },
    },
    {
      nombre: "comparador-permite-3",
      datos: {
        html: reemplazarExacto(CATALOGO_HTML, "else if (seleccion.length >= 2)", "else if (seleccion.length >= 5)"),
      },
    },
    {
      nombre: "error-js-y-desborde",
      datos: {
        html: reemplazarExacto(CATALOGO_HTML, "filtrar();\n</script>", 'filtrar();\nthrow new Error("roto");\n</script>').replace("</main>", '<div style="width:980px">x</div></main>'),
      },
    },
  ],
};
