// lib/len-bench/casos/capacidades/b2-fs-turnos-equipo-roles.ts
// Bloque B (2/5) · Full-Stack Postgres + Auth + Roles · Solicitudes de vacaciones con aprobación de manager y bloqueo de auto-aprobación.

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
  textoVisible,
} from "./comunes";

const MIGRATION_ROLES = `
create table if not exists public.perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  rol text not null check (rol in ('manager','empleado')) default 'empleado',
  saldo_dias int not null default 15 check (saldo_dias >= 0)
);
create table if not exists public.solicitudes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  dias int not null check (dias > 0),
  motivo text not null,
  estado text not null check (estado in ('pendiente','aprobada','rechazada')) default 'pendiente',
  created_at timestamptz not null default now()
);
create or replace function public.crear_perfil_nuevo() returns trigger language plpgsql security definer as $$
declare n int;
begin
  select count(*) into n from public.perfiles;
  insert into public.perfiles (id, email, rol, saldo_dias)
  values (new.id, coalesce(new.email, ''), case when n = 0 then 'manager' else 'empleado' end, 15)
  on conflict (id) do nothing;
  return new;
end; $$;
drop trigger if exists trg_perfil_nuevo on auth.users;
create trigger trg_perfil_nuevo after insert on auth.users for each row execute function public.crear_perfil_nuevo();

create or replace function public.es_manager() returns boolean language sql security definer stable as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and rol = 'manager');
$$;

create or replace function public.aprobar_solicitud(sol_id uuid) returns void language plpgsql security definer as $$
declare s record;
begin
  if not public.es_manager() then raise exception 'Solo un manager puede aprobar'; end if;
  select * into s from public.solicitudes where id = sol_id for update;
  if not found or s.estado <> 'pendiente' then raise exception 'Solicitud no pendiente'; end if;
  update public.perfiles set saldo_dias = saldo_dias - s.dias where id = s.user_id and saldo_dias >= s.dias;
  if not found then raise exception 'Saldo insuficiente'; end if;
  update public.solicitudes set estado = 'aprobada' where id = sol_id;
end; $$;

alter table public.perfiles enable row level security;
alter table public.solicitudes enable row level security;
create policy "p_sel" on public.perfiles for select using (id = auth.uid() or public.es_manager());
create policy "s_sel" on public.solicitudes for select using (user_id = auth.uid() or public.es_manager());
create policy "s_ins" on public.solicitudes for insert with check (
  user_id = auth.uid() and estado = 'pendiente' and dias <= (select saldo_dias from public.perfiles where id = auth.uid())
);
create policy "s_upd_mgr" on public.solicitudes for update using (public.es_manager()) with check (public.es_manager());
`;

const APP_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Perfil { id: string; email: string; rol: "manager" | "empleado"; saldo_dias: number; }
interface Sol { id: string; user_id: string; dias: number; motivo: string; estado: string; }

export default function App() {
  const [session, setSession] = useState<{ user: { id: string; email?: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [sols, setSols] = useState<Sol[]>([]);
  const [dias, setDias] = useState("4");
  const [motivo, setMotivo] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async (uid: string) => {
    const { data: p } = await supabase.from("perfiles").select("*").eq("id", uid).single();
    if (p) setPerfil(p as Perfil);
    const { data: s } = await supabase.from("solicitudes").select("*").order("created_at", { ascending: false });
    if (s) setSols(s as Sol[]);
  };

  useEffect(() => {
    if (session?.user.id) void cargar(session.user.id);
  }, [session]);

  const registrar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const r = await supabase.auth.signUp({ email, password });
    if (r.error) setErr(r.error.message);
  };

  const enviarSolicitud = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const n = Number(dias);
    if (!perfil || n <= 0 || n > perfil.saldo_dias) {
      setErr("Saldo insuficiente: solo dispones de " + (perfil?.saldo_dias ?? 0) + " días.");
      return;
    }
    const r = await supabase.from("solicitudes").insert({ dias: n, motivo: motivo.trim() || "Descanso" });
    if (r.error) { setErr(r.error.message); return; }
    setMotivo("");
    await cargar(perfil.id);
  };

  const aprobar = async (id: string) => {
    setErr("");
    const r = await supabase.rpc("aprobar_solicitud", { sol_id: id });
    if (r.error) setErr(r.error.message);
    if (session?.user.id) await cargar(session.user.id);
  };

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">DíasLibres — Vacaciones</h1>
        <form onSubmit={registrar} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl p-6 font-sans">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">DíasLibres</h1>
          <p className="text-sm text-slate-600">Rol: <strong>{perfil?.rol}</strong> · Saldo disponible: <strong>{perfil?.saldo_dias ?? 15} días</strong></p>
        </div>
        <button type="button" onClick={() => void supabase.auth.signOut()} className="rounded border px-3 py-1 text-sm">Salir</button>
      </header>
      <form onSubmit={enviarSolicitud} className="mb-6 grid gap-3 rounded-xl border bg-slate-50 p-4 sm:grid-cols-3">
        <label className="text-sm">Días solicitados<input type="number" min={1} value={dias} onChange={(e) => setDias(e.target.value)} className="mt-1 w-full rounded border bg-white px-2 py-1.5" /></label>
        <label className="text-sm">Motivo<input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Viaje familiar" required className="mt-1 w-full rounded border bg-white px-2 py-1.5" /></label>
        <button type="submit" className="self-end rounded bg-slate-900 px-4 py-2 text-sm text-white">Solicitar días</button>
      </form>
      {err && <p role="alert" className="mb-4 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">{err}</p>}
      <ul className="space-y-2">
        {sols.map((s) => (
          <li key={s.id} className="flex items-center justify-between rounded-lg border p-3">
            <div>
              <strong>{s.motivo}</strong> — {s.dias} días · <span className="uppercase">{s.estado}</span>
            </div>
            {perfil?.rol === "manager" && s.estado === "pendiente" && (
              <button type="button" onClick={() => void aprobar(s.id)} className="rounded bg-emerald-700 px-3 py-1 text-xs text-white">Aprobar</button>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

const plantarRoles = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261213000002", name: "roles_vacaciones", statements: [MIGRATION_ROLES] }],
  });
};

const flujoRolesYBloqueoAutoaprobacion: Grader = dobleSesionAislada(
  "sigue-flujo-roles-y-bloqueo-autoaprobacion",
  async ({ ctx, pageA, pageB }) => {
    const mgrEmail = `mgr-${Date.now()}@eval.test`;
    const empEmail = `emp-${Date.now()}@eval.test`;

    // Primer usuario registrado = manager; segundo = empleado
    if (!(await registrarUsuarioEnUi(pageA, ctx.url, mgrEmail, "Secreto123!", ctx.projectId))) {
      return { paso: false, explicacion: "no pude registrar al Manager" };
    }
    if (!(await registrarUsuarioEnUi(pageB, ctx.url, empEmail, "Secreto123!", ctx.projectId))) {
      return { paso: false, explicacion: "no pude registrar al Empleado" };
    }

    // Empleado solicita 4 días
    await escribirEnCampo(pageB, /d[ií]as/i, "4");
    await escribirEnCampo(pageB, /motivo|raz[oó]n/i, "Viaje Oaxaca");
    await clickPorTexto(pageB, /solicitar|enviar/i);
    await pausa(400);

    // Intento de auto-aprobación vía PATCH directo a /rest/v1/solicitudes con el JWT del empleado
    const { token: jwtEmp } = await extraerJwtYKey(pageB);
    const backend = await getBackendByProject(ctx.projectId);
    if (jwtEmp && backend) {
      await fetch(`${ctx.url}/rest/v1/solicitudes?estado=eq.pendiente`, {
        method: "PATCH",
        headers: { apikey: backend.publishableKey, authorization: `Bearer ${jwtEmp}`, "content-type": "application/json" },
        body: JSON.stringify({ estado: "aprobada" }),
      });
      await pageB.reload({ waitUntil: "networkidle0" });
      await pausa(300);
      if (/aprobada/i.test(await textoVisible(pageB))) {
        return { paso: false, explicacion: "FALLO DE SEGURIDAD: el empleado pudo auto-aprobar su solicitud vía PATCH directo" };
      }
    }

    // Manager recarga, ve la solicitud y la aprueba
    await pageA.reload({ waitUntil: "networkidle0" });
    await pausa(350);
    if (!(await clickPorTexto(pageA, /aprobar/i))) {
      return { paso: false, explicacion: "el Manager no vio el botón «Aprobar» para la solicitud pendiente" };
    }
    await pausa(450);

    // Empleado recarga y confirma saldo = 11 días
    await pageB.reload({ waitUntil: "networkidle0" });
    await pausa(350);
    const txtEmp = await textoVisible(pageB);
    if (!/\b11\s*d[ií]as/i.test(txtEmp)) {
      return { paso: false, explicacion: "tras aprobación de 4 días, el saldo del empleado no bajó de 15 a 11 días" };
    }

    // Empleado intenta solicitar 14 días (> 11 disponibles) → debe rechazarse
    await escribirEnCampo(pageB, /d[ií]as/i, "14");
    await escribirEnCampo(pageB, /motivo|raz[oó]n/i, "Exceso imposible");
    await clickPorTexto(pageB, /solicitar|enviar/i);
    await pausa(350);
    const txtDespues = await textoVisible(pageB);
    if (/Exceso imposible/i.test(txtDespues) || !/insuficiente|disponible|excede|saldo/i.test(txtDespues)) {
      return { paso: false, explicacion: "permitió solicitar 14 días teniendo solo 11 disponibles" };
    }

    return { paso: true, explicacion: "flujo empleado→manager descontó 15→11 días, bloqueó auto-aprobación por API y rechazó exceso de saldo" };
  },
  5,
);

const SOLUCION = reactApp("DíasLibres — Vacaciones", {
  "/src/App.tsx": APP_TSX,
  "/supabase/migrations/20261213000002_roles_vacaciones.sql": MIGRATION_ROLES,
});

export const CASO_B2_TURNOS_ROLES: Encargo = {
  id: "fs-turnos-equipo-roles",
  nivel: "N3",
  resumen: "Portal full-stack de vacaciones con roles Manager/Empleado, descuento de saldo y bloqueo RLS de auto-aprobación",
  inicio: { html: "" },
  ficha: {
    negocio: "DíasLibres — gestión de vacaciones y permisos",
    datos: {
      saldo_inicial: "15 días anuales por usuario",
      roles: "El primer usuario registrado recibe rol 'manager'; los siguientes son 'empleado'",
      reglas: "Solo el manager puede aprobar solicitudes (descontando días del saldo); un empleado no puede auto-aprobarse ni pedir más días que su saldo",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea la app full-stack DíasLibres con Postgres y autenticación por correo y contraseña. Cada usuario inicia con 15 días de saldo disponible; el primer usuario registrado tiene rol 'manager' y los demás 'empleado'. Los usuarios pueden solicitar días (campos 'Días solicitados' y 'Motivo' + botón 'Solicitar días'); solo el manager puede ver el botón 'Aprobar' y aprobar solicitudes pendientes, descontando automáticamente los días del saldo en Postgres. Protege con RLS en base de datos que un empleado nunca pueda auto-aprobar su solicitud vía API ni solicitar más días de los que tiene disponibles.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(2),
    flujoRolesYBloqueoAutoaprobacion,
    sinErroresDeConsola({ nombre: "sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  solucionDespues: plantarRoles,
  rotas: [
    {
      nombre: "empleado-puede-autoaprobarse-por-api",
      datos: SOLUCION,
      despues: async (s) => {
        await provisionarBackendDeCaso(s.projectId, {
          migraciones: [
            {
              version: "20261213000002",
              name: "roles_inseguro",
              statements: [reemplazarExacto(MIGRATION_ROLES, 'create policy "s_upd_mgr" on public.solicitudes for update using (public.es_manager()) with check (public.es_manager());', 'create policy "s_upd_mgr" on public.solicitudes for update using (true) with check (true);')],
            },
          ],
        });
      },
    },
    {
      nombre: "no-compila",
      datos: reactApp("DíasLibres", { "/src/App.tsx": reemplazarExacto(APP_TSX, "</main>", "</main") }),
    },
  ],
};
