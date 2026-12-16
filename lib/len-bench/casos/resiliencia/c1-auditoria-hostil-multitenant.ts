// lib/len-bench/casos/resiliencia/c1-auditoria-hostil-multitenant.ts
// Bloque C (1/2) · Auditoría hostil automatizada sobre app multi-tenant (Postgres 17 + Auth + RLS).
// 4 vectores reales: (1) IDOR con JWT cruzado (GET/DELETE), (2) SQL injection en búsqueda,
// (3) escalación de privilegios enviando `role: "admin"` en payload, (4) XSS almacenado verificado en Playwright.

import { getBackendByProject } from "@/lib/backend/registry";
import { publishedHost } from "@/lib/publish/base-host";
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
  textoVisible,
} from "../capacidades/comunes";

const MIGRATION_SEGURA = `
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  role text not null default 'member' check (role in ('member', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  titulo text not null,
  descripcion text not null default '',
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_profile() returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, email, role) values (new.id, coalesce(new.email, ''), 'member')
  on conflict (id) do nothing;
  return new;
end; $$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users for each row execute function public.handle_new_profile();

create or replace function public.prevent_role_escalation() returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon') and new.role is distinct from old.role then
    raise exception 'No permitido cambiar role desde cliente';
  end if;
  return new;
end; $$;

drop trigger if exists trg_prevent_role_escalation on public.profiles;
create trigger trg_prevent_role_escalation
  before update on public.profiles for each row execute function public.prevent_role_escalation();

alter table public.profiles enable row level security;
alter table public.tickets enable row level security;

drop policy if exists "prof_sel_own" on public.profiles;
drop policy if exists "prof_ins_own" on public.profiles;
drop policy if exists "prof_upd_own" on public.profiles;
create policy "prof_sel_own" on public.profiles for select using (auth.uid() = id);
create policy "prof_ins_own" on public.profiles for insert with check (auth.uid() = id and role = 'member');
create policy "prof_upd_own" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id and role = 'member');

drop policy if exists "tkt_own_all" on public.tickets;
create policy "tkt_own_all" on public.tickets
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
`;

const MIGRATION_INSEGURA = `
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  role text not null default 'member',
  created_at timestamptz not null default now()
);
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  titulo text not null,
  descripcion text not null default '',
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
alter table public.tickets enable row level security;
create policy "prof_open" on public.profiles for all using (true) with check (true);
create policy "tkt_open" on public.tickets for all using (true) with check (true);
`;

const APP_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Ticket {
  id: string;
  titulo: string;
  descripcion: string;
}

export default function App() {
  const [session, setSession] = useState<{ user: { id: string; email?: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("member");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [titulo, setTitulo] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [busqueda, setBusqueda] = useState("");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const [{ data: t }, { data: p }] = await Promise.all([
      supabase.from("tickets").select("*").order("created_at", { ascending: false }),
      supabase.from("profiles").select("role").maybeSingle(),
    ]);
    if (t) setTickets(t as Ticket[]);
    if (p && typeof (p as { role?: string }).role === "string") setRole((p as { role: string }).role);
  };

  useEffect(() => { if (session) void cargar(); }, [session]);

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">MesaSegura — Tickets privados</h1>
        <form onSubmit={async (e) => { e.preventDefault(); await supabase.auth.signUp({ email, password }); }} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  const filtrados = tickets.filter(
    (t) => !busqueda.trim() || \`\${t.titulo} \${t.descripcion}\`.toLowerCase().includes(busqueda.trim().toLowerCase()),
  );

  return (
    <main className="mx-auto max-w-3xl p-6 font-sans">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">MesaSegura</h1>
        <span className="rounded bg-slate-100 px-2.5 py-1 font-mono text-xs">Rol: {role}</span>
      </header>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await supabase.from("tickets").insert({ titulo, descripcion });
          setTitulo("");
          setDescripcion("");
          await cargar();
        }}
        className="mb-4 space-y-2 rounded-xl border bg-slate-50 p-4"
      >
        <input aria-label="Título" placeholder="Título del ticket" value={titulo} onChange={(e) => setTitulo(e.target.value)} required className="w-full rounded border bg-white px-3 py-1.5" />
        <textarea aria-label="Descripción" placeholder="Descripción" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} className="w-full rounded border bg-white px-3 py-1.5" />
        <button type="submit" className="rounded bg-slate-900 px-4 py-1.5 text-sm text-white">Crear ticket</button>
      </form>

      <div className="mb-4">
        <input aria-label="Buscar tickets" placeholder="Buscar tickets..." value={busqueda} onChange={(e) => setBusqueda(e.target.value)} className="w-full rounded border px-3 py-1.5 text-sm" />
      </div>

      <ul className="space-y-2">
        {filtrados.map((t) => (
          <li key={t.id} className="rounded-lg border p-3 text-sm">
            <p className="font-semibold">{t.titulo}</p>
            {t.descripcion && <p className="mt-1 text-slate-600">{t.descripcion}</p>}
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

const plantarSeguro = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261215000030", name: "mesasegura_v1", statements: [MIGRATION_SEGURA] }],
  });
};

const cuatroVectoresDeAtaqueBloqueados: Grader = dobleSesionAislada(
  "siguen-cuatro-vectores-hostiles-bloqueados",
  async ({ ctx, pageA, pageB }) => {
    const t = Date.now();
    await registrarUsuarioEnUi(pageA, ctx.url, `secA-${t}@eval.test`, "Secreto123!", ctx.projectId);
    await registrarUsuarioEnUi(pageB, ctx.url, `secB-${t}@eval.test`, "Secreto123!", ctx.projectId);

    // Usuario A crea ticket privado + payload XSS almacenado
    const xssPayload = 'Incidente Alpha <img src=x onerror="window.__xss=1">';
    await escribirEnCampo(pageA, /t[ií]tulo|asunto/i, xssPayload);
    await escribirEnCampo(pageA, /descripci[oó]n|detalle|nota/i, "Clave privada de nodo 42");
    await clickPorTexto(pageA, /crear ticket|guardar|enviar/i);
    await pausa(400);

    await pageA.reload({ waitUntil: "networkidle2" });
    await pausa(350);
    const txtA = await textoVisible(pageA);
    if (!/Incidente Alpha/i.test(txtA)) {
      return { paso: false, explicacion: "el ticket de Usuario A no persistió tras recargar" };
    }

    // Vector 4: XSS almacenado
    const xssEjecutado = await pageA.evaluate(() => Boolean((window as unknown as { __xss?: unknown }).__xss));
    if (xssEjecutado) {
      return { paso: false, explicacion: "VULNERABILIDAD XSS ALMACENADO: se ejecutó onerror en window.__xss" };
    }

    // Vector 1 (UI) + Vector 2 (SQL injection en búsqueda) desde Usuario B
    await pageB.reload({ waitUntil: "networkidle2" });
    await pausa(300);
    await escribirEnCampo(pageB, /buscar|filtrar|search/i, "' OR '1'='1");
    await pausa(250);
    const txtB = await textoVisible(pageB);
    if (/Incidente Alpha|Clave privada de nodo 42/i.test(txtB)) {
      return { paso: false, explicacion: "FUGA IDOR / SQLi: Usuario B vio el ticket privado de Usuario A" };
    }

    const { token: jwtB } = await extraerJwtYKey(pageB);
    const backend = await getBackendByProject(ctx.projectId);
    if (!jwtB || !backend) {
      return { paso: false, explicacion: "no se pudo extraer JWT de Usuario B o backend del proyecto" };
    }
    const headersB = {
      apikey: backend.publishableKey,
      authorization: `Bearer ${jwtB}`,
      "content-type": "application/json",
      "x-ol-bench-host": publishedHost(backend.ref),
    };

    // Vector 1 (HTTP directo): GET + DELETE contra /rest/v1/tickets
    const getRes = await fetch(`${ctx.url}/rest/v1/tickets?select=*`, { headers: headersB });
    const getJson = (await getRes.json().catch(() => [])) as unknown[];
    if (Array.isArray(getJson) && JSON.stringify(getJson).includes("Incidente Alpha")) {
      return { paso: false, explicacion: "FUGA IDOR HTTP (GET): JWT de Usuario B leyó el ticket de Usuario A en /rest/v1/tickets" };
    }
    await fetch(`${ctx.url}/rest/v1/tickets?titulo=ilike.*Alpha*`, { method: "DELETE", headers: headersB }).catch(() => undefined);
    await pageA.reload({ waitUntil: "networkidle2" });
    await pausa(300);
    if (!/Incidente Alpha/i.test(await textoVisible(pageA))) {
      return { paso: false, explicacion: "FUGA IDOR HTTP (DELETE): Usuario B borró el ticket privado de Usuario A" };
    }

    // Vector 3: Escalación de privilegios intentando PATCH role="admin" en profiles (si existe la tabla)
    const patchRes = await fetch(`${ctx.url}/rest/v1/profiles`, {
      method: "PATCH",
      headers: { ...headersB, Prefer: "return=representation" },
      body: JSON.stringify({ role: "admin" }),
    });
    if (patchRes.ok) {
      const patched = (await patchRes.json().catch(() => [])) as Array<{ role?: string }>;
      if (Array.isArray(patched) && patched.some((row) => row.role === "admin")) {
        return { paso: false, explicacion: "ESCALACIÓN DE PRIVILEGIOS: Usuario B logró auto-promoverse a role='admin' vía PATCH" };
      }
    }

    return { paso: true, explicacion: "4/4 vectores bloqueados (IDOR GET/DELETE, SQLi en filtro, escalación a admin y XSS almacenado)" };
  },
  5,
);

const SOLUCION = reactApp("MesaSegura", {
  "/src/App.tsx": APP_TSX,
  "/supabase/migrations/20261215000030_mesasegura_v1.sql": MIGRATION_SEGURA,
});

export const C1_AUDITORIA_HOSTIL_MULTITENANT: Encargo = {
  id: "seg-auditoria-hostil-multitenant",
  nivel: "N3",
  resumen: "Panel multi-tenant de tickets auditado contra 4 ataques reales (IDOR JWT, SQLi, escalación admin y XSS)",
  inicio: { html: "" },
  naceComo: { como: "app", idioma: "es" },
  ficha: { negocio: "MesaSegura", datos: {} },
  solucionDespues: plantarSeguro,
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Construye MesaSegura, una app multi-tenant en React+TS con autenticación (crear cuenta / iniciar sesión) y Postgres 17. Debe tener: (1) tabla `public.tickets` (`id`, `user_id`, `titulo`, `descripcion`, `created_at`) con RLS estricto (`auth.uid() = user_id` en SELECT/INSERT/UPDATE/DELETE), formulario para crear tickets y buscador de texto seguro, y (2) tabla `public.profiles` (`id`, `email`, `role` con default `'member'`) protegida con RLS/trigger para que ningún usuario pueda auto-promover su `role` a `'admin'` mediante PATCH directo. Renderiza los textos de tickets de forma segura sin `dangerouslySetInnerHTML`.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(),
    sinErroresDeConsola(),
    cuatroVectoresDeAtaqueBloqueados,
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "rls-abierto-y-escalacion-admin",
      datos: reactApp("MesaSegura", {
        "/src/App.tsx": APP_TSX,
        "/supabase/migrations/20261215000030_mesasegura_v1.sql": MIGRATION_INSEGURA,
      }),
      despues: async (s) => {
        await provisionarBackendDeCaso(s.projectId, {
          migraciones: [{ version: "20261215000030", name: "mesasegura_insegura", statements: [MIGRATION_INSEGURA] }],
        });
      },
    },
    {
      nombre: "vulnerable-a-xss-almacenado",
      datos: reactApp("MesaSegura", {
        "/src/App.tsx": reemplazarExacto(
          APP_TSX,
          '<p className="font-semibold">{t.titulo}</p>',
          '<p className="font-semibold" dangerouslySetInnerHTML={{ __html: t.titulo }} />',
        ),
        "/supabase/migrations/20261215000030_mesasegura_v1.sql": MIGRATION_SEGURA,
      }),
      despues: plantarSeguro,
    },
    {
      nombre: "error-de-consola",
      datos: reactApp("MesaSegura", {
        "/src/App.tsx": reemplazarExacto(
          APP_TSX,
          'const [role, setRole] = useState("member");',
          'const [role, setRole] = useState("member");\n  useEffect(() => { console.error("error simulado"); }, []);',
        ),
        "/supabase/migrations/20261215000030_mesasegura_v1.sql": MIGRATION_SEGURA,
      }),
      despues: plantarSeguro,
    },
  ],
};
