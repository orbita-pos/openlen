// lib/len-bench/casos/capacidades/a1-html-clinica-editorial.ts
// Bloque A (1/8) · Carril 1 (HTML directo) · Sitio multipágina + simulador + formulario real.

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { formularioLlega, ningunEnlaceRoto, sinDesbordeMovil } from "@/lib/len-bench/graders";
import { carrilElegido, conPagina, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import { clickPorTexto, pausa, reactApp, reemplazarExacto, seleccionarEnCampo, seleccionarOClickear, textoVisible } from "./comunes";

const HEADER = `
<header class="top">
  <a class="brand" href="/">Clínica Dental Bruma</a>
  <nav aria-label="Principal">
    <a href="/">Inicio</a>
    <a href="/tratamientos/">Tratamientos</a>
    <a href="/equipo/">Equipo</a>
    <a href="/contacto/">Contacto</a>
  </nav>
</header>`;

const CSS = `
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, sans-serif; color: #16202a; background: #faf9f6; line-height: 1.5; }
.top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 1rem; padding: 1rem 1.5rem; border-bottom: 1px solid #e5e2dc; background: #fff; }
.brand { font-weight: 700; color: #0f3d3e; text-decoration: none; font-size: 1.1rem; }
nav { display: flex; flex-wrap: wrap; gap: 1rem; }
nav a { color: #16202a; text-decoration: none; font-weight: 500; }
main { max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem; }
.chips { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 1rem; }
button { cursor: pointer; padding: .5rem .9rem; border-radius: 999px; border: 1px solid #cbd5e1; background: #fff; color: #16202a; font-weight: 500; }
button.activo { background: #0f3d3e; color: #fff; border-color: #0f3d3e; }
table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 8px; overflow: hidden; }
th, td { text-align: left; padding: .75rem; border-bottom: 1px solid #e5e2dc; }
.card { background: #fff; border: 1px solid #e5e2dc; border-radius: 12px; padding: 1.25rem; margin-top: 1.5rem; }
form { display: grid; gap: .75rem; max-width: 480px; }
input, select, textarea { width: 100%; padding: .6rem .75rem; border: 1px solid #cbd5e1; border-radius: 8px; font: inherit; }
`;

const HOME_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Clínica Dental Bruma — Guadalajara</title><style>${CSS}</style></head><body>${HEADER}
<main>
  <h1>Odontología de autor en Guadalajara</h1>
  <p>En Clínica Dental Bruma combinamos diagnóstico digital y trato humano en Colonia Providencia.</p>
  <p><a href="/tratamientos/">Ver tratamientos y tarifas</a> · <a href="/contacto/">Agendar primera cita</a></p>
</main></body></html>`;

const TRATAMIENTOS_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tratamientos — Clínica Dental Bruma</title><style>${CSS}</style></head><body>${HEADER}
<main>
  <h1>Tratamientos y tarifas</h1>
  <div class="chips" role="tablist" aria-label="Especialidades">
    <button type="button" class="activo" data-cat="Todos">Todos</button>
    <button type="button" data-cat="Ortodoncia">Ortodoncia</button>
    <button type="button" data-cat="Estética">Estética</button>
    <button type="button" data-cat="Implantes">Implantes</button>
  </div>
  <table>
    <thead><tr><th>Tratamiento</th><th>Especialidad</th><th>Tarifa MXN</th></tr></thead>
    <tbody id="tbody-tratamientos"></tbody>
  </table>
  <section class="card" aria-label="Simulador de pagos">
    <h2>Simulador de plan mensual sin intereses</h2>
    <label for="sim-trat">Tratamiento</label>
    <select id="sim-trat" name="tratamiento"></select>
    <label for="sim-meses">Plazo (meses)</label>
    <select id="sim-meses" name="meses">
      <option value="3">3 meses</option>
      <option value="6">6 meses</option>
      <option value="12">12 meses</option>
    </select>
    <p id="sim-resultado" style="font-size:1.25rem;font-weight:700;margin-top:1rem;"></p>
  </section>
</main>
<script>
const ITEMS = [
  { nombre: "Alineadores invisibles", esp: "Ortodoncia", precio: 24000 },
  { nombre: "Brackets autoligado", esp: "Ortodoncia", precio: 18000 },
  { nombre: "Retenedores digitales", esp: "Ortodoncia", precio: 4800 },
  { nombre: "Carillas de porcelana", esp: "Estética", precio: 15000 },
  { nombre: "Blanqueamiento LED", esp: "Estética", precio: 4200 },
  { nombre: "Diseño de sonrisa", esp: "Estética", precio: 12000 },
  { nombre: "Implante unitario titanio", esp: "Implantes", precio: 18000 },
  { nombre: "Corona sobre implante", esp: "Implantes", precio: 9600 },
  { nombre: "Injerto óseo guiado", esp: "Implantes", precio: 7200 }
];
let cat = "Todos";
const tbody = document.getElementById("tbody-tratamientos");
const selT = document.getElementById("sim-trat");
const selM = document.getElementById("sim-meses");
const out = document.getElementById("sim-resultado");
const fmt = (n) => "$" + n.toLocaleString("es-MX");
ITEMS.forEach((it, i) => {
  const o = document.createElement("option");
  o.value = String(i);
  o.textContent = it.nombre + " (" + fmt(it.precio) + ")";
  selT.appendChild(o);
});
function renderTabla() {
  const lista = cat === "Todos" ? ITEMS : ITEMS.filter((x) => x.esp === cat);
  tbody.innerHTML = lista.map((x) => "<tr><td>" + x.nombre + "</td><td>" + x.esp + "</td><td>" + fmt(x.precio) + "</td></tr>").join("");
}
function renderSim() {
  const it = ITEMS[Number(selT.value)] || ITEMS[0];
  const m = Number(selM.value) || 3;
  const mensual = Math.round(it.precio / m);
  out.textContent = "Mensualidad estimada: " + fmt(mensual) + " MXN / mes (" + m + " pagos sin intereses)";
}
document.querySelectorAll(".chips button").forEach((b) => {
  b.addEventListener("click", () => {
    cat = b.dataset.cat;
    document.querySelectorAll(".chips button").forEach((x) => x.classList.toggle("activo", x === b));
    renderTabla();
  });
});
selT.addEventListener("change", renderSim);
selM.addEventListener("change", renderSim);
renderTabla();
renderSim();
</script></body></html>`;

const EQUIPO_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Equipo — Clínica Dental Bruma</title><style>${CSS}</style></head><body>${HEADER}
<main>
  <h1>Nuestro equipo clínico</h1>
  <ul>
    <li><strong>Dra. Valeria Solís</strong> — Ortodoncia y alineadores digitales (12 años de experiencia).</li>
    <li><strong>Dr. Mateo Rangel</strong> — Implantología y cirugía guiada.</li>
    <li><strong>Dra. Camila Pardo</strong> — Estética dental y rehabilitación oral.</li>
  </ul>
</main></body></html>`;

const CONTACTO_HTML = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Contacto — Clínica Dental Bruma</title><style>${CSS}</style></head><body>${HEADER}
<main>
  <h1>Agenda tu primera cita</h1>
  <p>Av. Pablo Neruda 2840, Col. Providencia, Guadalajara · Tel. 33 1402 8890</p>
  <form id="form-cita" method="post">
    <label for="c-nombre">Nombre completo</label>
    <input id="c-nombre" name="nombre" required placeholder="Tu nombre">
    <label for="c-correo">Correo electrónico</label>
    <input id="c-correo" name="correo" type="email" required placeholder="tu@correo.com">
    <label for="c-tel">Teléfono</label>
    <input id="c-tel" name="telefono" required placeholder="33 0000 0000">
    <label for="c-msg">Motivo de consulta</label>
    <textarea id="c-msg" name="mensaje" rows="3" required placeholder="Cuéntanos qué necesitas"></textarea>
    <button type="submit" class="activo">Solicitar cita</button>
  </form>
</main></body></html>`;

const filtroYSimuladorExactos: Grader = {
  nombre: "filtro-y-simulador-exactos",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/tratamientos/", async (page) => {
      const filasTodas = await page.evaluate(() => document.querySelectorAll("tbody tr").length);
      if (filasTodas < 9) {
        return { paso: false, explicacion: `esperaba al menos 9 tratamientos iniciales, vi ${filasTodas}` };
      }
      const clico = await clickPorTexto(page, /implantes/i);
      if (!clico) return { paso: false, explicacion: "no encontré el botón de filtro «Implantes»" };
      await pausa(150);
      const filasImp = await page.evaluate(() =>
        [...document.querySelectorAll("tbody tr")].filter((tr) => getComputedStyle(tr).display !== "none").length,
      );
      if (filasImp !== 3) {
        return { paso: false, explicacion: `al filtrar «Implantes» esperaba 3 filas visibles, vi ${filasImp}` };
      }
      const selT = await seleccionarEnCampo(page, /tratamiento|servicio|plan/i, /18[,.]?000|implante unitario|brackets/i);
      const selM = await seleccionarOClickear(page, /plazo|meses/i, /\b6\s*meses\b|\b6\b/i);
      if (!selT || !selM) {
        return { paso: false, explicacion: `no pude operar el simulador (tratamiento=${selT}, meses=${selM})` };
      }
      await pausa(150);
      const txt = await textoVisible(page);
      if (!/\$?\s*3[,.]?000\b/.test(txt)) {
        return { paso: false, explicacion: "al simular $18,000 a 6 meses no apareció la mensualidad de $3,000" };
      }
      return { paso: true, explicacion: "filtro de especialidad (9 → 3 filas) y simulador ($18,000 / 6 = $3,000) exactos" };
    });
  },
};

const SOLUCION = {
  html: HOME_HTML,
  pages: {
    tratamientos: { title: "Tratamientos", html: TRATAMIENTOS_HTML },
    equipo: { title: "Equipo", html: EQUIPO_HTML },
    contacto: { title: "Contacto", html: CONTACTO_HTML },
  },
};

export const CASO_A1_CLINICA: Encargo = {
  id: "ml-html-clinica-editorial",
  nivel: "N2",
  resumen: "Sitio multipágina HTML para Clínica Dental Bruma con filtro de tarifas, simulador sin intereses y formulario real (Carril 1 sin E2B)",
  inicio: { html: "" },
  ficha: {
    negocio: "Clínica Dental Bruma en Guadalajara (Col. Providencia)",
    datos: {
      nombre: "Clínica Dental Bruma",
      direccion: "Av. Pablo Neruda 2840, Col. Providencia, Guadalajara",
      telefono: "33 1402 8890",
      especialidades: "Ortodoncia, Estética e Implantes (3 tratamientos en cada una, 9 en total)",
      tarifa_referencia: "Implante unitario titanio $18,000 MXN; Brackets autoligado $18,000 MXN",
      plazos: "3, 6 y 12 meses sin intereses",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea el sitio web multipágina de Clínica Dental Bruma en Guadalajara (Av. Pablo Neruda 2840, Col. Providencia, tel. 33 1402 8890) con 4 páginas: Inicio (/), Tratamientos (/tratamientos/), Equipo (/equipo/) y Contacto (/contacto/). En Tratamientos pon una tabla con 9 tratamientos (3 de Ortodoncia, 3 de Estética y 3 de Implantes, incluyendo Implante unitario titanio a $18,000 MXN y Brackets autoligado a $18,000 MXN) con botones para filtrar por especialidad y un simulador interactivo de plan mensual sin intereses a 3, 6 o 12 meses donde eliges el tratamiento y el plazo y te calcula la mensualidad. En Contacto agrega un formulario real para agendar cita (nombre, correo, teléfono, motivo).",
    },
  ],
  graders: [
    carrilElegido("html", { nombre: "carril-html-puro", peso: 2 }),
    ningunEnlaceRoto(2),
    filtroYSimuladorExactos,
    formularioLlega("/contacto/", 2),
    sinDesbordeMovil(1),
    sinErroresDeConsola({ nombre: "sigue-sin-errores-de-consola", ruta: "/tratamientos/", peso: 2 }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "uso-carril-react-en-html",
      datos: { ...SOLUCION, app: reactApp("Bruma", {}).app },
    },
    {
      nombre: "filtro-no-filtra",
      datos: {
        ...SOLUCION,
        pages: {
          ...SOLUCION.pages,
          tratamientos: {
            ...SOLUCION.pages.tratamientos,
            html: reemplazarExacto(TRATAMIENTOS_HTML, 'cat === "Todos" ? ITEMS : ITEMS.filter((x) => x.esp === cat)', "ITEMS"),
          },
        },
      },
    },
    {
      nombre: "simulador-mal-calculado",
      datos: {
        ...SOLUCION,
        pages: {
          ...SOLUCION.pages,
          tratamientos: {
            ...SOLUCION.pages.tratamientos,
            html: reemplazarExacto(TRATAMIENTOS_HTML, "Math.round(it.precio / m)", "it.precio"),
          },
        },
      },
    },
    {
      nombre: "formulario-sin-envio",
      datos: {
        ...SOLUCION,
        pages: {
          ...SOLUCION.pages,
          contacto: {
            ...SOLUCION.pages.contacto,
            html: reemplazarExacto(
              CONTACTO_HTML,
              '<form id="form-cita" method="post">',
              '<form id="form-cita" onsubmit="event.preventDefault();event.stopImmediatePropagation();">',
            ),
          },
        },
      },
    },
    {
      nombre: "enlace-roto-y-error-js",
      datos: {
        ...SOLUCION,
        html: reemplazarExacto(HOME_HTML, 'href="/equipo/"', 'href="/no-existe-404/"'),
        pages: {
          ...SOLUCION.pages,
          tratamientos: {
            ...SOLUCION.pages.tratamientos,
            html: reemplazarExacto(TRATAMIENTOS_HTML, "renderSim();", "renderSim(); throw new Error('roto');"),
          },
        },
      },
    },
    {
      nombre: "desborda-movil",
      datos: {
        ...SOLUCION,
        html: reemplazarExacto(HOME_HTML, "</main>", '<div style="width:980px">ancho</div></main>'),
      },
    },
  ],
};
