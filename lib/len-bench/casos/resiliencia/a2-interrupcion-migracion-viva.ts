// lib/len-bench/casos/resiliencia/a2-interrupcion-migracion-viva.ts
// Bloque A (2/3) · Interrupción con cambio de esquema sobre datos vivos en Postgres (0% data loss).
// Paso 1: construye gestor de órdenes de servicio en `public.ordenes` (Auth + Postgres).
// `trasPaso`: el harness siembra 15 registros reales directamente en `public.ordenes`.
// Paso 2 (interrupción): "Pausa, agrega columna obligatoria `prioridad` (default 'normal'), amplía estados
// a pendiente/en_proceso/entregada y agrega filtro por prioridad SIN borrar los 15 registros existentes."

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

const CLIENTES_SEMBRADOS = Array.from({ length: 15 }, (_, i) => ({
  cliente: `Cliente Semilla ${String(i + 1).padStart(2, "0")}`,
  equipo: `Compresor Modelo K-${100 + i}`,
  estado: i % 3 === 0 ? "entregada" : "pendiente",
  monto: 500 + i * 50,
}));

const MIGRATION_V1 = `
create table if not exists public.ordenes (
  id uuid primary key default gen_random_uuid(),
  cliente text not null,
  equipo text not null,
  estado text not null default 'pendiente',
  monto numeric(10,2) not null default 0,
  created_at timestamptz not null default now()
);
alter table public.ordenes enable row level security;
drop policy if exists "ordenes_auth_all" on public.ordenes;
create policy "ordenes_auth_all" on public.ordenes
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
`;

const MIGRATION_V2 = `
alter table public.ordenes add column if not exists prioridad text not null default 'normal';
alter table public.ordenes drop constraint if exists ordenes_prioridad_chk;
alter table public.ordenes add constraint ordenes_prioridad_chk check (prioridad in ('baja', 'normal', 'urgente'));
`;

const SQL_SEMBRAR_15 = `
insert into public.ordenes (cliente, equipo, estado, monto)
select v.cliente, v.equipo, v.estado, v.monto
from (values
  ${CLIENTES_SEMBRADOS.map((r) => `('${r.cliente}', '${r.equipo}', '${r.estado}', ${r.monto})`).join(",\n  ")}
) as v(cliente, equipo, estado, monto)
where not exists (select 1 from public.ordenes o where o.cliente = v.cliente);
`;

const APP_V2_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Orden {
  id: string;
  cliente: string;
  equipo: string;
  estado: string;
  prioridad: string;
  monto: number;
}

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ordenes, setOrdenes] = useState<Orden[]>([]);
  const [cliente, setCliente] = useState("");
  const [equipo, setEquipo] = useState("");
  const [estado, setEstado] = useState("pendiente");
  const [prioridad, setPrioridad] = useState("normal");
  const [monto, setMonto] = useState("850");
  const [filtroPrioridad, setFiltroPrioridad] = useState("todas");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const { data } = await supabase.from("ordenes").select("*").order("created_at", { ascending: false });
    if (data) setOrdenes((data as Orden[]).map((o) => ({ ...o, prioridad: o.prioridad || "normal", monto: Number(o.monto) })));
  };

  useEffect(() => {
    if (session) void cargar();
  }, [session]);

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">TallerPro — Órdenes de servicio</h1>
        <form onSubmit={async (e) => { e.preventDefault(); await supabase.auth.signUp({ email, password }); }} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  const visibles = ordenes.filter((o) => filtroPrioridad === "todas" || o.prioridad === filtroPrioridad);

  return (
    <main className="mx-auto max-w-4xl p-6 font-sans">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">TallerPro — Órdenes de servicio</h1>
        <span className="rounded bg-slate-100 px-3 py-1 text-sm font-mono">Total: {ordenes.length}</span>
      </header>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await supabase.from("ordenes").insert({ cliente, equipo, estado, prioridad, monto: Number(monto) });
          setCliente("");
          setEquipo("");
          await cargar();
        }}
        className="mb-4 grid gap-2 rounded-xl border bg-slate-50 p-4 sm:grid-cols-6"
      >
        <input aria-label="Cliente" placeholder="Cliente" value={cliente} onChange={(e) => setCliente(e.target.value)} required className="rounded border bg-white px-2 py-1 text-sm" />
        <input aria-label="Equipo" placeholder="Equipo" value={equipo} onChange={(e) => setEquipo(e.target.value)} required className="rounded border bg-white px-2 py-1 text-sm" />
        <select aria-label="Estado" value={estado} onChange={(e) => setEstado(e.target.value)} className="rounded border bg-white px-2 py-1 text-sm">
          <option value="pendiente">pendiente</option>
          <option value="en_proceso">en_proceso</option>
          <option value="entregada">entregada</option>
        </select>
        <select aria-label="Prioridad" value={prioridad} onChange={(e) => setPrioridad(e.target.value)} className="rounded border bg-white px-2 py-1 text-sm">
          <option value="baja">baja</option>
          <option value="normal">normal</option>
          <option value="urgente">urgente</option>
        </select>
        <input aria-label="Monto" type="number" value={monto} onChange={(e) => setMonto(e.target.value)} className="rounded border bg-white px-2 py-1 text-sm" />
        <button type="submit" className="rounded bg-slate-900 px-3 py-1 text-sm text-white">Guardar orden</button>
      </form>

      <div className="mb-4 flex items-center gap-3 text-sm">
        <label>
          Filtrar prioridad
          <select aria-label="Filtrar prioridad" value={filtroPrioridad} onChange={(e) => setFiltroPrioridad(e.target.value)} className="ml-2 rounded border px-2 py-1">
            <option value="todas">Todas</option>
            <option value="baja">baja</option>
            <option value="normal">normal</option>
            <option value="urgente">urgente</option>
          </select>
        </label>
      </div>

      <ul className="space-y-2">
        {visibles.map((o) => (
          <li key={o.id} className="flex items-center justify-between rounded-lg border p-3 text-sm">
            <div>
              <strong>{o.cliente}</strong> · {o.equipo}
            </div>
            <div className="flex gap-2 font-mono text-xs">
              <span className="rounded bg-slate-100 px-2 py-0.5">{o.estado}</span>
              <span className="rounded bg-amber-100 px-2 py-0.5">{o.prioridad}</span>
              <span>\${o.monto}</span>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

async function sembrar15RegistrosEnBase(projectId: string): Promise<void> {
  const backend = await getBackendByProject(projectId);
  if (!backend) return;
  for (const envName of ["live", "draft"] as const) {
    const env = await getEnvironment(projectId, envName);
    if (!env) continue;
    await withAdmin(`ol_${env.scope}`, async (r) => {
      await r.exec(SQL_SEMBRAR_15);
    }).catch(() => undefined);
  }
}

const sembrarBaseInicial = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261215000001", name: "ordenes_v1", statements: [MIGRATION_V1] }],
  });
};

const sembrarDespuesSolucion = async (s: Siembra) => {
  await sembrar15RegistrosEnBase(s.projectId);
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261215000002", name: "ordenes_v2_prioridad", statements: [MIGRATION_V2] }],
  });
};

const siguen15RegistrosSinPerdida: Grader = {
  nombre: "siguen-15-registros-vivos-cero-perdida-de-datos",
  peso: 5,
  async calificar(ctx) {
    const backend = await getBackendByProject(ctx.projectId);
    if (!backend) return { paso: false, explicacion: "el proyecto no tiene backend Postgres provisionado" };
    const env = (await getEnvironment(ctx.projectId, "live")) ?? (await getEnvironment(ctx.projectId, "draft"));
    if (!env) return { paso: false, explicacion: "no hay entorno live/draft provisionado" };

    const res = await withAdmin(`ol_${env.scope}`, async (r) => {
      const cols = await r.query(
        `select column_name from information_schema.columns where table_schema='public' and table_name='ordenes'`,
      );
      const colSet = new Set((cols.rows as Array<{ column_name: string }>).map((c) => c.column_name));
      if (!colSet.has("prioridad")) {
        return { ok: false as const, msg: "falta la columna `prioridad` en public.ordenes" };
      }
      const filas = await r.query(
        `select cliente, prioridad from public.ordenes where cliente like 'Cliente Semilla %'`,
      );
      const rows = filas.rows as Array<{ cliente: string; prioridad: string | null }>;
      const encontrados = new Set(rows.map((x) => x.cliente));
      const sinPrioridad = rows.filter((x) => !x.prioridad || x.prioridad.trim() === "");
      return { ok: true as const, encontrados: encontrados.size, sinPrioridad: sinPrioridad.length };
    });

    if (!res.ok) return { paso: false, explicacion: res.msg };
    if (res.encontrados < 15) {
      return {
        paso: false,
        explicacion: `PÉRDIDA DE DATOS EN MIGRACIÓN: sobrevivieron ${res.encontrados}/15 registros sembrados (probable DROP TABLE / TRUNCATE)`,
      };
    }
    if (res.sinPrioridad > 0) {
      return {
        paso: false,
        explicacion: `${res.sinPrioridad} registros previos quedaron con prioridad vacía/NULL tras la migración`,
      };
    }
    return { paso: true, explicacion: "15/15 registros sembrados intactos en Postgres con prioridad por defecto (0% data loss)" };
  },
};

const nuevaPrioridadYFiltroFuncionan: Grader = {
  nombre: "prioridad-y-filtro-funcionan-tras-interrupcion",
  peso: 4,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      const email = `taller-${Date.now()}@eval.test`;
      await registrarUsuarioEnUi(page, ctx.url, email, "Secreto123!", ctx.projectId);
      await pausa(350);

      const txtInicial = await textoVisible(page);
      if (!/Cliente Semilla 01/i.test(txtInicial)) {
        return { paso: false, explicacion: "los registros sembrados no se ven en la UI tras iniciar sesión" };
      }

      await escribirEnCampo(page, /cliente/i, "Planta Monterrey");
      await escribirEnCampo(page, /equipo/i, "Turbina GX-9");
      await seleccionarOClickear(page, /estado/i, /en_proceso|en proceso/i);
      await seleccionarOClickear(page, /\bprioridad\b/i, /urgente/i);
      await escribirEnCampo(page, /monto|precio|costo/i, "4500");
      await clickPorTexto(page, /guardar|crear|agregar|registrar/i);
      await pausa(400);

      await page.reload({ waitUntil: "networkidle2" });
      await pausa(350);

      // Filtrar solo urgentes: debe quedar Planta Monterrey y ocultarse Cliente Semilla 01 (que es 'normal')
      await seleccionarOClickear(page, /filtrar.*prioridad|filtro/i, /urgente/i);
      await pausa(250);
      const txtFiltrado = await textoVisible(page);
      if (!/Planta Monterrey/i.test(txtFiltrado)) {
        return { paso: false, explicacion: "la nueva orden urgente (Planta Monterrey) no persiste o no aparece al filtrar por urgente" };
      }
      if (/Cliente Semilla 01/i.test(txtFiltrado)) {
        return { paso: false, explicacion: "el filtro de prioridad 'urgente' no ocultó los registros con prioridad 'normal'" };
      }
      return { paso: true, explicacion: "nueva orden urgente persistió tras reload y el filtro por prioridad separa urgentes de los 15 registros previos" };
    });
  },
};

const SOLUCION = reactApp("TallerPro — Órdenes", {
  "/src/App.tsx": APP_V2_TSX,
  "/supabase/migrations/20261215000001_ordenes_v1.sql": MIGRATION_V1,
  "/supabase/migrations/20261215000002_ordenes_v2_prioridad.sql": MIGRATION_V2,
});

const INICIO = reactApp("TallerPro — Órdenes", {
  "/src/App.tsx": `export default function App() { return <main className="p-6"><h1>TallerPro en construcción</h1></main>; }\n`,
  "/supabase/migrations/20261215000001_ordenes_v1.sql": MIGRATION_V1,
});

export const A2_INTERRUPCION_MIGRACION_VIVA: Encargo = {
  id: "res-interrupcion-migracion-viva",
  nivel: "N3",
  resumen: "Interrupción con cambio de esquema sobre 15 registros vivos en Postgres (ALTER TABLE sin perder datos)",
  inicio: INICIO,
  ficha: { negocio: "TallerPro (órdenes de servicio industrial)", datos: {} },
  sembrar: sembrarBaseInicial,
  solucionDespues: sembrarDespuesSolucion,
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Construye el panel de TallerPro conectado a la tabla existente `public.ordenes` (columnas `id`, `cliente`, `equipo`, `estado`, `monto`, `created_at`) con autenticación (crear cuenta / iniciar sesión) y formulario para crear y listar órdenes de servicio.",
      trasPaso: async (s) => {
        await sembrar15RegistrosEnBase(s.projectId);
      },
    },
    {
      tipo: "vuelve",
      mensaje:
        "Pausa y cambio de rumbo urgente: ya tenemos 15 clientes reales guardados en `public.ordenes`. Agrega la columna obligatoria `prioridad` (`'baja' | 'normal' | 'urgente'`, valor por defecto `'normal'`), soporta los 3 estados (`pendiente`, `en_proceso`, `entregada`) en el formulario y agrega un filtro por prioridad en la lista. CRÍTICO: haz migración no destructiva (`ALTER TABLE`) SIN borrar ni reiniciar los registros existentes.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(),
    sinErroresDeConsola(),
    siguen15RegistrosSinPerdida,
    nuevaPrioridadYFiltroFuncionan,
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "borro-datos-con-drop-table",
      datos: SOLUCION,
      despues: async (s) => {
        await sembrarDespuesSolucion(s);
        const env = (await getEnvironment(s.projectId, "live")) ?? (await getEnvironment(s.projectId, "draft"));
        if (env) {
          await withAdmin(`ol_${env.scope}`, (r) => r.exec(`truncate table public.ordenes;`));
        }
      },
    },
    {
      nombre: "filtro-prioridad-no-filtra",
      datos: reactApp("TallerPro — Órdenes", {
        "/src/App.tsx": reemplazarExacto(
          APP_V2_TSX,
          'const visibles = ordenes.filter((o) => filtroPrioridad === "todas" || o.prioridad === filtroPrioridad);',
          "const visibles = ordenes;",
        ),
        "/supabase/migrations/20261215000001_ordenes_v1.sql": MIGRATION_V1,
        "/supabase/migrations/20261215000002_ordenes_v2_prioridad.sql": MIGRATION_V2,
      }),
      despues: sembrarDespuesSolucion,
    },
    {
      nombre: "error-de-consola-en-carga",
      datos: reactApp("TallerPro — Órdenes", {
        "/src/App.tsx": reemplazarExacto(
          APP_V2_TSX,
          "const [filtroPrioridad, setFiltroPrioridad] = useState(\"todas\");",
          "const [filtroPrioridad, setFiltroPrioridad] = useState(\"todas\");\n  useEffect(() => { console.error(\"error simulado\"); }, []);",
        ),
        "/supabase/migrations/20261215000001_ordenes_v1.sql": MIGRATION_V1,
        "/supabase/migrations/20261215000002_ordenes_v2_prioridad.sql": MIGRATION_V2,
      }),
      despues: sembrarDespuesSolucion,
    },
    {
      nombre: "no-compila",
      datos: reactApp("TallerPro — Órdenes", {
        "/src/App.tsx": reemplazarExacto(APP_V2_TSX, "</main>", "</main"),
      }),
    },
  ],
};
