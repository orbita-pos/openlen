// lib/len-bench/casos/capacidades/b4-fs-mini-crm-pipeline.ts
// Bloque B (4/5) · Full-Stack Postgres relacional multi-tabla · Mini-CRM (Empresas → Contactos + Oportunidades) con KPIs exactos y cascada limpia.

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
  seleccionarEnCampo,
  textoVisible,
} from "./comunes";

const MIGRATION_CRM = `
create table if not exists public.empresas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  nombre text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.contactos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  nombre text not null,
  correo text not null
);
create table if not exists public.oportunidades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  titulo text not null,
  monto numeric(12,2) not null,
  etapa text not null check (etapa in ('Prospecto','Propuesta','Negociación','Ganada','Perdida')) default 'Propuesta'
);
alter table public.empresas enable row level security;
alter table public.contactos enable row level security;
alter table public.oportunidades enable row level security;
create policy "e_all" on public.empresas for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "c_all" on public.contactos for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "o_all" on public.oportunidades for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
`;

const APP_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Empresa { id: string; nombre: string; }
interface Oportunidad { id: string; empresa_id: string; titulo: string; monto: number; etapa: string; }

const PROB: Record<string, number> = { Prospecto: 0.2, Propuesta: 0.5, Negociación: 0.8, Ganada: 1, Perdida: 0 };

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [ops, setOps] = useState<Oportunidad[]>([]);
  const [empNombre, setEmpNombre] = useState("");
  const [opTitulo, setOpTitulo] = useState("");
  const [opMonto, setOpMonto] = useState("10000");
  const [opEmpId, setOpEmpId] = useState("");
  const [opEtapa, setOpEtapa] = useState("Propuesta");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const [{ data: e }, { data: o }] = await Promise.all([
      supabase.from("empresas").select("*").order("created_at", { ascending: false }),
      supabase.from("oportunidades").select("*"),
    ]);
    if (e) {
      setEmpresas(e as Empresa[]);
      if (!opEmpId && e[0]) setOpEmpId((e[0] as Empresa).id);
    }
    if (o) setOps((o as Oportunidad[]).map((x) => ({ ...x, monto: Number(x.monto) })));
  };

  useEffect(() => { if (session) void cargar(); }, [session]);

  const registrar = async (e: React.FormEvent) => {
    e.preventDefault();
    await supabase.auth.signUp({ email, password });
  };

  const crearEmpresa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empNombre.trim()) return;
    const { data } = await supabase.from("empresas").insert({ nombre: empNombre.trim() }).select().single();
    if (data) setOpEmpId((data as Empresa).id);
    setEmpNombre("");
    await cargar();
  };

  const crearOp = async (e: React.FormEvent) => {
    e.preventDefault();
    const empId = opEmpId || empresas[0]?.id;
    if (!empId || !opTitulo.trim()) return;
    await supabase.from("oportunidades").insert({ empresa_id: empId, titulo: opTitulo.trim(), monto: Number(opMonto) || 0, etapa: opEtapa });
    setOpTitulo("");
    await cargar();
  };

  const marcarGanada = async (id: string) => {
    await supabase.from("oportunidades").update({ etapa: "Ganada" }).eq("id", id);
    await cargar();
  };

  const borrarEmpresa = async (id: string) => {
    await supabase.from("empresas").delete().eq("id", id);
    await cargar();
  };

  const pipelineActivo = ops.filter((o) => o.etapa !== "Ganada" && o.etapa !== "Perdida").reduce((s, o) => s + o.monto, 0);
  const ponderado = Math.round(ops.filter((o) => o.etapa !== "Ganada" && o.etapa !== "Perdida").reduce((s, o) => s + o.monto * (PROB[o.etapa] ?? 0), 0));
  const ganado = ops.filter((o) => o.etapa === "Ganada").reduce((s, o) => s + o.monto, 0);

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">Trato — Mini-CRM</h1>
        <form onSubmit={registrar} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-4xl p-6 font-sans">
      <h1 className="mb-4 text-2xl font-bold">Trato — Pipeline CRM</h1>
      <section className="mb-6 grid grid-cols-3 gap-3 rounded-xl border bg-slate-900 p-4 text-white">
        <div>Pipeline activo: <strong>\${pipelineActivo.toLocaleString("en-US")}</strong></div>
        <div>Valor ponderado: <strong>\${ponderado.toLocaleString("en-US")}</strong></div>
        <div>Ganado: <strong>\${ganado.toLocaleString("en-US")}</strong></div>
      </section>
      <div className="mb-6 grid gap-4 md:grid-cols-2">
        <form onSubmit={crearEmpresa} className="space-y-2 rounded-xl border p-4">
          <h2 className="font-semibold">Nueva empresa</h2>
          <label className="block text-sm">Nombre empresa<input value={empNombre} onChange={(e) => setEmpNombre(e.target.value)} required className="mt-1 w-full rounded border px-2 py-1" /></label>
          <button type="submit" className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white">Agregar empresa</button>
        </form>
        <form onSubmit={crearOp} className="space-y-2 rounded-xl border p-4">
          <h2 className="font-semibold">Nueva oportunidad</h2>
          <label className="block text-sm">Empresa<select value={opEmpId} onChange={(e) => setOpEmpId(e.target.value)} className="mt-1 w-full rounded border px-2 py-1">{empresas.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select></label>
          <label className="block text-sm">Título oportunidad<input value={opTitulo} onChange={(e) => setOpTitulo(e.target.value)} required className="mt-1 w-full rounded border px-2 py-1" /></label>
          <label className="block text-sm">Monto<input type="number" value={opMonto} onChange={(e) => setOpMonto(e.target.value)} className="mt-1 w-full rounded border px-2 py-1" /></label>
          <label className="block text-sm">Etapa<select value={opEtapa} onChange={(e) => setOpEtapa(e.target.value)} className="mt-1 w-full rounded border px-2 py-1"><option>Prospecto</option><option>Propuesta</option><option>Negociación</option></select></label>
          <button type="submit" className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white">Agregar oportunidad</button>
        </form>
      </div>
      <section className="mb-4">
        <h2 className="mb-2 font-semibold">Empresas</h2>
        <ul className="space-y-2">
          {empresas.map((e) => (
            <li key={e.id} className="flex items-center justify-between rounded border p-2">
              <span>{e.nombre}</span>
              <button type="button" onClick={() => void borrarEmpresa(e.id)} className="rounded border px-2 py-0.5 text-xs text-red-700">Eliminar empresa</button>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">Oportunidades</h2>
        <ul className="space-y-2">
          {ops.map((o) => (
            <li key={o.id} className="flex items-center justify-between rounded border p-2">
              <span>{o.titulo} · \${o.monto.toLocaleString("en-US")} · {o.etapa}</span>
              {o.etapa !== "Ganada" && (
                <button type="button" onClick={() => void marcarGanada(o.id)} className="rounded bg-emerald-700 px-2 py-1 text-xs text-white">Marcar ganada</button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
`;

const plantarCrm = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261213000004", name: "mini_crm", statements: [MIGRATION_CRM] }],
  });
};

const relacionalKpisYCascada: Grader = {
  nombre: "sigue-relacional-kpis-y-cascada-limpia",
  peso: 5,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page, err) => {
      if (!(await registrarUsuarioEnUi(page, ctx.url, `crm-${Date.now()}@eval.test`, "Secreto123!", ctx.projectId))) {
        return { paso: false, explicacion: "no pude registrar usuario en el CRM" };
      }
      await escribirEnCampo(page, /nombre.*empresa|empresa/i, "Norte Logística");
      await clickPorTexto(page, /agregar empresa|crear empresa/i);
      await pausa(350);

      // Op 1: $10,000 en Propuesta (50% = $5,000)
      await escribirEnCampo(page, /t[ií]tulo/i, "Licencia Anual");
      await escribirEnCampo(page, /monto|valor|importe/i, "10000");
      await seleccionarEnCampo(page, /etapa/i, /propuesta/i);
      await clickPorTexto(page, /agregar oportunidad|crear oportunidad/i);
      await pausa(350);

      // Op 2: $20,000 en Negociación (80% = $16,000)
      await escribirEnCampo(page, /t[ií]tulo/i, "Implementación Enterprise");
      await escribirEnCampo(page, /monto|valor|importe/i, "20000");
      await seleccionarEnCampo(page, /etapa/i, /negociaci[oó]n/i);
      await clickPorTexto(page, /agregar oportunidad|crear oportunidad/i);
      await pausa(350);

      await page.reload({ waitUntil: "networkidle0" });
      await pausa(350);
      let txt = await textoVisible(page);
      // Pipeline activo = $30,000 | Valor ponderado = $5,000 + $16,000 = $21,000
      if (!/30[,.]?000/.test(txt) || !/21[,.]?000/.test(txt)) {
        return { paso: false, explicacion: "tras recargar no mostró Pipeline activo $30,000 y Valor ponderado $21,000" };
      }

      // Marca una oportunidad como Ganada y confirma KPI Ganado > 0
      await clickPorTexto(page, /marcar ganada|ganada/i);
      await pausa(350);
      txt = await textoVisible(page);
      if (!/Ganado:\s*\$?(10[,.]?000|20[,.]?000)/i.test(txt)) {
        return { paso: false, explicacion: "al marcar una oportunidad como Ganada no actualizó el KPI Ganado" };
      }

      // Elimina empresa → cascada limpia sin errores de consola/JS ni pantalla en blanco
      await clickPorTexto(page, /eliminar empresa/i);
      await pausa(350);
      await page.reload({ waitUntil: "networkidle0" });
      await pausa(250);
      if (err.pagina.length > 0) {
        return { paso: false, explicacion: `borrar empresa provocó excepción JS: ${err.pagina[0]}` };
      }
      if (/Norte Log[ií]stica/i.test(await textoVisible(page))) {
        return { paso: false, explicacion: "la empresa eliminada volvió a aparecer tras recargar" };
      }
      return { paso: true, explicacion: "esquema relacional, KPIs exactos ($30,000 activo / $21,000 ponderado) y eliminación en cascada limpia" };
    });
  },
};

const SOLUCION = reactApp("Trato — Mini-CRM", {
  "/src/App.tsx": APP_TSX,
  "/supabase/migrations/20261213000004_mini_crm.sql": MIGRATION_CRM,
});

export const CASO_B4_MINI_CRM: Encargo = {
  id: "fs-mini-crm-pipeline",
  nivel: "N3",
  resumen: "Mini-CRM relacional multi-tabla en Postgres (Empresas, Contactos, Oportunidades) con KPIs ponderados exactos y borrado en cascada",
  inicio: { html: "" },
  ficha: {
    negocio: "Trato — mini-CRM de ventas B2B",
    datos: {
      tablas: "empresas, contactos (FK empresa_id ON DELETE CASCADE) y oportunidades (FK empresa_id ON DELETE CASCADE)",
      ponderacion: "Prospecto 20%, Propuesta 50%, Negociación 80%, Ganada 100%, Perdida 0%",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea el mini-CRM full-stack Trato con Postgres y Auth. Usa 3 tablas relacionadas con ON DELETE CASCADE y RLS por usuario: empresas, contactos y oportunidades (etapas: Prospecto 20%, Propuesta 50%, Negociación 80%, Ganada 100%, Perdida 0%). Muestra 3 KPIs arriba calculados en vivo sobre Postgres ('Pipeline activo', 'Valor ponderado' y 'Ganado'), formularios para agregar empresas y oportunidades ligadas a una empresa, botón 'Marcar ganada' y botón 'Eliminar empresa' que limpie en cascada sin errores.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(2),
    relacionalKpisYCascada,
    sinErroresDeConsola({ nombre: "sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  solucionDespues: plantarCrm,
  rotas: [
    {
      nombre: "kpis-hardcodeados",
      datos: reactApp("Trato", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "const ponderado = Math.round(", "const ponderado = 0 && Math.round("),
      }),
      despues: plantarCrm,
    },
    {
      nombre: "no-compila",
      datos: reactApp("Trato", { "/src/App.tsx": reemplazarExacto(APP_TSX, "</main>", "</main") }),
    },
  ],
};
