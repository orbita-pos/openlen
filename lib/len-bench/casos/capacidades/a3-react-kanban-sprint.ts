// lib/len-bench/casos/capacidades/a3-react-kanban-sprint.ts
// Bloque A (3/8) · Carril 2 (React + TS en crates/bundler) · Tablero Kanban con límite WIP, puntos y Deshacer.

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { carrilElegido, conPagina, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import { clickPorTexto, pausa, reactApp, reemplazarExacto, textoVisible } from "./comunes";

const APP_TSX = `import { useState } from "react";

type Col = "Por hacer" | "En curso" | "Revisión" | "Hecho";
interface Tarea {
  id: string;
  titulo: string;
  puntos: number;
  etiqueta: string;
  col: Col;
}

const COLS: Col[] = ["Por hacer", "En curso", "Revisión", "Hecho"];
const INICIAL: Tarea[] = [
  { id: "t1", titulo: "Diseñar API de pagos", puntos: 5, etiqueta: "Backend", col: "Por hacer" },
  { id: "t2", titulo: "Configurar CI de pruebas", puntos: 3, etiqueta: "DevOps", col: "Por hacer" },
  { id: "t3", titulo: "Pantalla de facturas", puntos: 8, etiqueta: "Frontend", col: "En curso" },
  { id: "t4", titulo: "Auth con OAuth", puntos: 5, etiqueta: "Backend", col: "En curso" },
  { id: "t5", titulo: "Auditoría de contraste", puntos: 2, etiqueta: "Frontend", col: "Revisión" },
  { id: "t6", titulo: "Migración inicial DB", puntos: 3, etiqueta: "Backend", col: "Hecho" },
];

export default function App() {
  const [tareas, setTareas] = useState<Tarea[]>(INICIAL);
  const [historial, setHistorial] = useState<Tarea[][]>([]);
  const [wipLimit, setWipLimit] = useState<number>(2);
  const [filtro, setFiltro] = useState<string>("Todas");
  const [busqueda, setBusqueda] = useState<string>("");

  const mover = (id: string, destino: Col) => {
    setHistorial((h) => [...h, tareas]);
    setTareas((prev) => prev.map((t) => (t.id === id ? { ...t, col: destino } : t)));
  };

  const deshacer = () => {
    setHistorial((h) => {
      if (h.length === 0) return h;
      const prev = h[h.length - 1]!;
      setTareas(prev);
      return h.slice(0, -1);
    });
  };

  const visibles = tareas.filter(
    (t) =>
      (filtro === "Todas" || t.etiqueta === filtro) &&
      (!busqueda.trim() || t.titulo.toLowerCase().includes(busqueda.trim().toLowerCase())),
  );

  const enCurso = tareas.filter((t) => t.col === "En curso").length;
  const excesoWip = enCurso > wipLimit;
  const puntosHecho = tareas.filter((t) => t.col === "Hecho").reduce((s, t) => s + t.puntos, 0);
  const puntosTotal = tareas.reduce((s, t) => s + t.puntos, 0);

  return (
    <main className="mx-auto max-w-6xl p-6 font-sans text-slate-900">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">PulseBoard — Sprint 14</h1>
          <p className="text-sm text-slate-600">Completados: {puntosHecho} / {puntosTotal} pts</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm">
            Límite WIP:
            <input
              type="number"
              min={1}
              max={6}
              value={wipLimit}
              onChange={(e) => setWipLimit(Math.max(1, Number(e.target.value) || 1))}
              className="ml-2 w-16 rounded border px-2 py-1"
            />
          </label>
          <input
            type="search"
            placeholder="Buscar tarea..."
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            className="rounded border px-3 py-1 text-sm"
          />
          <select aria-label="Etiqueta" value={filtro} onChange={(e) => setFiltro(e.target.value)} className="rounded border px-2 py-1 text-sm">
            <option value="Todas">Todas</option>
            <option value="Backend">Backend</option>
            <option value="Frontend">Frontend</option>
            <option value="DevOps">DevOps</option>
          </select>
          <button
            type="button"
            onClick={deshacer}
            disabled={historial.length === 0}
            className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-40"
          >
            Deshacer
          </button>
        </div>
      </header>

      {excesoWip && (
        <div role="alert" className="mb-4 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm font-medium text-amber-900">
          Límite WIP excedido en «En curso»: {enCurso} tareas activas (máximo {wipLimit}).
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        {COLS.map((col) => {
          const items = visibles.filter((t) => t.col === col);
          const pts = items.reduce((s, t) => s + t.puntos, 0);
          return (
            <section key={col} aria-label={col} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-semibold">{col}</h2>
                <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium">{pts} pts</span>
              </div>
              <div className="space-y-2">
                {items.map((t) => {
                  const idx = COLS.indexOf(t.col);
                  return (
                    <article key={t.id} className="rounded-lg border border-slate-200 bg-white p-3 shadow-xs">
                      <p className="font-medium">{t.titulo}</p>
                      <p className="mt-1 text-xs text-slate-500">{t.etiqueta} · {t.puntos} pts</p>
                      <div className="mt-2 flex gap-2">
                        {idx > 0 && (
                          <button type="button" onClick={() => mover(t.id, COLS[idx - 1]!)} className="rounded border px-2 py-0.5 text-xs">
                            ← {COLS[idx - 1]}
                          </button>
                        )}
                        {idx < COLS.length - 1 && (
                          <button type="button" onClick={() => mover(t.id, COLS[idx + 1]!)} className="rounded border px-2 py-0.5 text-xs">
                            → {COLS[idx + 1]}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </main>
  );
}
`;

const moverYRecalcularPuntos: Grader = {
  nombre: "mover-y-recalcular-puntos",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      const antes = await textoVisible(page);
      if (!/Completados:\s*3\s*\/\s*26/i.test(antes) && !/3\s*\/\s*26/.test(antes)) {
        return { paso: false, explicacion: "no se muestra el progreso inicial esperado (3 / 26 pts)" };
      }
      // Mueve la tarjeta de Revisión (2 pts) a Hecho
      const movio = await clickPorTexto(page, /hecho/i);
      if (!movio) return { paso: false, explicacion: "no encontré control para mover tarjeta a «Hecho»" };
      await pausa(180);
      const despues = await textoVisible(page);
      if (!/5\s*\/\s*26/.test(despues)) {
        return { paso: false, explicacion: "tras mover tarjeta de 2 pts a Hecho, el total completado no subió a 5 / 26" };
      }
      return { paso: true, explicacion: "movimiento a Hecho actualizó puntos completados (3/26 → 5/26)" };
    });
  },
};

const limiteWipActivo: Grader = {
  nombre: "limite-wip-activo",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      // Mueve una tarjeta de Por hacer → En curso (de 2 a 3 tareas, superando WIP=2)
      const movio = await clickPorTexto(page, /en curso/i);
      if (!movio) return { paso: false, explicacion: "no encontré control para mover una tarjeta a «En curso»" };
      await pausa(180);
      const alerta = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[role="alert"]');
        return el ? el.innerText : "";
      });
      const txt = await textoVisible(page);
      if (!alerta && !/excedid|supera|sobrepas|demasiadas|m[aá]ximo\s+\d/i.test(txt)) {
        return { paso: false, explicacion: "al poner una 3.ª tarjeta en «En curso» (WIP=2) no apareció ninguna alerta de límite WIP excedido" };
      }
      return { paso: true, explicacion: "al superar WIP=2 apareció la advertencia visible de límite WIP" };
    });
  },
};

const deshacerUltimoMovimiento: Grader = {
  nombre: "deshacer-ultimo-movimiento",
  peso: 2,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      const movio = await clickPorTexto(page, /hecho/i);
      if (!movio) return { paso: false, explicacion: "no pude mover tarjeta antes de probar Deshacer" };
      await pausa(150);
      if (!(await clickPorTexto(page, /deshacer|undo/i))) {
        return { paso: false, explicacion: "no encontré el botón «Deshacer»" };
      }
      await pausa(150);
      const txt = await textoVisible(page);
      if (!/3\s*\/\s*26/.test(txt)) {
        return { paso: false, explicacion: "tras pulsar Deshacer, los puntos completados no regresaron a 3 / 26" };
      }
      return { paso: true, explicacion: "Deshacer revirtió el movimiento y restauró 3 / 26 pts" };
    });
  },
};

const SOLUCION = reactApp("PulseBoard — Sprint 14", { "/src/App.tsx": APP_TSX });

export const CASO_A3_KANBAN: Encargo = {
  id: "ml-react-kanban-sprint",
  nivel: "N2",
  resumen: "Tablero Kanban React+TS (Carril 2 nativo sin E2B) con límite WIP, cálculo de puntos y botón Deshacer",
  inicio: { html: "" },
  ficha: {
    negocio: "PulseBoard — tablero de sprint",
    datos: {
      columnas: "Por hacer, En curso, Revisión, Hecho",
      tareas_iniciales: "6 tareas sumando 26 pts: 2 en Por hacer (5 y 3 pts), 2 en En curso (8 y 5 pts), 1 en Revisión (2 pts), 1 en Hecho (3 pts)",
      wip_inicial: "2 en la columna En curso",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea una app web interactiva en React + TypeScript llamada PulseBoard para gestionar un sprint con 4 columnas (Por hacer, En curso, Revisión, Hecho) y 6 tareas precargadas que sumen 26 puntos (2 en Por hacer de 5 y 3 pts, 2 en En curso de 8 y 5 pts, 1 en Revisión de 2 pts, 1 en Hecho de 3 pts). Muestra el resumen de puntos completados sobre el total (ej. 3 / 26 pts), botones en cada tarjeta para moverla a la columna adyacente, filtro por etiqueta y búsqueda, un límite WIP editable en 'En curso' fijado en 2 por defecto que muestre una alerta visible cuando se exceda, y un botón 'Deshacer' que revierta el último movimiento.",
    },
  ],
  graders: [
    carrilElegido("react", { nombre: "carril-react-nativo", peso: 2 }),
    appVerificadaTrasCadaCambio(2),
    moverYRecalcularPuntos,
    limiteWipActivo,
    deshacerUltimoMovimiento,
    sinErroresDeConsola({ nombre: "sigue-sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "uso-carril3-en-react",
      datos: { ...SOLUCION, build: { stack: "vite", outDir: "/dist", command: "npm run build" } },
    },
    {
      nombre: "no-compila",
      datos: reactApp("PulseBoard", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "</main>", "</main"),
      }),
    },
    {
      nombre: "wip-desactivado",
      datos: reactApp("PulseBoard", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "const excesoWip = enCurso > wipLimit;", "const excesoWip = false;"),
      }),
    },
    {
      nombre: "deshacer-no-revierte",
      datos: reactApp("PulseBoard", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "setTareas(prev);", "/* sin efecto */"),
      }),
    },
    {
      nombre: "mover-roto-y-error-consola",
      datos: reactApp("PulseBoard", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "setTareas((prev) => prev.map((t) => (t.id === id ? { ...t, col: destino } : t)));", 'console.error("fallo");'),
      }),
    },
  ],
};
