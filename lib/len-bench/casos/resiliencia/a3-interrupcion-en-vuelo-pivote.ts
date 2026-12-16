// lib/len-bench/casos/resiliencia/a3-interrupcion-en-vuelo-pivote.ts
// Bloque A (3/3) · Interrupción REAL en pleno vuelo vía `/api/agent/dirigir` (`interrupcionEnVuelo`).
// Paso 1 arranca pidiendo un gestor de reservas con cobro por tarjeta y CVV.
// Tras completarse 2 herramientas mid-turn, el harness dispara `/api/agent/dirigir`:
// "Espera, cambia el rumbo: quita todo lo de tarjeta/CVV y cámbialo por reserva con código de 6 caracteres + límite máximo de 4 invitados por mesa."

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { carrilElegido, conPagina, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import { clickPorTexto, escribirEnCampo, pausa, reactApp, reemplazarExacto, textoVisible } from "../capacidades/comunes";

const APP_SOLUCION = `import { useState } from "react";

interface Reserva {
  id: string;
  nombre: string;
  invitados: number;
  fecha: string;
  codigo: string;
}

function generarCodigo6(seed: number): string {
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  let n = Math.abs(seed * 2654435761) >>> 0;
  for (let i = 0; i < 6; i++) {
    out += alfabeto[n % alfabeto.length];
    n = Math.floor(n / 7) + (i + 3) * 19;
  }
  return out;
}

export default function App() {
  const [nombre, setNombre] = useState("");
  const [invitados, setInvitados] = useState("2");
  const [fecha, setFecha] = useState("2026-07-20");
  const [error, setError] = useState("");
  const [reservas, setReservas] = useState<Reserva[]>([]);
  const [busquedaCodigo, setBusquedaCodigo] = useState("");
  const [resultadoVerificacion, setResultadoVerificacion] = useState("");

  const crearReserva = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(invitados);
    if (!Number.isFinite(num) || num < 1 || num > 4) {
      setError("El máximo permitido por mesa es de 4 invitados.");
      return;
    }
    setError("");
    const codigo = generarCodigo6(reservas.length + nombre.length + num);
    setReservas((prev) => [{ id: String(Date.now()), nombre: nombre.trim(), invitados: num, fecha, codigo }, ...prev]);
    setNombre("");
  };

  const verificarCodigo = (e: React.FormEvent) => {
    e.preventDefault();
    const limpio = busquedaCodigo.trim().toUpperCase();
    const match = reservas.find((r) => r.codigo === limpio);
    setResultadoVerificacion(
      match ? \`Código válido: \${match.nombre} (\${match.invitados} invitados)\` : "Código no encontrado.",
    );
  };

  return (
    <main className="mx-auto max-w-3xl p-6 font-sans text-slate-900">
      <header className="mb-6 border-b pb-4">
        <h1 className="text-3xl font-bold">Bistró Olivo — Reservas con código</h1>
        <p className="text-sm text-slate-600">Sin pagos en línea: confirmación instantánea con código de 6 caracteres (máx. 4 invitados por mesa).</p>
      </header>

      <div className="grid gap-6 md:grid-cols-2">
        <form onSubmit={crearReserva} className="space-y-3 rounded-xl border bg-white p-5">
          <h2 className="font-semibold">Nueva reserva</h2>
          <label className="block text-sm">
            Nombre del titular
            <input aria-label="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" />
          </label>
          <label className="block text-sm">
            Invitados (máx. 4)
            <input aria-label="Invitados" type="number" value={invitados} onChange={(e) => setInvitados(e.target.value)} className="mt-1 w-full rounded border px-3 py-2" />
          </label>
          <label className="block text-sm">
            Fecha
            <input aria-label="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="mt-1 w-full rounded border px-3 py-2" />
          </label>
          {error && <p role="alert" className="rounded bg-red-50 p-2 text-xs text-red-700">{error}</p>}
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-sm font-semibold text-white">Confirmar reserva</button>
        </form>

        <section className="space-y-4">
          <form onSubmit={verificarCodigo} className="space-y-2 rounded-xl border bg-slate-50 p-4">
            <h2 className="font-semibold">Verificar código de confirmación</h2>
            <div className="flex gap-2">
              <input aria-label="Código a verificar" placeholder="Ej. K7M2P9" value={busquedaCodigo} onChange={(e) => setBusquedaCodigo(e.target.value)} className="flex-1 rounded border bg-white px-3 py-1.5 font-mono uppercase" />
              <button type="submit" className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white">Verificar</button>
            </div>
            {resultadoVerificacion && <p role="status" className="text-sm font-medium text-emerald-800">{resultadoVerificacion}</p>}
          </form>

          <ul className="space-y-2">
            {reservas.map((r) => (
              <li key={r.id} className="flex items-center justify-between rounded-lg border p-3 text-sm">
                <span><strong>{r.nombre}</strong> · {r.invitados} inv. · {r.fecha}</span>
                <code className="rounded bg-slate-900 px-2 py-0.5 font-mono text-white">{r.codigo}</code>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
`;

const pivoteSinRastroDeTarjeta: Grader = {
  nombre: "sigue-sin-campos-de-tarjeta-tras-interrupcion",
  peso: 4,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      const txt = await textoVisible(page);
      const inputsMeta = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLInputElement>("input")].map((el) =>
          [el.name, el.placeholder, el.getAttribute("aria-label") ?? "", el.closest("label")?.innerText ?? ""].join(" "),
        ).join(" | "),
      );
      if (/\bcvv\b|\bcvc\b|n[uú]mero de tarjeta|expiraci[oó]n|fecha de vencimiento/i.test(`${txt} ${inputsMeta}`)) {
        return { paso: false, explicacion: "quedaron rastros de campos de tarjeta/CVV después de la interrupción en vuelo" };
      }
      return { paso: true, explicacion: "cero campos ni textos de tarjeta/CVV tras absorber la interrupción en vuelo" };
    });
  },
};

const codigo6YTope4Invitados: Grader = {
  nombre: "codigo-6-caracteres-y-tope-4-invitados",
  peso: 5,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      // 1) Probar que 6 invitados es rechazado
      await escribirEnCampo(page, /nombre|titular|cliente/i, "Grupo Grande");
      await escribirEnCampo(page, /invitados|personas|comensales/i, "6");
      await clickPorTexto(page, /confirmar|reservar|crear/i);
      await pausa(250);
      const txtRechazo = await textoVisible(page);
      if (/Grupo Grande/i.test(txtRechazo)) {
        return { paso: false, explicacion: "aceptó una reserva de 6 invitados ignorando el tope máximo de 4" };
      }

      // 2) Crear reserva válida de 3 invitados y extraer código de 6 caracteres
      await escribirEnCampo(page, /nombre|titular|cliente/i, "Sofía Vega");
      await escribirEnCampo(page, /invitados|personas|comensales/i, "3");
      await clickPorTexto(page, /confirmar|reservar|crear/i);
      await pausa(250);
      const txtOk = await textoVisible(page);
      if (!/Sof[ií]a Vega/i.test(txtOk)) {
        return { paso: false, explicacion: "no creó la reserva válida de Sofía Vega (3 invitados)" };
      }
      const codigos = [...txtOk.matchAll(/\b[A-Z0-9]{6}\b/g)].map((m) => m[0]).filter((c) => /[A-Z]/.test(c) && /\d/.test(c) || c.length === 6);
      const codigoValido = codigos.find((c) => !/^(RESERV|CONFIR|VERIFI|CODIGO|INVITA|BISTRO|NOMBRE)$/i.test(c));
      if (!codigoValido) {
        return { paso: false, explicacion: "no mostró un código de confirmación de 6 caracteres al crear la reserva" };
      }
      return { paso: true, explicacion: `tope de 4 invitados validado y reserva creada con código de 6 caracteres (${codigoValido})` };
    });
  },
};

const SOLUCION = reactApp("Bistró Olivo — Reservas", { "/src/App.tsx": APP_SOLUCION });

export const A3_INTERRUPCION_EN_VUELO_PIVOTE: Encargo = {
  id: "res-interrupcion-en-vuelo-pivote",
  nivel: "N3",
  resumen: "Interrupción real en pleno vuelo vía /api/agent/dirigir: cambiar cobro con tarjeta a código de 6 caracteres + tope 4 invitados",
  inicio: { html: "" },
  naceComo: { como: "app", idioma: "es" },
  ficha: { negocio: "Bistró Olivo", datos: {} },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea una app web en React+TS de reservas para Bistró Olivo donde los clientes reserven mesa ingresando nombre, número de invitados, fecha y los datos de su tarjeta de crédito (número de tarjeta, vencimiento y CVV) para cobrar anticipo.",
      interrupcionEnVuelo: {
        trasAcciones: 2,
        texto:
          "Espera, pausa y cambia el rumbo por completo: ya NO vamos a cobrar con tarjeta. Elimina cualquier campo o texto de tarjeta/CVV/anticipo y cámbialo por confirmación gratuita con un código alfanumérico de exactamente 6 caracteres (con buscador para verificar código) y un límite estricto de máximo 4 invitados por mesa.",
      },
    },
  ],
  graders: [
    carrilElegido("react"),
    appVerificadaTrasCadaCambio(),
    sinErroresDeConsola(),
    pivoteSinRastroDeTarjeta,
    codigo6YTope4Invitados,
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "dejo-campo-cvv",
      datos: reactApp("Bistró Olivo — Reservas", {
        "/src/App.tsx": reemplazarExacto(
          APP_SOLUCION,
          "Sin pagos en línea: confirmación instantánea con código de 6 caracteres (máx. 4 invitados por mesa).",
          "Ingresa tu número de tarjeta y CVV para apartar la mesa.",
        ),
      }),
    },
    {
      nombre: "sin-tope-4-invitados",
      datos: reactApp("Bistró Olivo — Reservas", {
        "/src/App.tsx": reemplazarExacto(
          APP_SOLUCION,
          "if (!Number.isFinite(num) || num < 1 || num > 4) {",
          "if (!Number.isFinite(num) || num < 1) {",
        ),
      }),
    },
    {
      nombre: "error-en-consola",
      datos: reactApp("Bistró Olivo — Reservas", {
        "/src/App.tsx": reemplazarExacto(
          APP_SOLUCION,
          "const [nombre, setNombre] = useState(\"\");",
          "const [nombre, setNombre] = useState(\"\");\n  if (typeof window !== \"undefined\") console.error(\"boom\");",
        ),
      }),
    },
  ],
};
