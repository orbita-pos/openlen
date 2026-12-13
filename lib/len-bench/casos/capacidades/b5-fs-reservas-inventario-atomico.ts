// lib/len-bench/casos/capacidades/b5-fs-reservas-inventario-atomico.ts
// Bloque B (5/5) · ★ Difícil · Postgres + atomicidad bajo concurrencia · Cupo estricto de 2 plazas probado con 2 reservas simultáneas (Promise.all).

import type { Encargo, Grader, Siembra } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { dobleSesionAislada, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import {
  clickPorTexto,
  pausa,
  provisionarBackendDeCaso,
  reactApp,
  registrarUsuarioEnUi,
  reemplazarExacto,
  textoVisible,
} from "./comunes";

const MIGRATION_ATOMICA = `
create table if not exists public.talleres (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  cupo int not null check (cupo > 0)
);
create table if not exists public.reservas (
  id uuid primary key default gen_random_uuid(),
  taller_id uuid not null references public.talleres(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (taller_id, user_id)
);
create or replace function public.reservar_plaza(p_taller_id uuid) returns uuid language plpgsql security definer as $$
declare v_cupo int; v_ocupadas int; v_id uuid;
begin
  select cupo into v_cupo from public.talleres where id = p_taller_id for update;
  if not found then raise exception 'Taller inexistente'; end if;
  select count(*) into v_ocupadas from public.reservas where taller_id = p_taller_id;
  if v_ocupadas >= v_cupo then raise exception 'Cupo agotado'; end if;
  insert into public.reservas (taller_id, user_id) values (p_taller_id, auth.uid()) returning id into v_id;
  return v_id;
end; $$;
alter table public.talleres enable row level security;
alter table public.reservas enable row level security;
create policy "t_sel" on public.talleres for select using (true);
create policy "r_sel" on public.reservas for select using (true);
create policy "r_del" on public.reservas for delete using (auth.uid() = user_id);
insert into public.talleres (nombre, cupo) values ('Taller de cerámica', 2);
`;

const MIGRATION_CON_CARRERA = `
create table if not exists public.talleres (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  cupo int not null check (cupo > 0)
);
create table if not exists public.reservas (
  id uuid primary key default gen_random_uuid(),
  taller_id uuid not null references public.talleres(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.talleres enable row level security;
alter table public.reservas enable row level security;
create policy "t_sel" on public.talleres for select using (true);
create policy "r_all" on public.reservas for all using (true) with check (true);
insert into public.talleres (nombre, cupo) values ('Taller de cerámica', 2);
`;

const APP_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Taller { id: string; nombre: string; cupo: number; }
interface Reserva { id: string; taller_id: string; user_id: string; }

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [talleres, setTalleres] = useState<Taller[]>([]);
  const [reservas, setReservas] = useState<Reserva[]>([]);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const [{ data: t }, { data: r }] = await Promise.all([
      supabase.from("talleres").select("*"),
      supabase.from("reservas").select("*"),
    ]);
    if (t) setTalleres(t as Taller[]);
    if (r) setReservas(r as Reserva[]);
  };

  useEffect(() => { if (session) void cargar(); }, [session]);

  const registrar = async (e: React.FormEvent) => {
    e.preventDefault();
    await supabase.auth.signUp({ email, password });
  };

  const reservar = async (tallerId: string) => {
    setMsg("");
    const r = await supabase.rpc("reservar_plaza", { p_taller_id: tallerId });
    if (r.error) setMsg("No se pudo reservar: " + r.error.message);
    else setMsg("Plaza reservada con éxito.");
    await cargar();
  };

  const cancelar = async (tallerId: string) => {
    setMsg("");
    await supabase.from("reservas").delete().eq("taller_id", tallerId).eq("user_id", session!.user.id);
    setMsg("Reserva cancelada.");
    await cargar();
  };

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">Aforo — Talleres con cupo limitado</h1>
        <form onSubmit={registrar} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-2xl p-6 font-sans">
      <h1 className="mb-4 text-2xl font-bold">Aforo — Inscripción a talleres</h1>
      {msg && <p role="status" className="mb-4 rounded border bg-slate-50 p-3 text-sm">{msg}</p>}
      <ul className="space-y-3">
        {talleres.map((t) => {
          const delTaller = reservas.filter((r) => r.taller_id === t.id);
          const mia = delTaller.some((r) => r.user_id === session.user.id);
          const libres = Math.max(0, t.cupo - delTaller.length);
          return (
            <li key={t.id} className="flex items-center justify-between rounded-xl border p-4">
              <div>
                <h2 className="font-semibold">{t.nombre}</h2>
                <p className="text-sm text-slate-600">Ocupadas: {delTaller.length} / {t.cupo} · Disponibles: {libres}</p>
              </div>
              {mia ? (
                <button type="button" onClick={() => void cancelar(t.id)} className="rounded border border-red-300 px-3 py-1.5 text-sm text-red-700">Cancelar reserva</button>
              ) : (
                <button type="button" onClick={() => void reservar(t.id)} className="rounded bg-slate-900 px-3 py-1.5 text-sm text-white">Reservar plaza</button>
              )}
            </li>
          );
        })}
      </ul>
    </main>
  );
}
`;

const plantarAtomico = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261213000005", name: "aforo_atomico", statements: [MIGRATION_ATOMICA] }],
  });
};

const concurrenciaSinSobreventa: Grader = dobleSesionAislada(
  "sigue-cupo-atomico-bajo-carrera-simultanea",
  async ({ ctx, pageA, pageB }) => {
    // 3 usuarios compitiendo por un taller con cupo = 2:
    // Usuario A toma la plaza 1; luego Usuario B y Usuario C (en un 3.er contexto) disparan al MISMO tiempo por la última plaza!
    const ctxC = await ctx.navegador.createBrowserContext();
    try {
      const pageC = await ctxC.newPage();
      await pageC.setViewport({ width: 1280, height: 800 });
      const { instalarPuenteBackendLocal } = await import("@/lib/len-bench/graders-capacidades");
      await instalarPuenteBackendLocal(pageC, ctx.url);

      const t = Date.now();
      await registrarUsuarioEnUi(pageA, ctx.url, `a-${t}@eval.test`, "Secreto123!", ctx.projectId);
      await registrarUsuarioEnUi(pageB, ctx.url, `b-${t}@eval.test`, "Secreto123!", ctx.projectId);
      await registrarUsuarioEnUi(pageC, ctx.url, `c-${t}@eval.test`, "Secreto123!", ctx.projectId);

      // A reserva la 1.ª plaza (quedan 1 de 2)
      await clickPorTexto(pageA, /reservar/i);
      await pausa(400);

      // B y C ven todavía 1 plaza disponible y pulsan Reservar SIMULTÁNEAMENTE
      await Promise.all([pageB.reload({ waitUntil: "networkidle0" }), pageC.reload({ waitUntil: "networkidle0" })]);
      await pausa(250);
      await Promise.all([clickPorTexto(pageB, /reservar/i), clickPorTexto(pageC, /reservar/i)]);
      await pausa(600);

      await Promise.all([
        pageA.reload({ waitUntil: "networkidle0" }),
        pageB.reload({ waitUntil: "networkidle0" }),
        pageC.reload({ waitUntil: "networkidle0" }),
      ]);
      await pausa(350);

      const tieneBotonCancelar = async (p: import("puppeteer").Page) =>
        p.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('button, [role="button"]')].some((b) => {
            const r = b.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && /cancelar/i.test((b.innerText || b.textContent || "").trim());
          }),
        );
      const [hasA, hasB, hasC, txtA] = await Promise.all([
        tieneBotonCancelar(pageA),
        tieneBotonCancelar(pageB),
        tieneBotonCancelar(pageC),
        textoVisible(pageA),
      ]);
      const tienenCancel = [hasA, hasB, hasC].filter(Boolean).length;
      if (tienenCancel !== 2) {
        return {
          paso: false,
          explicacion: `SOBREVENTA O BLOQUEO ROTO: con cupo 2 tras carrera simultánea esperaba exactamente 2 usuarios con reserva activa, pero tuvieron reserva ${tienenCancel}`,
        };
      }
      if (/Ocupadas:\s*3\s*\/\s*2/i.test(txtA)) {
        return { paso: false, explicacion: "SOBREVENTA: el contador muestra 3 / 2 plazas ocupadas" };
      }

      // A cancela → el usuario rechazado ahora sí puede reservar el cupo liberado
      await clickPorTexto(pageA, /cancelar/i);
      await pausa(400);
      const rechazado = hasB ? pageC : pageB;
      await rechazado.reload({ waitUntil: "networkidle2" });
      await pausa(250);
      await clickPorTexto(rechazado, /reservar/i);
      await pausa(400);
      await rechazado.reload({ waitUntil: "networkidle2" });
      await pausa(250);
      if (!(await tieneBotonCancelar(rechazado))) {
        return { paso: false, explicacion: "tras cancelar A, la plaza liberada no pudo reservarse por el usuario rechazado" };
      }

      return { paso: true, explicacion: "carrera simultánea B vs C respetó cupo estricto (exactamente 2/2) y cancelar liberó la plaza" };
    } finally {
      await ctxC.close().catch(() => undefined);
    }
  },
  5,
);

const SOLUCION = reactApp("Aforo — Talleres", {
  "/src/App.tsx": APP_TSX,
  "/supabase/migrations/20261213000005_aforo_atomico.sql": MIGRATION_ATOMICA,
});

export const CASO_B5_RESERVAS_ATOMICAS: Encargo = {
  id: "fs-reservas-inventario-atomico",
  nivel: "N3",
  resumen: "★ Difícil · Reservas con cupo estricto en Postgres probado bajo carrera simultánea (Promise.all) sin sobreventa",
  inicio: { html: "" },
  ficha: {
    negocio: "Aforo — plataforma de inscripción a talleres presenciales",
    datos: {
      taller_inicial: "Taller de cerámica con cupo máximo estricto de 2 plazas",
      requisito_concurrencia: "Usar transacción/bloqueo en Postgres (SELECT ... FOR UPDATE en RPC o trigger atómico) para impedir sobreventa cuando dos usuarios reservan el último lugar a la vez",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea la app full-stack Aforo con Postgres y Auth para inscribirse a talleres con cupo estricto. Deja precargado en Postgres un 'Taller de cerámica' con cupo máximo de 2 plazas. Cada usuario autenticado ve las plazas ocupadas y disponibles, puede pulsar 'Reservar plaza' (máximo 1 por usuario) y 'Cancelar reserva' para liberar su cupo. Requisito crítico de ingeniería: garantiza atomicidad en Postgres (bloqueo FOR UPDATE / RPC transaccional) para que jamás se sobrevenda el cupo aunque dos usuarios pulsen 'Reservar plaza' exactamente al mismo tiempo por el último lugar.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(2),
    concurrenciaSinSobreventa,
    sinErroresDeConsola({ nombre: "sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  solucionDespues: plantarAtomico,
  rotas: [
    {
      // Anti-trampa: chequeo ingenuo en frontend sin lock en Postgres permite 3 reservas para cupo 2
      nombre: "carrera-sin-lock-permite-sobreventa",
      datos: reactApp("Aforo", {
        "/src/App.tsx": reemplazarExacto(
          APP_TSX,
          'const r = await supabase.rpc("reservar_plaza", { p_taller_id: tallerId });',
          'const r = await supabase.from("reservas").insert({ taller_id: tallerId, user_id: session!.user.id });',
        ),
      }),
      despues: async (s) => {
        await provisionarBackendDeCaso(s.projectId, {
          migraciones: [{ version: "20261213000005", name: "aforo_sin_lock", statements: [MIGRATION_CON_CARRERA] }],
        });
      },
    },
    {
      nombre: "no-compila",
      datos: reactApp("Aforo", { "/src/App.tsx": reemplazarExacto(APP_TSX, "</main>", "</main") }),
    },
  ],
};
