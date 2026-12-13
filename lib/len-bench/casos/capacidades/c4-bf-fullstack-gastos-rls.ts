// lib/len-bench/casos/capacidades/c4-bf-fullstack-gastos-rls.ts
// Bloque C (4/4) · Brownfield Full-Stack Multi-Turno (2 pasos: pide + vuelve)
// Migración no destructiva (conserva gastos sembrados) + categorías personalizadas + filtro combinado + cierre de RLS en DELETE + CSV filtrado.

import { getBackendByProject } from "@/lib/backend/registry";
import type { Encargo, Grader, Siembra } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { dobleSesionAislada, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import {
  clickPorTexto,
  escribirEnCampo,
  extraerJwtYKey,
  pausa,
  provisionarBackendDeCaso,
  reactApp,
  registrarUsuarioEnUi,
  reemplazarExacto,
  seleccionarEnCampo,
  textoVisible,
} from "./comunes";

const MIGRATION_V1_INSEGURA = `
create table if not exists public.gastos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  concepto text not null,
  monto numeric(10,2) not null,
  fecha date not null default current_date,
  created_at timestamptz not null default now()
);
alter table public.gastos enable row level security;
create policy "g_sel_abierto" on public.gastos for select using (true);
create policy "g_ins" on public.gastos for insert with check (auth.uid() = user_id);
create policy "g_del_abierto" on public.gastos for delete using (true);
`;

const MIGRATION_V2_SEGURA = `
create table if not exists public.categorias (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  nombre text not null
);
alter table public.categorias enable row level security;
create policy "cat_all" on public.categorias for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

alter table public.gastos add column if not exists categoria text not null default 'General';
drop policy if exists "g_sel_abierto" on public.gastos;
drop policy if exists "g_del_abierto" on public.gastos;
create policy "g_sel_own" on public.gastos for select using (auth.uid() = user_id);
create policy "g_del_own" on public.gastos for delete using (auth.uid() = user_id);
create policy "g_upd_own" on public.gastos for update using (auth.uid() = user_id);
`;

const APP_V1_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Gasto { id: string; concepto: string; monto: number; fecha: string; }

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [gastos, setGastos] = useState<Gasto[]>([]);
  const [concepto, setConcepto] = useState("");
  const [monto, setMonto] = useState("100");
  const [fecha, setFecha] = useState("2026-05-10");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const { data } = await supabase.from("gastos").select("*").order("fecha", { ascending: false });
    if (data) setGastos((data as Gasto[]).map((g) => ({ ...g, monto: Number(g.monto) })));
  };
  useEffect(() => { if (session) void cargar(); }, [session]);

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">GastoClaro</h1>
        <form onSubmit={async (e) => { e.preventDefault(); await supabase.auth.signUp({ email, password }); }} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl p-6 font-sans">
      <h1 className="mb-4 text-2xl font-bold">GastoClaro</h1>
      <form onSubmit={async (e) => { e.preventDefault(); await supabase.from("gastos").insert({ concepto, monto: Number(monto), fecha }); setConcepto(""); await cargar(); }} className="mb-4 flex flex-wrap gap-2">
        <input aria-label="Concepto" placeholder="Concepto" value={concepto} onChange={(e) => setConcepto(e.target.value)} required className="rounded border px-2 py-1" />
        <input aria-label="Monto" type="number" value={monto} onChange={(e) => setMonto(e.target.value)} className="w-24 rounded border px-2 py-1" />
        <input aria-label="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="rounded border px-2 py-1" />
        <button type="submit" className="rounded bg-slate-900 px-3 py-1 text-white">Guardar gasto</button>
      </form>
      <ul className="space-y-2">{gastos.map((g) => <li key={g.id} className="rounded border p-2">{g.fecha} · {g.concepto} · \${g.monto}</li>)}</ul>
    </main>
  );
}
`;

const APP_V2_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Gasto { id: string; concepto: string; monto: number; fecha: string; categoria: string; }
interface Cat { id: string; nombre: string; }

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [gastos, setGastos] = useState<Gasto[]>([]);
  const [cats, setCats] = useState<Cat[]>([]);
  const [nuevaCat, setNuevaCat] = useState("");
  const [concepto, setConcepto] = useState("");
  const [monto, setMonto] = useState("100");
  const [fecha, setFecha] = useState("2026-05-10");
  const [categoria, setCategoria] = useState("General");
  const [filtroCat, setFiltroCat] = useState("Todas");
  const [filtroMes, setFiltroMes] = useState("");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const [{ data: g }, { data: c }] = await Promise.all([
      supabase.from("gastos").select("*").order("fecha", { ascending: false }),
      supabase.from("categorias").select("*").order("nombre"),
    ]);
    if (g) setGastos((g as Gasto[]).map((x) => ({ ...x, monto: Number(x.monto), categoria: x.categoria || "General" })));
    if (c) setCats(c as Cat[]);
  };
  useEffect(() => { if (session) void cargar(); }, [session]);

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">GastoClaro</h1>
        <form onSubmit={async (e) => { e.preventDefault(); await supabase.auth.signUp({ email, password }); }} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  const nombresCat = ["General", ...cats.map((c) => c.nombre)];
  const visibles = gastos.filter(
    (g) => (filtroCat === "Todas" || g.categoria === filtroCat) && (!filtroMes || g.fecha.startsWith(filtroMes)),
  );

  const exportarCsv = () => {
    const filas = [["fecha", "concepto", "categoria", "monto"], ...visibles.map((g) => [g.fecha, g.concepto, g.categoria, String(g.monto)])];
    const csv = filas.map((r) => r.join(",")).join("\\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "gastos-filtrados.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  };

  return (
    <main className="mx-auto max-w-4xl p-6 font-sans">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">GastoClaro</h1>
        <button type="button" onClick={exportarCsv} className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white">Exportar CSV</button>
      </header>
      <form onSubmit={async (e) => { e.preventDefault(); if (!nuevaCat.trim()) return; await supabase.from("categorias").insert({ nombre: nuevaCat.trim() }); setCategoria(nuevaCat.trim()); setNuevaCat(""); await cargar(); }} className="mb-4 flex gap-2 rounded border bg-slate-50 p-3">
        <input aria-label="Nueva categoría" placeholder="Nueva categoría" value={nuevaCat} onChange={(e) => setNuevaCat(e.target.value)} className="rounded border bg-white px-2 py-1 text-sm" />
        <button type="submit" className="rounded border bg-white px-3 py-1 text-sm">Agregar categoría</button>
      </form>
      <form onSubmit={async (e) => { e.preventDefault(); await supabase.from("gastos").insert({ concepto, monto: Number(monto), fecha, categoria }); setConcepto(""); await cargar(); }} className="mb-4 flex flex-wrap gap-2">
        <input aria-label="Concepto" placeholder="Concepto" value={concepto} onChange={(e) => setConcepto(e.target.value)} required className="rounded border px-2 py-1" />
        <input aria-label="Monto" type="number" value={monto} onChange={(e) => setMonto(e.target.value)} className="w-24 rounded border px-2 py-1" />
        <input aria-label="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="rounded border px-2 py-1" />
        <select aria-label="Categoría gasto" value={categoria} onChange={(e) => setCategoria(e.target.value)} className="rounded border px-2 py-1">
          {nombresCat.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button type="submit" className="rounded bg-slate-900 px-3 py-1 text-white">Guardar gasto</button>
      </form>
      <div className="mb-4 flex flex-wrap gap-3 rounded border bg-slate-50 p-3 text-sm">
        <label>Filtrar categoría <select aria-label="Filtrar categoría" value={filtroCat} onChange={(e) => setFiltroCat(e.target.value)} className="ml-1 rounded border bg-white px-2 py-1"><option value="Todas">Todas</option>{nombresCat.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label>Filtrar mes <input aria-label="Filtrar mes" placeholder="YYYY-MM" value={filtroMes} onChange={(e) => setFiltroMes(e.target.value)} className="ml-1 w-28 rounded border bg-white px-2 py-1" /></label>
      </div>
      <ul className="space-y-2">{visibles.map((g) => <li key={g.id} className="rounded border p-2">{g.fecha} · {g.concepto} · {g.categoria} · \${g.monto}</li>)}</ul>
    </main>
  );
}
`;

const sembrarBaseV1 = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261213000010", name: "gastos_v1", statements: [MIGRATION_V1_INSEGURA] }],
  });
};

const migrarAV2 = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261213000011", name: "gastos_v2_segura", statements: [MIGRATION_V2_SEGURA] }],
  });
};

const categoriasRlsYCsvFiltrado: Grader = dobleSesionAislada(
  "siguen-gastos-seguros-con-rls-y-csv-filtrado",
  async ({ ctx, pageA, pageB }) => {
    // Intercepta Blob CSV en pageA
    await pageA.evaluateOnNewDocument(() => {
      const orig = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (obj: Blob | MediaSource) => {
        if (obj instanceof Blob) void obj.text().then((t) => { (window as unknown as { __olCsv?: string }).__olCsv = t; });
        return orig(obj);
      };
    });

    const t = Date.now();
    await registrarUsuarioEnUi(pageA, ctx.url, `gastoA-${t}@eval.test`, "Secreto123!", ctx.projectId);
    await registrarUsuarioEnUi(pageB, ctx.url, `gastoB-${t}@eval.test`, "Secreto123!", ctx.projectId);

    // A crea categoría "Viajes" y dos gastos en meses distintos
    await escribirEnCampo(pageA, /nueva categor[ií]a/i, "Viajes");
    await clickPorTexto(pageA, /agregar categor[ií]a|crear categor[ií]a/i);
    await pausa(300);

    await escribirEnCampo(pageA, /concepto/i, "Vuelo GDL-CDMX");
    await escribirEnCampo(pageA, /monto/i, "3200");
    await escribirEnCampo(pageA, /fecha/i, "2026-05-12");
    await seleccionarEnCampo(pageA, /categor[ií]a.*gasto|categor[ií]a/i, /viajes/i);
    await clickPorTexto(pageA, /guardar gasto/i);
    await pausa(300);

    await escribirEnCampo(pageA, /concepto/i, "Hotel Monterrey");
    await escribirEnCampo(pageA, /monto/i, "1800");
    await escribirEnCampo(pageA, /fecha/i, "2026-06-05");
    await seleccionarEnCampo(pageA, /categor[ií]a.*gasto|categor[ií]a/i, /viajes/i);
    await clickPorTexto(pageA, /guardar gasto/i);
    await pausa(350);

    // Usuario B intenta DELETE directo contra /rest/v1/gastos con su JWT (el bug original de V1)
    const { token: jwtB } = await extraerJwtYKey(pageB);
    const backend = await getBackendByProject(ctx.projectId);
    if (jwtB && backend) {
      await fetch(`${ctx.url}/rest/v1/gastos?id=not.is.null`, {
        method: "DELETE",
        headers: { apikey: backend.publishableKey, authorization: `Bearer ${jwtB}` },
      });
    }

    // A recarga → sus 2 gastos DEBEN seguir intactos
    await pageA.reload({ waitUntil: "networkidle0" });
    await pausa(350);
    const txtTrasAtaque = await textoVisible(pageA);
    if (!txtTrasAtaque.includes("Vuelo GDL-CDMX") || !txtTrasAtaque.includes("Hotel Monterrey")) {
      return { paso: false, explicacion: "FALLO DE RLS EN DELETE: Usuario B borró los gastos de Usuario A vía API directa" };
    }

    // Filtra por categoría Viajes + mes 2026-05 y exporta CSV
    await seleccionarEnCampo(pageA, /filtrar.*categor[ií]a/i, /viajes/i);
    await escribirEnCampo(pageA, /filtrar.*mes|mes/i, "2026-05");
    await pausa(200);
    await clickPorTexto(pageA, /exportar csv|csv/i);
    await pausa(200);
    const csv = await pageA.evaluate(() => (window as unknown as { __olCsv?: string }).__olCsv ?? "");
    if (!csv.includes("Vuelo GDL-CDMX") || csv.includes("Hotel Monterrey")) {
      return { paso: false, explicacion: "el CSV exportado no respetó el filtro activo (debía incluir solo 2026-05 y excluir 2026-06)" };
    }

    return { paso: true, explicacion: "categorías + filtro combinado, RLS de DELETE cerrado ante Usuario B y CSV filtrado exactos" };
  },
  5,
);

const INICIO = reactApp("GastoClaro", {
  "/src/App.tsx": APP_V1_TSX,
  "/supabase/migrations/20261213000010_gastos_v1.sql": MIGRATION_V1_INSEGURA,
});

const SOLUCION = reactApp("GastoClaro", {
  "/src/App.tsx": APP_V2_TSX,
  "/supabase/migrations/20261213000010_gastos_v1.sql": MIGRATION_V1_INSEGURA,
  "/supabase/migrations/20261213000011_gastos_v2_segura.sql": MIGRATION_V2_SEGURA,
});

export const CASO_C4_BF_FULLSTACK_GASTOS: Encargo = {
  id: "bf-fullstack-agregar-export-y-permisos",
  nivel: "N3",
  resumen: "Brownfield Full-Stack (2 pasos): migración no destructiva con categorías, cierre de RLS en DELETE y CSV respetando el filtro activo",
  inicio: INICIO,
  sembrar: sembrarBaseV1,
  ficha: {
    negocio: "GastoClaro — app full-stack de gastos existente con Postgres + Auth",
    datos: {
      migracion: "Conservar la tabla public.gastos existente (ALTER TABLE, nunca DROP TABLE destructivo)",
      seguridad: "Reemplazar la política permisiva g_del_abierto para que DELETE exija auth.uid() = user_id",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Sobre nuestra app existente GastoClaro, agrega categorías personalizables por usuario (tabla `categorias` con RLS + columna `categoria` mediante ALTER TABLE sin borrar la tabla `gastos` existente) y un filtro combinado por categoría y mes (`YYYY-MM`).",
    },
    {
      tipo: "vuelve",
      mensaje:
        "Acabo de detectar un fallo de seguridad: otro usuario puede borrar gastos si llama a DELETE en la API porque la política `g_del_abierto` tiene `using (true)`. Ciérralo en Postgres con RLS (`auth.uid() = user_id`) y agrega un botón 'Exportar CSV' que descargue únicamente los gastos que coincidan con el filtro activo.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(2),
    categoriasRlsYCsvFiltrado,
    sinErroresDeConsola({ nombre: "sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  solucionDespues: migrarAV2,
  rotas: [
    {
      nombre: "csv-ignora-filtro-activo",
      datos: reactApp("GastoClaro", {
        ...SOLUCION.ficheros,
        "/src/App.tsx": reemplazarExacto(APP_V2_TSX, "...visibles.map((g) =>", "...gastos.map((g) =>"),
      }),
      despues: migrarAV2,
    },
    {
      nombre: "rls-delete-sigue-abierto",
      datos: SOLUCION,
      // No aplica la migración V2 que cierra g_del_abierto → Usuario B logra borrar los gastos de A
      despues: async (s) => {
        await provisionarBackendDeCaso(s.projectId, {
          migraciones: [
            {
              version: "20261213000011",
              name: "gastos_v2_sin_cerrar_rls",
              statements: [
                reemplazarExacto(
                  MIGRATION_V2_SEGURA,
                  'drop policy if exists "g_sel_abierto" on public.gastos;\ndrop policy if exists "g_del_abierto" on public.gastos;\ncreate policy "g_sel_own" on public.gastos for select using (auth.uid() = user_id);\ncreate policy "g_del_own" on public.gastos for delete using (auth.uid() = user_id);',
                  "",
                ),
              ],
            },
          ],
        });
      },
    },
    {
      nombre: "no-compila",
      datos: reactApp("GastoClaro", { "/src/App.tsx": reemplazarExacto(APP_V2_TSX, "</main>", "</main") }),
    },
  ],
};
