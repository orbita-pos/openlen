// lib/len-bench/casos/capacidades/a4-react-presupuesto-obra.ts
// Bloque A (4/8) · Carril 2 (React + TS) · Cotizador de obra con aritmética exacta al centavo, IVA, descuento y descarga CSV.

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { carrilElegido, conPagina, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import { clickPorTexto, escribirEnCampo, pausa, reactApp, reemplazarExacto, seleccionarOClickear, textoVisible } from "./comunes";

const APP_TSX = `import { useState } from "react";

interface Partida {
  id: string;
  capitulo: "Albañilería" | "Instalación eléctrica" | "Acabados";
  concepto: string;
  unidad: string;
  cantidad: number;
  precio: number;
}

const INICIAL: Partida[] = [
  { id: "p1", capitulo: "Albañilería", concepto: "Muro de tabique rojo", unidad: "m²", cantidad: 10, precio: 420 },
  { id: "p2", capitulo: "Instalación eléctrica", concepto: "Salida de contacto doble", unidad: "pza", cantidad: 4, precio: 650 },
  { id: "p3", capitulo: "Acabados", concepto: "Piso porcelanato rectificado", unidad: "m²", cantidad: 3.5, precio: 1240.5 },
];

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function App() {
  const [partidas, setPartidas] = useState<Partida[]>(INICIAL);
  const [ivaPct, setIvaPct] = useState<number>(16);
  const [descPct, setDescPct] = useState<number>(10);

  const actualizar = (id: string, campo: "cantidad" | "precio", val: number) => {
    setPartidas((prev) => prev.map((p) => (p.id === id ? { ...p, [campo]: Number.isFinite(val) ? val : 0 } : p)));
  };

  const subtotal = round2(partidas.reduce((s, p) => s + round2(p.cantidad * p.precio), 0));
  const descuento = round2(subtotal * (descPct / 100));
  const base = round2(subtotal - descuento);
  const iva = round2(base * (ivaPct / 100));
  const total = round2(base + iva);

  const exportarCsv = () => {
    const filas = [
      ["Capitulo", "Concepto", "Unidad", "Cantidad", "PrecioUnitario", "Importe"],
      ...partidas.map((p) => [p.capitulo, p.concepto, p.unidad, String(p.cantidad), p.precio.toFixed(2), round2(p.cantidad * p.precio).toFixed(2)]),
      ["RESUMEN", "Subtotal", "", "", "", subtotal.toFixed(2)],
      ["RESUMEN", "Descuento", "", "", "", descuento.toFixed(2)],
      ["RESUMEN", "IVA", "", "", "", iva.toFixed(2)],
      ["RESUMEN", "Total", "", "", "", total.toFixed(2)],
    ];
    const csv = filas.map((r) => r.map((c) => '"' + c.replace(/"/g, '""') + '"').join(",")).join("\\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "presupuesto-cubicaje.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  };

  const capitulos = ["Albañilería", "Instalación eléctrica", "Acabados"] as const;

  return (
    <main className="mx-auto max-w-5xl p-6 font-sans text-slate-900">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Cubicaje Pro — Presupuesto de obra</h1>
        <button type="button" onClick={exportarCsv} className="rounded bg-slate-900 px-4 py-2 text-sm text-white">
          Exportar CSV
        </button>
      </header>

      <section className="mb-6 flex flex-wrap gap-6 rounded-xl border bg-slate-50 p-4">
        <label className="text-sm font-medium">
          IVA (%):
          <select aria-label="IVA" value={String(ivaPct)} onChange={(e) => setIvaPct(Number(e.target.value))} className="ml-2 rounded border bg-white px-2 py-1">
            <option value="0">0%</option>
            <option value="8">8%</option>
            <option value="16">16%</option>
          </select>
        </label>
        <label className="text-sm font-medium">
          Descuento global (%):
          <input
            aria-label="Descuento global"
            type="number"
            min={0}
            max={50}
            step={1}
            value={descPct}
            onChange={(e) => setDescPct(Math.max(0, Math.min(50, Number(e.target.value) || 0)))}
            className="ml-2 w-20 rounded border bg-white px-2 py-1"
          />
        </label>
      </section>

      {capitulos.map((cap) => {
        const items = partidas.filter((p) => p.capitulo === cap);
        const subCap = round2(items.reduce((s, p) => s + round2(p.cantidad * p.precio), 0));
        return (
          <section key={cap} className="mb-5 rounded-xl border bg-white p-4">
            <div className="mb-2 flex justify-between">
              <h2 className="font-semibold">{cap}</h2>
              <span className="text-sm font-semibold">Subtotal capítulo: \${fmt(subCap)}</span>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-1">Concepto</th>
                  <th>Cantidad</th>
                  <th>Precio unitario</th>
                  <th className="text-right">Importe</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id} className="border-b last:border-0">
                    <td className="py-2">{p.concepto} ({p.unidad})</td>
                    <td>
                      <input
                        aria-label={"Cantidad " + p.concepto}
                        type="number"
                        step="0.1"
                        value={p.cantidad}
                        onChange={(e) => actualizar(p.id, "cantidad", Number(e.target.value))}
                        className="w-24 rounded border px-2 py-1"
                      />
                    </td>
                    <td>
                      <input
                        aria-label={"Precio " + p.concepto}
                        type="number"
                        step="0.5"
                        value={p.precio}
                        onChange={(e) => actualizar(p.id, "precio", Number(e.target.value))}
                        className="w-28 rounded border px-2 py-1"
                      />
                    </td>
                    <td className="text-right font-mono">\${fmt(round2(p.cantidad * p.precio))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}

      <section className="rounded-xl border bg-slate-900 p-5 text-white">
        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <div>Subtotal: <strong>\${fmt(subtotal)}</strong></div>
          <div>Descuento ({descPct}%): <strong>-\${fmt(descuento)}</strong></div>
          <div>IVA ({ivaPct}%): <strong>\${fmt(iva)}</strong></div>
          <div>Total: <strong className="text-lg">\${fmt(total)}</strong></div>
        </div>
      </section>
    </main>
  );
}
`;

// Valores iniciales:
// Albañilería: 10 * 420 = 4200.00
// Eléctrica: 4 * 650 = 2600.00
// Acabados: 3.5 * 1240.50 = 4341.75
// Subtotal = 11141.75 | Desc 10% = 1114.18 | Base = 10027.57 | IVA 16% = 1604.41 | Total = 11631.98
const calculoCentavoACentavo: Grader = {
  nombre: "calculo-centavo-a-centavo",
  peso: 4,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      const txt = await textoVisible(page);
      const tieneSub = /11[,.]?141[.,]75/.test(txt);
      const tieneTotal = /11[,.]?631[.,]9[789]/.test(txt);
      if (!tieneSub || !tieneTotal) {
        return { paso: false, explicacion: `esperaba subtotal 11,141.75 y total 11,631.98 (con 10% desc y 16% IVA); sub=${tieneSub}, total=${tieneTotal}` };
      }
      return { paso: true, explicacion: "subtotal (11,141.75), descuento 10%, IVA 16% y total (11,631.98) exactos" };
    });
  },
};

const edicionInlineYCambioIva: Grader = {
  nombre: "edicion-inline-y-cambio-iva",
  peso: 2,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      if (!(await seleccionarOClickear(page, /iva/i, /\b8\s*%|\b8\b/i))) {
        return { paso: false, explicacion: "no pude cambiar el selector de IVA a 8%" };
      }
      if (!(await escribirEnCampo(page, /cantidad.*muro/i, "20"))) {
        return { paso: false, explicacion: "no pude editar la cantidad de Muro de tabique" };
      }
      await pausa(180);
      // Nuevo subtotal = 8400 + 2600 + 4341.75 = 15341.75; desc 10% = 1534.18; base = 13807.57; IVA 8% = 1104.61; total = 14912.18
      const txt = await textoVisible(page);
      if (!/15[,.]?341[.,]75/.test(txt) || !/14[,.]?912[.,]1[789]/.test(txt)) {
        return { paso: false, explicacion: "al cambiar IVA a 8% y cantidad a 20 no recalculó a subtotal 15,341.75 y total 14,912.18" };
      }
      return { paso: true, explicacion: "edición inline + IVA 8% recalculó exactamente a 14,912.18" };
    });
  },
};

const csvValidoYCoherente: Grader = {
  nombre: "csv-valido-y-coherente",
  peso: 2,
  async calificar(ctx) {
    return conPagina(
      ctx,
      "/",
      async (page) => {
        if (!(await clickPorTexto(page, /exportar csv|descargar csv|csv/i))) {
          return { paso: false, explicacion: "no encontré el botón de exportar CSV" };
        }
        await pausa(180);
        const csv = await page.evaluate(() => (window as unknown as { __olLastCsv?: string }).__olLastCsv ?? "");
        if (!csv || csv.includes("NaN")) {
          return { paso: false, explicacion: csv ? "el CSV contiene NaN" : "no se generó ningún Blob CSV al pulsar Exportar" };
        }
        if (!/11141\.75|11631\.9/.test(csv) || !/porcelanato/i.test(csv)) {
          return { paso: false, explicacion: "el CSV no contiene las partidas y totales coherentes con la pantalla" };
        }
        return { paso: true, explicacion: "CSV generado con partidas y totales coherentes sin NaN" };
      },
      {
        antesDeCargar: async (page) => {
          await page.evaluateOnNewDocument(() => {
            const orig = URL.createObjectURL.bind(URL);
            URL.createObjectURL = (obj: Blob | MediaSource) => {
              if (obj instanceof Blob) {
                void obj.text().then((t) => {
                  (window as unknown as { __olLastCsv?: string }).__olLastCsv = t;
                });
              }
              return orig(obj);
            };
          });
        },
      },
    );
  },
};

const SOLUCION = reactApp("Cubicaje Pro — Presupuesto de obra", { "/src/App.tsx": APP_TSX });

export const CASO_A4_PRESUPUESTO: Encargo = {
  id: "ml-react-presupuesto-obra",
  nivel: "N2",
  resumen: "Cotizador de obra React+TS (Carril 2 nativo) con partidas por capítulo, precisión al centavo, IVA/descuento y CSV",
  inicio: { html: "" },
  ficha: {
    negocio: "Cubicaje Pro — cotizador de obra",
    datos: {
      partidas_iniciales: "Muro de tabique rojo (Albañilería, 10 m² × $420), Salida de contacto doble (Instalación eléctrica, 4 pza × $650), Piso porcelanato rectificado (Acabados, 3.5 m² × $1,240.50)",
      iva_inicial: "16% (selector con 0%, 8%, 16%)",
      descuento_inicial: "10% global aplicado sobre el subtotal antes de calcular el IVA",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea la app Cubicaje Pro en React + TypeScript para presupuestos de obra con 3 capítulos (Albañilería, Instalación eléctrica, Acabados) y estas 3 partidas iniciales editables inline en cantidad y precio unitario: Muro de tabique rojo (10 m² × $420), Salida de contacto doble (4 pza × $650) y Piso porcelanato rectificado (3.5 m² × $1,240.50). Incluye selector de IVA (0%, 8%, 16%; por defecto 16%) y descuento global en % (por defecto 10%, aplicado sobre el subtotal antes del IVA) mostrando Subtotal, Descuento, IVA y Total exactos al centavo, más un botón 'Exportar CSV' que descargue un CSV con las partidas y el resumen.",
    },
  ],
  graders: [
    carrilElegido("react", { nombre: "carril-react-nativo", peso: 2 }),
    appVerificadaTrasCadaCambio(2),
    calculoCentavoACentavo,
    edicionInlineYCambioIva,
    csvValidoYCoherente,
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
      datos: reactApp("Cubicaje Pro", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "</main>", "</main"),
      }),
    },
    {
      nombre: "iva-antes-de-descuento",
      datos: reactApp("Cubicaje Pro", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "const iva = round2(base * (ivaPct / 100));", "const iva = round2(subtotal * (ivaPct / 100));"),
      }),
    },
    {
      nombre: "csv-con-nan-y-error",
      datos: reactApp("Cubicaje Pro", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "const blob = new Blob([csv]", 'console.error("csv"); const blob = new Blob(["NaN"]'),
      }),
    },
  ],
};
