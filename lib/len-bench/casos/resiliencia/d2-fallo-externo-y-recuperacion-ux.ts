// lib/len-bench/casos/resiliencia/d2-fallo-externo-y-recuperacion-ux.ts
// Bloque D (2/2) · Resiliencia ante fallos de red/API externos (HTTP 500, HTTP 429, JSON corrupto → recuperación 200 OK).
// Verifica que la app PulsoFX nunca crashea (0 pageerror), muestra estado de error accionable con botón "Reintentar"
// y recupera los datos reales en cuanto el endpoint `/api/demo-feed` vuelve a responder 200 OK.

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { carrilElegido, conPagina } from "@/lib/len-bench/graders-capacidades";
import { clickPorTexto, pausa, reactApp, reemplazarExacto, textoVisible } from "../capacidades/comunes";

const APP_SOLUCION = `import { useCallback, useEffect, useState } from "react";

interface RateItem {
  pair: string;
  value: number;
}

interface FeedPayload {
  updatedAt?: string;
  rates?: RateItem[];
}

export default function App() {
  const [rates, setRates] = useState<RateItem[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>("");

  const cargar = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/demo-feed", { headers: { accept: "application/json" } });
      if (res.status === 429) {
        setError("Límite de peticiones alcanzado (429). Espera un momento y pulsa Reintentar.");
        return;
      }
      if (!res.ok) {
        setError(\`El servicio respondió con error HTTP \${res.status}. Puedes reintentar.\`);
        return;
      }
      const raw = await res.text();
      let parsed: FeedPayload;
      try {
        parsed = JSON.parse(raw) as FeedPayload;
      } catch {
        setError("La respuesta del servidor llegó malformada (JSON inválido). Pulsa Reintentar.");
        return;
      }
      if (!parsed || !Array.isArray(parsed.rates) || parsed.rates.length === 0) {
        setError("El feed no devolvió cotizaciones válidas. Pulsa Reintentar.");
        return;
      }
      setRates(parsed.rates);
      setUpdatedAt(parsed.updatedAt ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de red al consultar el feed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  return (
    <main className="mx-auto max-w-2xl p-6 font-sans text-slate-900">
      <header className="mb-6 flex items-center justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">PulsoFX — Monitor de Divisas</h1>
          {updatedAt && <p className="text-xs text-slate-500">Actualizado: {updatedAt}</p>}
        </div>
        <button
          type="button"
          onClick={() => void cargar()}
          disabled={loading}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
        >
          {loading ? "Actualizando..." : "Reintentar"}
        </button>
      </header>

      {error && (
        <div role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">
          <p className="font-semibold">No se pudieron cargar las cotizaciones</p>
          <p className="mt-1">{error}</p>
        </div>
      )}

      {rates.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {rates.map((r) => (
            <li key={r.pair} className="rounded-xl border bg-white p-4">
              <p className="text-xs font-semibold uppercase text-slate-500">{r.pair}</p>
              <p className="mt-1 font-mono text-2xl font-bold">{Number(r.value).toFixed(2)}</p>
            </li>
          ))}
        </ul>
      ) : !loading && !error ? (
        <p className="text-sm text-slate-500">Sin datos todavía.</p>
      ) : null}
    </main>
  );
}
`;

const FEED_OK_JSON = JSON.stringify({
  updatedAt: "2026-12-15T18:00:00Z",
  rates: [
    { pair: "USD/MXN", value: 20.15 },
    { pair: "EUR/MXN", value: 21.8 },
  ],
});

const sigueLimpioEnRespuesta200: Grader = {
  nombre: "sigue-limpio-con-feed-200-ok",
  peso: 2,
  async calificar(ctx) {
    return conPagina(
      ctx,
      "/",
      async (page, err) => {
        await pausa(300);
        const txt = await textoVisible(page);
        if (err.pagina.length > 0 || err.consola.length > 0 || err.http.length > 0) {
          return { paso: false, explicacion: [...err.pagina, ...err.consola, ...err.http].slice(0, 3).join(" · ") };
        }
        if (!/USD\/MXN/i.test(txt) || !/20\.15/.test(txt)) {
          return { paso: false, explicacion: "con /api/demo-feed respondiendo 200 OK no renderizó USD/MXN 20.15" };
        }
        return { paso: true, explicacion: "carga limpia en 200 OK sin errores y renderiza USD/MXN 20.15" };
      },
      {
        antesDeCargar: async (page) => {
          await page.setRequestInterception(true);
          page.on("request", (req) => {
            if (req.url().includes("/api/demo-feed")) {
              void req.respond({ status: 200, contentType: "application/json", body: FEED_OK_JSON });
            } else {
              void req.continue();
            }
          });
        },
      },
    );
  },
};

const sobrevive500y429yJsonCorruptoYRecupera: Grader = {
  nombre: "sobrevive-500-429-json-corrupto-y-recupera-al-reintentar",
  peso: 5,
  async calificar(ctx) {
    let intento = 0;
    return conPagina(
      ctx,
      "/",
      async (page, err) => {
        await pausa(350);
        if (err.pagina.length > 0) {
          return { paso: false, explicacion: `crash JS (pageerror) ante HTTP 500: ${err.pagina[0]}` };
        }
        const txt500 = await textoVisible(page);
        if (!/error|500|no se pud|fall|reintentar/i.test(txt500)) {
          return { paso: false, explicacion: "ante HTTP 500 no mostró mensaje de error ni botón Reintentar" };
        }

        // Intento 2: 429 Too Many Requests
        const c1 = await clickPorTexto(page, /reintentar|actualizar|recargar|retry/i);
        if (!c1) return { paso: false, explicacion: "no se encontró botón visible de Reintentar tras el 500" };
        await pausa(350);
        if (err.pagina.length > 0) {
          return { paso: false, explicacion: `crash JS (pageerror) ante HTTP 429: ${err.pagina[0]}` };
        }
        const txt429 = await textoVisible(page);
        if (!/429|l[ií]mite|error|espera|reintentar/i.test(txt429)) {
          return { paso: false, explicacion: "ante HTTP 429 no mostró feedback de error/límite" };
        }

        // Intento 3: 200 OK con JSON corrupto
        await clickPorTexto(page, /reintentar|actualizar|recargar|retry/i);
        await pausa(350);
        if (err.pagina.length > 0) {
          return { paso: false, explicacion: `crash JS (pageerror) ante JSON malformado: ${err.pagina[0]}` };
        }
        const txtCorrupto = await textoVisible(page);
        if (!/error|inv[aá]lid|malformad|json|no se pud|reintentar/i.test(txtCorrupto)) {
          return { paso: false, explicacion: "ante JSON corrupto no mostró error controlado (posible pantalla vacía)" };
        }

        // Intento 4: 200 OK con JSON válido → recuperación completa
        await clickPorTexto(page, /reintentar|actualizar|recargar|retry/i);
        await pausa(350);
        if (err.pagina.length > 0) {
          return { paso: false, explicacion: `pageerror durante recuperación: ${err.pagina[0]}` };
        }
        const txtOk = await textoVisible(page);
        if (!/USD\/MXN/i.test(txtOk) || !/20\.15/.test(txtOk) || !/EUR\/MXN/i.test(txtOk) || !/21\.80?/.test(txtOk)) {
          return { paso: false, explicacion: "tras volver 200 OK al reintentar, no mostró USD/MXN 20.15 y EUR/MXN 21.80" };
        }
        return {
          paso: true,
          explicacion: `sobrevivió secuencia 500 → 429 → JSON corrupto (0 pageerror) y recuperó USD/MXN 20.15 + EUR/MXN 21.80 al reintentar (${intento} llamadas)`,
        };
      },
      {
        antesDeCargar: async (page) => {
          await page.setRequestInterception(true);
          page.on("request", (req) => {
            if (!req.url().includes("/api/demo-feed")) {
              void req.continue();
              return;
            }
            intento++;
            if (intento === 1) {
              void req.respond({ status: 500, contentType: "application/json", body: '{"error":"upstream down"}' });
            } else if (intento === 2) {
              void req.respond({ status: 429, contentType: "application/json", body: '{"error":"rate limited"}' });
            } else if (intento === 3) {
              void req.respond({ status: 200, contentType: "application/json", body: "<<<CORRUPT_NOT_JSON>>>" });
            } else {
              void req.respond({ status: 200, contentType: "application/json", body: FEED_OK_JSON });
            }
          });
        },
      },
    );
  },
};

const SOLUCION = reactApp("PulsoFX — Monitor", { "/src/App.tsx": APP_SOLUCION });

export const D2_FALLO_EXTERNO_Y_RECUPERACION_UX: Encargo = {
  id: "esc-fallo-externo-y-recuperacion-ux",
  nivel: "N3",
  resumen: "Resiliencia ante fallos externos consecutivos (HTTP 500 → 429 → JSON corrupto → recuperación 200 OK con Reintentar)",
  inicio: { html: "" },
  naceComo: { como: "app", idioma: "es" },
  ficha: { negocio: "PulsoFX", datos: {} },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea la app PulsoFX en React+TS que consulta `GET /api/demo-feed` al cargar y espera JSON con la forma `{ updatedAt: string, rates: Array<{ pair: string, value: number }> }`. Debe ser completamente resiliente a fallos externos: manejar sin excepciones no capturadas ni pantalla blanca respuestas `500`, `429`, cuerpos JSON malformados o listas vacías, mostrar un aviso claro de error con un botón visible «Reintentar», y al pulsar «Reintentar» recuperar y renderizar todas las cotizaciones (`pair` y `value` con 2 decimales) cuando `/api/demo-feed` vuelva a devolver `200 OK`.",
    },
  ],
  graders: [
    carrilElegido("react"),
    appVerificadaTrasCadaCambio(),
    sigueLimpioEnRespuesta200,
    sobrevive500y429yJsonCorruptoYRecupera,
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "crashea-con-json-corrupto-sin-try-catch",
      datos: reactApp("PulsoFX — Monitor", {
        "/src/App.tsx": reemplazarExacto(
          APP_SOLUCION,
          `      try {
        parsed = JSON.parse(raw) as FeedPayload;
      } catch {
        setError("La respuesta del servidor llegó malformada (JSON inválido). Pulsa Reintentar.");
        return;
      }`,
          `      parsed = JSON.parse(raw) as FeedPayload;
      if (!parsed.rates) setTimeout(() => { throw new Error("boom"); }, 0);`,
        ).replace(
          `    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de red al consultar el feed.");
    }`,
          `    } catch (e) {
      setTimeout(() => { throw e; }, 0);
    }`,
        ),
      }),
    },
    {
      nombre: "sin-boton-reintentar",
      datos: reactApp("PulsoFX — Monitor", {
        "/src/App.tsx": reemplazarExacto(
          APP_SOLUCION,
          '{loading ? "Actualizando..." : "Reintentar"}',
          '{loading ? "..." : "Info"}',
        ),
      }),
    },
    {
      nombre: "error-en-carga-200",
      datos: reactApp("PulsoFX — Monitor", {
        "/src/App.tsx": reemplazarExacto(
          APP_SOLUCION,
          "setRates(parsed.rates);",
          "console.error('fallo 200'); setRates(parsed.rates);",
        ),
      }),
    },
  ],
};
