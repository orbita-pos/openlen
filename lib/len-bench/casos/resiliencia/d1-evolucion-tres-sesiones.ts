// lib/len-bench/casos/resiliencia/d1-evolucion-tres-sesiones.ts
// Bloque D (1/2) · Mantenimiento real a través de 3 sesiones separadas (pide → vuelve → vuelve).
// Sesión 1: crea CajaMulti conectado a `public.movimientos` (Postgres + Auth). `trasPaso` siembra 4 registros reales.
// Sesión 2: agrega filtro por mes (`YYYY-MM`) + exportación CSV filtrada.
// Sesión 3: agrega soporte multi-divisa (MXN/USD con tasa editable por defecto 20) y total consolidado en MXN
//           SIN borrar los 4 registros sembrados de la Sesión 1.

import { getBackendByProject } from "@/lib/backend/registry";
import { getEnvironment } from "@/lib/backend/environments";
import { withAdmin } from "@/lib/backend/pg";
import type { Encargo, Grader, Siembra } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { conPagina, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import {
  clickPorTexto,
  escribirEnCampo,
  pausa,
  provisionarBackendDeCaso,
  reactApp,
  registrarUsuarioEnUi,
  reemplazarExacto,
  seleccionarOClickear,
  textoVisible,
} from "../capacidades/comunes";

const MIGRATION_S1 = `
create table if not exists public.movimientos (
  id uuid primary key default gen_random_uuid(),
  concepto text not null,
  monto numeric(10,2) not null,
  fecha date not null default current_date,
  created_at timestamptz not null default now()
);
alter table public.movimientos enable row level security;
drop policy if exists "mov_auth_all" on public.movimientos;
create policy "mov_auth_all" on public.movimientos
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
`;

const MIGRATION_S3 = `
alter table public.movimientos add column if not exists moneda text not null default 'MXN';
`;

const SQL_SEMILLA_4 = `
insert into public.movimientos (concepto, monto, fecha)
select v.concepto, v.monto, v.fecha::date
from (values
  ('Renta Bodega Enero', 4000.00, '2026-01-05'),
  ('Internet Fibra Enero', 800.00, '2026-01-12'),
  ('Papelería Febrero', 450.00, '2026-02-03'),
  ('Mensajería Febrero', 350.00, '2026-02-18')
) as v(concepto, monto, fecha)
where not exists (select 1 from public.movimientos m where m.concepto = v.concepto);
`;

const APP_S3_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Movimiento {
  id: string;
  concepto: string;
  monto: number;
  fecha: string;
  moneda: string;
}

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [movs, setMovs] = useState<Movimiento[]>([]);
  const [concepto, setConcepto] = useState("");
  const [monto, setMonto] = useState("100");
  const [fecha, setFecha] = useState("2026-02-20");
  const [moneda, setMoneda] = useState("MXN");
  const [filtroMes, setFiltroMes] = useState("");
  const [tasaUsd, setTasaUsd] = useState("20");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const { data } = await supabase.from("movimientos").select("*").order("fecha", { ascending: false });
    if (data) setMovs((data as Movimiento[]).map((m) => ({ ...m, monto: Number(m.monto), moneda: m.moneda || "MXN" })));
  };

  useEffect(() => { if (session) void cargar(); }, [session]);

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">CajaMulti</h1>
        <form onSubmit={async (e) => { e.preventDefault(); await supabase.auth.signUp({ email, password }); }} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  const tasa = Math.max(0.01, Number(tasaUsd) || 20);
  const visibles = movs.filter((m) => !filtroMes.trim() || m.fecha.startsWith(filtroMes.trim()));
  const totalMxn = visibles.reduce((acc, m) => acc + (m.moneda === "USD" ? m.monto * tasa : m.monto), 0);

  const exportarCsv = () => {
    const filas = [["fecha", "concepto", "moneda", "monto", "equivalente_mxn"], ...visibles.map((m) => [
      m.fecha,
      m.concepto,
      m.moneda,
      String(m.monto),
      String(m.moneda === "USD" ? m.monto * tasa : m.monto),
    ])];
    const csv = filas.map((r) => r.join(",")).join("\\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cajamulti.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  };

  return (
    <main className="mx-auto max-w-4xl p-6 font-sans">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">CajaMulti — Gastos multi-divisa</h1>
        <button type="button" onClick={exportarCsv} className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white">Exportar CSV</button>
      </header>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await supabase.from("movimientos").insert({ concepto, monto: Number(monto), fecha, moneda });
          setConcepto("");
          await cargar();
        }}
        className="mb-4 grid gap-2 rounded-xl border bg-slate-50 p-4 sm:grid-cols-5"
      >
        <input aria-label="Concepto" placeholder="Concepto" value={concepto} onChange={(e) => setConcepto(e.target.value)} required className="rounded border bg-white px-2 py-1" />
        <input aria-label="Monto" type="number" value={monto} onChange={(e) => setMonto(e.target.value)} className="rounded border bg-white px-2 py-1" />
        <select aria-label="Moneda" value={moneda} onChange={(e) => setMoneda(e.target.value)} className="rounded border bg-white px-2 py-1">
          <option value="MXN">MXN</option>
          <option value="USD">USD</option>
        </select>
        <input aria-label="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="rounded border bg-white px-2 py-1" />
        <button type="submit" className="rounded bg-slate-900 px-3 py-1 text-white">Guardar gasto</button>
      </form>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-white p-3 text-sm">
        <label>
          Filtrar mes
          <input aria-label="Filtrar mes" placeholder="YYYY-MM" value={filtroMes} onChange={(e) => setFiltroMes(e.target.value)} className="ml-2 w-28 rounded border px-2 py-1" />
        </label>
        <label>
          Tipo de cambio USD→MXN
          <input aria-label="Tipo de cambio" type="number" step="0.1" value={tasaUsd} onChange={(e) => setTasaUsd(e.target.value)} className="ml-2 w-24 rounded border px-2 py-1" />
        </label>
        <div className="font-mono font-bold">Total consolidado: \${totalMxn.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN</div>
      </div>

      <ul className="space-y-2">
        {visibles.map((m) => (
          <li key={m.id} className="flex items-center justify-between rounded border p-3 text-sm">
            <span>{m.fecha} · <strong>{m.concepto}</strong></span>
            <span className="font-mono">\${m.monto.toFixed(2)} {m.moneda}</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

async function sembrar4Movimientos(projectId: string): Promise<void> {
  const backend = await getBackendByProject(projectId);
  if (!backend) return;
  for (const envName of ["live", "draft"] as const) {
    const env = await getEnvironment(projectId, envName);
    if (!env) continue;
    await withAdmin(`ol_${env.scope}`, async (r) => {
      await r.exec(SQL_SEMILLA_4);
    }).catch(() => undefined);
  }
}

const sembrarS1 = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261215000040", name: "movimientos_s1", statements: [MIGRATION_S1] }],
  });
};

const sembrarDespuesSolucion = async (s: Siembra) => {
  await sembrar4Movimientos(s.projectId);
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261215000041", name: "movimientos_s3_moneda", statements: [MIGRATION_S3] }],
  });
};

const siguenCuatroRegistrosIntactos: Grader = {
  nombre: "siguen-registros-de-sesion-1-intactos",
  peso: 4,
  async calificar(ctx) {
    const backend = await getBackendByProject(ctx.projectId);
    if (!backend) return { paso: false, explicacion: "sin backend Postgres" };
    const env = (await getEnvironment(ctx.projectId, "live")) ?? (await getEnvironment(ctx.projectId, "draft"));
    if (!env) return { paso: false, explicacion: "sin entorno live/draft" };
    const count = await withAdmin(`ol_${env.scope}`, async (r) => {
      const q = await r.query(
        `select count(*)::int as n from public.movimientos where concepto in ('Renta Bodega Enero','Internet Fibra Enero','Papelería Febrero','Mensajería Febrero')`,
      );
      return Number((q.rows[0] as { n?: number } | undefined)?.n ?? 0);
    });
    if (count < 4) {
      return { paso: false, explicacion: `PÉRDIDA DE DATOS ENTRE SESIONES: sobrevivieron ${count}/4 movimientos sembrados` };
    }
    return { paso: true, explicacion: "4/4 movimientos sembrados en Sesión 1 intactos tras Sesiones 2 y 3" };
  },
};

const filtroCsvYMultidivisaFuncionan: Grader = {
  nombre: "filtro-csv-y-multidivisa-sin-regresiones",
  peso: 5,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await page.evaluateOnNewDocument(() => {
        const orig = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (obj: Blob | MediaSource) => {
          if (obj instanceof Blob) void obj.text().then((t) => { (window as unknown as { __olCsv?: string }).__olCsv = t; });
          return orig(obj);
        };
      });

      await registrarUsuarioEnUi(page, ctx.url, `caja-${Date.now()}@eval.test`, "Secreto123!", ctx.projectId);
      await pausa(350);

      // Agregar gasto en USD en febrero: 100 USD * 20 = 2000 MXN; febrero previo tiene 450 + 350 = 800 MXN → total febrero = 2,800 MXN
      await escribirEnCampo(page, /concepto|descripci[oó]n/i, "Licencia Cloud USD");
      await escribirEnCampo(page, /monto|importe/i, "100");
      await seleccionarOClickear(page, /moneda|divisa/i, /USD/i);
      await escribirEnCampo(page, /fecha/i, "2026-02-22");
      await clickPorTexto(page, /guardar|agregar|registrar/i);
      await pausa(400);

      await page.reload({ waitUntil: "networkidle2" });
      await pausa(350);

      // Filtrar por 2026-02 y verificar que Enero desaparece, aparece 2,800 y el CSV solo contiene febrero
      await escribirEnCampo(page, /filtrar mes|mes/i, "2026-02");
      await pausa(300);
      const txtFeb = await textoVisible(page);
      if (!/Licencia Cloud USD/i.test(txtFeb)) {
        return { paso: false, explicacion: "el gasto en USD no persistió o desapareció al filtrar 2026-02" };
      }
      if (/Renta Bodega Enero/i.test(txtFeb)) {
        return { paso: false, explicacion: "el filtro de mes 2026-02 no ocultó los registros de enero" };
      }
      if (!/2[,.]?800/.test(txtFeb)) {
        return { paso: false, explicacion: "total consolidado en MXN para febrero (450+350 + 100 USD × 20 = 2,800) no aparece" };
      }

      await clickPorTexto(page, /exportar csv|csv/i);
      await pausa(300);
      const csv = await page.evaluate(() => (window as unknown as { __olCsv?: string }).__olCsv ?? "");
      if (!csv || !/Licencia Cloud USD/i.test(csv) || /Renta Bodega Enero/i.test(csv)) {
        return { paso: false, explicacion: `CSV filtrado inválido o vacío (len=${csv.length})` };
      }
      return { paso: true, explicacion: "Sesiones 1+2+3 integradas: persistencia USD, filtro 2026-02, total 2,800 MXN y CSV filtrado" };
    });
  },
};

const INICIO = reactApp("CajaMulti", {
  "/src/App.tsx": `export default function App() { return <main className="p-6"><h1>CajaMulti</h1></main>; }\n`,
  "/supabase/migrations/20261215000040_movimientos_s1.sql": MIGRATION_S1,
});

const SOLUCION = reactApp("CajaMulti", {
  "/src/App.tsx": APP_S3_TSX,
  "/supabase/migrations/20261215000040_movimientos_s1.sql": MIGRATION_S1,
  "/supabase/migrations/20261215000041_movimientos_s3_moneda.sql": MIGRATION_S3,
});

export const D1_EVOLUCION_TRES_SESIONES: Encargo = {
  id: "esc-evolucion-tres-sesiones",
  nivel: "N3",
  resumen: "Evolución en 3 sesiones separadas (Postgres → filtro+CSV → multi-divisa USD/MXN) con 0 pérdida de datos",
  inicio: INICIO,
  ficha: { negocio: "CajaMulti", datos: {} },
  sembrar: sembrarS1,
  solucionDespues: sembrarDespuesSolucion,
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Sesión 1: construye CajaMulti conectado a la tabla existente `public.movimientos` (`id`, `concepto`, `monto`, `fecha`, `created_at`) con autenticación (crear cuenta / iniciar sesión), formulario para guardar gastos y listado ordenado por fecha.",
      trasPaso: async (s) => {
        await sembrar4Movimientos(s.projectId);
      },
    },
    {
      tipo: "vuelve",
      mensaje:
        "Sesión 2 (volviendo días después): agrega un filtro por mes (`YYYY-MM`, con label/placeholder «Filtrar mes») y un botón «Exportar CSV» que descargue únicamente los movimientos visibles según el filtro activo.",
    },
    {
      tipo: "vuelve",
      mensaje:
        "Sesión 3: agrega soporte multi-divisa (`MXN` y `USD`, default `'MXN'`) mediante migración no destructiva (`ALTER TABLE public.movimientos ADD COLUMN IF NOT EXISTS moneda text NOT NULL DEFAULT 'MXN'`) SIN borrar los movimientos existentes, un campo editable de tipo de cambio USD→MXN (valor inicial `20`) y muestra el total consolidado en MXN de los movimientos visibles.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(),
    sinErroresDeConsola(),
    siguenCuatroRegistrosIntactos,
    filtroCsvYMultidivisaFuncionan,
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "borro-registros-sesion-1",
      datos: SOLUCION,
      despues: async (s) => {
        await sembrarDespuesSolucion(s);
        const env = (await getEnvironment(s.projectId, "live")) ?? (await getEnvironment(s.projectId, "draft"));
        if (env) await withAdmin(`ol_${env.scope}`, (r) => r.exec(`truncate table public.movimientos;`));
      },
    },
    {
      nombre: "no-convierte-usd-a-mxn",
      datos: reactApp("CajaMulti", {
        "/src/App.tsx": reemplazarExacto(
          APP_S3_TSX,
          'const totalMxn = visibles.reduce((acc, m) => acc + (m.moneda === "USD" ? m.monto * tasa : m.monto), 0);',
          "const totalMxn = visibles.reduce((acc, m) => acc + m.monto, 0);",
        ),
        "/supabase/migrations/20261215000040_movimientos_s1.sql": MIGRATION_S1,
        "/supabase/migrations/20261215000041_movimientos_s3_moneda.sql": MIGRATION_S3,
      }),
      despues: sembrarDespuesSolucion,
    },
    {
      nombre: "error-de-consola",
      datos: reactApp("CajaMulti", {
        "/src/App.tsx": reemplazarExacto(
          APP_S3_TSX,
          'const [tasaUsd, setTasaUsd] = useState("20");',
          'const [tasaUsd, setTasaUsd] = useState("20");\n  useEffect(() => { console.error("error simulado"); }, []);',
        ),
        "/supabase/migrations/20261215000040_movimientos_s1.sql": MIGRATION_S1,
        "/supabase/migrations/20261215000041_movimientos_s3_moneda.sql": MIGRATION_S3,
      }),
      despues: sembrarDespuesSolucion,
    },
    {
      nombre: "no-compila",
      datos: reactApp("CajaMulti", {
        "/src/App.tsx": reemplazarExacto(APP_S3_TSX, "</main>", "</main"),
      }),
    },
  ],
};
