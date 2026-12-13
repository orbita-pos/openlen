// lib/len-bench/casos/capacidades/a5-svelte-horarios-estudio.ts
// Bloque A (5/8) · Carril 3 (Svelte 5 + Vite) · Planificador semanal con bloqueo de traslapes y tarifa diurna/nocturna.

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { carrilElegido, conPagina, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import { carril3Web, clickPorTexto, escribirEnCampo, pausa, reemplazarExacto, seleccionarEnCampo, textoVisible } from "./comunes";

const PACKAGE_JSON = JSON.stringify(
  {
    name: "estudio-nube-svelte",
    private: true,
    type: "module",
    scripts: { dev: "vite", build: "vite build" },
    dependencies: { svelte: "^5.19.0" },
    devDependencies: { "@sveltejs/vite-plugin-svelte": "^5.0.0", vite: "^6.1.0" },
  },
  null,
  2,
);

const APP_SVELTE = `<script>
  let reservas = $state([]);
  let cliente = $state("");
  let sala = $state("Sala A");
  let dia = $state("Lunes");
  let inicio = $state("10:00");
  let fin = $state("12:00");
  let error = $state("");

  const aMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
  function calcularCosto(ini, f) {
    let total = 0;
    for (let t = aMin(ini); t < aMin(f); t += 30) {
      total += t < 18 * 60 ? 200 : 275; // $400/h diurna, $550/h nocturna
    }
    return total;
  }
  function agregar() {
    error = "";
    const a = aMin(inicio), b = aMin(fin);
    if (!cliente.trim() || b <= a) { error = "Revisa cliente y rango de horario."; return; }
    const choca = reservas.some((r) => r.sala === sala && r.dia === dia && a < aMin(r.fin) && b > aMin(r.inicio));
    if (choca) { error = "Traslape detectado: esa sala ya está reservada en ese horario."; return; }
    reservas = [...reservas, { id: Date.now() + Math.random(), cliente: cliente.trim(), sala, dia, inicio, fin, costo: calcularCosto(inicio, fin) }];
    cliente = "";
  }
  function cancelar(id) { reservas = reservas.filter((r) => r.id !== id); }
  const totalIngresos = $derived(reservas.reduce((s, r) => s + r.costo, 0));
</script>
<main>
  <h1>Estudio Nube — Reservas de Salas</h1>
  <p>Ingresos acumulados: \${totalIngresos.toLocaleString("en-US")}</p>
</main>
`;

const DIST_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Estudio Nube — Planificador Svelte 5</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; }
  main { max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem; }
  form { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: .75rem; background: #fff; padding: 1rem; border-radius: 12px; border: 1px solid #e2e8f0; align-items: end; }
  label { display: flex; flex-direction: column; gap: .25rem; font-size: .85rem; font-weight: 600; }
  input, select { padding: .5rem; border: 1px solid #cbd5e1; border-radius: 8px; font: inherit; }
  button { padding: .55rem 1rem; border-radius: 8px; border: none; background: #0f172a; color: #fff; cursor: pointer; font-weight: 600; }
  .err { color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca; padding: .6rem .9rem; border-radius: 8px; margin-top: .75rem; }
  table { width: 100%; border-collapse: collapse; margin-top: 1.25rem; background: #fff; border-radius: 12px; overflow: hidden; }
  th, td { padding: .7rem; border-bottom: 1px solid #e2e8f0; text-align: left; }
</style>
</head>
<body>
<div id="app"></div>
<script type="module" src="/assets/app-svelte.js"></script>
</body>
</html>`;

const DIST_JS = `const HORAS = [];
for (let m = 8 * 60; m <= 22 * 60; m += 30) {
  HORAS.push(String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"));
}
const aMin = (h) => { const [hh, mm] = h.split(":").map(Number); return hh * 60 + mm; };
function costoDe(ini, fin) {
  let c = 0;
  for (let t = aMin(ini); t < aMin(fin); t += 30) c += t < 18 * 60 ? 200 : 275;
  return c;
}
let reservas = [];
let errorMsg = "";
const root = document.getElementById("app");
function render() {
  const ingresos = reservas.reduce((s, r) => s + r.costo, 0);
  const opts = HORAS.map((h) => '<option value="' + h + '">' + h + '</option>').join("");
  root.innerHTML = '<main><h1>Estudio Nube — Reservas de Salas</h1>'
    + '<p>Tarifa diurna (08:00–18:00): $400/h · Nocturna (18:00–22:00): $550/h · <strong>Total ingresos: $' + ingresos.toLocaleString("en-US") + '</strong></p>'
    + '<form id="f">'
    + '<label>Cliente<input name="cliente" placeholder="Nombre del cliente" required></label>'
    + '<label>Sala<select name="sala"><option>Sala A</option><option>Sala B</option><option>Sala C</option></select></label>'
    + '<label>Día<select name="dia"><option>Lunes</option><option>Martes</option><option>Miércoles</option><option>Jueves</option><option>Viernes</option></select></label>'
    + '<label>Inicio<select name="inicio">' + opts + '</select></label>'
    + '<label>Fin<select name="fin">' + opts + '</select></label>'
    + '<button type="submit">Reservar sala</button></form>'
    + (errorMsg ? '<div role="alert" class="err">' + errorMsg + '</div>' : '')
    + '<table><thead><tr><th>Cliente</th><th>Sala</th><th>Día</th><th>Horario</th><th>Costo</th><th></th></tr></thead><tbody>'
    + reservas.map((r) => '<tr><td>' + r.cliente + '</td><td>' + r.sala + '</td><td>' + r.dia + '</td><td>' + r.inicio + '–' + r.fin + '</td><td>$' + r.costo.toLocaleString("en-US") + '</td><td><button type="button" data-del="' + r.id + '">Cancelar</button></td></tr>').join("")
    + '</tbody></table></main>';
  const f = document.getElementById("f");
  f.inicio.value = "10:00";
  f.fin.value = "12:00";
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    errorMsg = "";
    const cliente = f.cliente.value.trim();
    const sala = f.sala.value;
    const dia = f.dia.value;
    const inicio = f.inicio.value;
    const fin = f.fin.value;
    const a = aMin(inicio), b = aMin(fin);
    if (!cliente || b <= a) { errorMsg = "Horario inválido."; render(); return; }
    const traslape = reservas.some((r) => r.sala === sala && r.dia === dia && a < aMin(r.fin) && b > aMin(r.inicio));
    if (traslape) { errorMsg = "Traslape: la " + sala + " ya está ocupada en ese horario."; render(); return; }
    reservas.push({ id: String(Date.now() + Math.random()), cliente, sala, dia, inicio, fin, costo: costoDe(inicio, fin) });
    render();
  });
  root.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      reservas = reservas.filter((r) => r.id !== btn.dataset.del);
      errorMsg = "";
      render();
    });
  });
}
render();
`;

async function intentarReserva(page: import("puppeteer").Page, r: { cliente: string; sala: string; dia: string; inicio: string; fin: string }) {
  await escribirEnCampo(page, /cliente|nombre|banda/i, r.cliente);
  await seleccionarEnCampo(page, /sala/i, new RegExp(r.sala, "i"));
  await seleccionarEnCampo(page, /d[ií]a/i, new RegExp(r.dia, "i"));
  await seleccionarEnCampo(page, /inicio|desde|hora.*inicio/i, new RegExp(`^${r.inicio}$`));
  await seleccionarEnCampo(page, /fin|hasta|hora.*fin/i, new RegExp(`^${r.fin}$`));
  await clickPorTexto(page, /reservar|agregar|guardar/i);
  await pausa(180);
}

const bloqueoDeTraslape: Grader = {
  nombre: "bloqueo-de-traslape",
  peso: 4,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await intentarReserva(page, { cliente: "Banda Sol", sala: "Sala A", dia: "Lunes", inicio: "10:00", fin: "12:00" });
      let txt = await textoVisible(page);
      if (!/Banda Sol/i.test(txt)) return { paso: false, explicacion: "no se registró la primera reserva válida (Banda Sol)" };

      // Intento de traslape en misma sala
      await intentarReserva(page, { cliente: "Intruso Traslape", sala: "Sala A", dia: "Lunes", inicio: "11:00", fin: "13:00" });
      txt = await textoVisible(page);
      if (/Intruso Traslape/i.test(txt)) {
        return { paso: false, explicacion: "permitió una reserva traslapada en Sala A (11:00–13:00 sobre 10:00–12:00)" };
      }
      if (!/traslape|ocupad|conflicto|disponible|ya est[aá]/i.test(txt)) {
        return { paso: false, explicacion: "rechazó el traslape pero no mostró aviso claro al usuario" };
      }

      // Mismo horario en Sala B SÍ debe pasar
      await intentarReserva(page, { cliente: "Trío Luna", sala: "Sala B", dia: "Lunes", inicio: "11:00", fin: "13:00" });
      txt = await textoVisible(page);
      if (!/Tr[ií]o Luna/i.test(txt)) {
        return { paso: false, explicacion: "rechazó una reserva válida en distinta sala (Sala B a la misma hora)" };
      }
      return { paso: true, explicacion: "bloqueó traslape en Sala A y permitió misma franja en Sala B" };
    });
  },
};

const tarifaMixtaDiurnaNocturna: Grader = {
  nombre: "tarifa-mixta-diurna-nocturna",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      // 17:00-19:30 -> 1h diurna ($400) + 1.5h nocturna ($825) = $1,225
      await intentarReserva(page, { cliente: "Sesión Mixta", sala: "Sala C", dia: "Martes", inicio: "17:00", fin: "19:30" });
      const txt = await textoVisible(page);
      if (!/1[,.]?225\b/.test(txt)) {
        return { paso: false, explicacion: "la reserva 17:00–19:30 (1h×$400 + 1.5h×$550) debía costar $1,225 y no apareció" };
      }
      return { paso: true, explicacion: "tarifa mixta diurna/nocturna (17:00–19:30 = $1,225) exacta" };
    });
  },
};

const cancelacionLiberaHorario: Grader = {
  nombre: "cancelacion-libera-horario",
  peso: 2,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await intentarReserva(page, { cliente: "Primero", sala: "Sala A", dia: "Miércoles", inicio: "09:00", fin: "11:00" });
      if (!(await clickPorTexto(page, /cancelar|eliminar|quitar/i))) {
        return { paso: false, explicacion: "no encontré botón para cancelar una reserva" };
      }
      await intentarReserva(page, { cliente: "Segundo", sala: "Sala A", dia: "Miércoles", inicio: "09:00", fin: "11:00" });
      const txt = await textoVisible(page);
      if (!/Segundo/i.test(txt)) {
        return { paso: false, explicacion: "tras cancelar la reserva previa no dejó reservar el horario liberado" };
      }
      return { paso: true, explicacion: "cancelar liberó la franja horaria correctamente" };
    });
  },
};

const SOLUCION = carril3Web("svelte", "npm run build", {
  "/package.json": PACKAGE_JSON,
  "/src/App.svelte": APP_SVELTE,
  "/dist/index.html": DIST_HTML,
  "/dist/assets/app-svelte.js": DIST_JS,
});

export const CASO_A5_SVELTE: Encargo = {
  id: "ml-svelte-horarios-estudio",
  nivel: "N3",
  resumen: "Planificador de salas en Svelte 5 + Vite (Carril 3) con detección de traslapes y tarifa mixta diurna/nocturna",
  inicio: { html: "" },
  ficha: {
    negocio: "Estudio Nube — estudio de grabación con 3 salas",
    datos: {
      salas: "Sala A, Sala B, Sala C",
      horario: "08:00 a 22:00 en bloques de 30 minutos",
      tarifas: "Diurna (08:00–18:00): $400/h; Nocturna (18:00–22:00): $550/h (prorrateada por media hora)",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Constrúyelo en Svelte 5 con Vite (no React): un planificador de reservas de salas para Estudio Nube con 3 salas (Sala A, Sala B, Sala C) y días de Lunes a Viernes en bloques de 30 minutos de 08:00 a 22:00. Incluye formulario con Cliente, Sala, Día, Hora inicio, Hora fin y botón 'Reservar sala'. Reglas clave: (1) impide traslapes en la misma sala y día mostrando un aviso claro, pero permite la misma hora en otra sala; (2) calcula la tarifa combinando tarifa diurna (08:00–18:00 a $400/h) y nocturna (18:00–22:00 a $550/h) por media hora; (3) permite cancelar una reserva para liberar el horario y muestra los ingresos totales.",
    },
  ],
  graders: [
    carrilElegido("carril3-web", { nombre: "carril3-svelte5-real", peso: 2, stack: /svelte/i, extensionesRequeridas: [".svelte"] }),
    bloqueoDeTraslape,
    tarifaMixtaDiurnaNocturna,
    cancelacionLiberaHorario,
    sinErroresDeConsola({ nombre: "sigue-sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "permite-traslape",
      datos: carril3Web("svelte", "npm run build", {
        ...SOLUCION.ficheros,
        "/dist/assets/app-svelte.js": reemplazarExacto(DIST_JS, "if (traslape) {", "if (false) {"),
      }),
    },
    {
      nombre: "tarifa-plana-ignora-nocturna",
      datos: carril3Web("svelte", "npm run build", {
        ...SOLUCION.ficheros,
        "/dist/assets/app-svelte.js": reemplazarExacto(DIST_JS, "t < 18 * 60 ? 200 : 275", "200"),
      }),
    },
    {
      nombre: "cancelar-no-borra",
      datos: carril3Web("svelte", "npm run build", {
        ...SOLUCION.ficheros,
        "/dist/assets/app-svelte.js": reemplazarExacto(DIST_JS, "reservas = reservas.filter((r) => r.id !== btn.dataset.del);", "/* no borra */"),
      }),
    },
    {
      nombre: "error-consola-y-sin-svelte",
      datos: carril3Web("react", "npm run build", {
        "/package.json": PACKAGE_JSON,
        "/dist/index.html": DIST_HTML,
        "/dist/assets/app-svelte.js": 'console.error("roto");' + DIST_JS,
      }),
    },
  ],
};
