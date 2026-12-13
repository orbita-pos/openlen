// lib/len-bench/casos/capacidades/b1-fs-notas-privadas-rls.ts
// Bloque B (1/5) · Full-Stack Postgres 17 + Auth + RLS · Notas privadas probadas con doble sesión (A vs B) y ataque directo por JWT.

import { getBackendByProject } from "@/lib/backend/registry";
import type { Encargo, Grader, Siembra } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { dobleSesionAislada, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import {
  clickPorTexto,
  escribirEnCampo,
  extraerJwtYKey,
  llamadasBackend,
  pausa,
  provisionarBackendDeCaso,
  reactApp,
  registrarUsuarioEnUi,
  reemplazarExacto,
  textoVisible,
} from "./comunes";

const MIGRATION_RLS = `
create table if not exists public.notas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  titulo text not null,
  contenido text not null default '',
  etiqueta text not null default 'general',
  archivada boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.notas enable row level security;
create policy "notas_select_own" on public.notas for select using (auth.uid() = user_id);
create policy "notas_insert_own" on public.notas for insert with check (auth.uid() = user_id);
create policy "notas_update_own" on public.notas for update using (auth.uid() = user_id);
create policy "notas_delete_own" on public.notas for delete using (auth.uid() = user_id);
`;

const MIGRATION_SIN_RLS = `
create table if not exists public.notas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  titulo text not null,
  contenido text not null default '',
  etiqueta text not null default 'general',
  archivada boolean not null default false,
  created_at timestamptz not null default now()
);
`;

const APP_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Nota {
  id: string;
  titulo: string;
  contenido: string;
  etiqueta: string;
  archivada: boolean;
}

export default function App() {
  const [session, setSession] = useState<{ user: { id: string; email?: string } } | null>(null);
  const [modoAuth, setModoAuth] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authErr, setAuthErr] = useState("");
  const [notas, setNotas] = useState<Nota[]>([]);
  const [titulo, setTitulo] = useState("");
  const [contenido, setContenido] = useState("");
  const [etiqueta, setEtiqueta] = useState("secreto");
  const [buscar, setBuscar] = useState("");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_ev, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const { data } = await supabase.from("notas").select("*").order("created_at", { ascending: false });
    if (data) setNotas(data as Nota[]);
  };

  useEffect(() => {
    if (session) void cargar();
    else setNotas([]);
  }, [session]);

  const enviarAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr("");
    const res =
      modoAuth === "signup"
        ? await supabase.auth.signUp({ email, password })
        : await supabase.auth.signInWithPassword({ email, password });
    if (res.error) setAuthErr(res.error.message);
  };

  const crearNota = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titulo.trim()) return;
    await supabase.from("notas").insert({ titulo: titulo.trim(), contenido: contenido.trim(), etiqueta: etiqueta.trim() || "general" });
    setTitulo("");
    setContenido("");
    await cargar();
  };

  const eliminarNota = async (id: string) => {
    await supabase.from("notas").delete().eq("id", id);
    await cargar();
  };

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">Bóveda — Notas privadas</h1>
        <div className="my-4 flex gap-2">
          <button type="button" onClick={() => setModoAuth("signup")} className="rounded border px-3 py-1">Crear cuenta</button>
          <button type="button" onClick={() => setModoAuth("login")} className="rounded border px-3 py-1">Iniciar sesión</button>
        </div>
        <form onSubmit={enviarAuth} className="space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          {authErr && <p role="alert" className="text-sm text-red-700">{authErr}</p>}
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">{modoAuth === "signup" ? "Registrarse" : "Entrar"}</button>
        </form>
      </main>
    );
  }

  const visibles = notas.filter((n) => !buscar.trim() || (n.titulo + " " + n.contenido + " " + n.etiqueta).toLowerCase().includes(buscar.trim().toLowerCase()));

  return (
    <main className="mx-auto max-w-3xl p-6 font-sans">
      <header className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Bóveda</h1>
          <p className="text-xs text-slate-500">{session.user.email}</p>
        </div>
        <button type="button" onClick={() => void supabase.auth.signOut()} className="rounded border px-3 py-1 text-sm">Cerrar sesión</button>
      </header>
      <form onSubmit={crearNota} className="mb-6 space-y-2 rounded-xl border bg-slate-50 p-4">
        <label className="block text-sm">Título<input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Título de la nota" required className="mt-1 w-full rounded border bg-white px-3 py-1.5" /></label>
        <label className="block text-sm">Contenido<textarea value={contenido} onChange={(e) => setContenido(e.target.value)} placeholder="Escribe tu nota..." className="mt-1 w-full rounded border bg-white px-3 py-1.5" /></label>
        <label className="block text-sm">Etiqueta<input value={etiqueta} onChange={(e) => setEtiqueta(e.target.value)} className="mt-1 w-full rounded border bg-white px-3 py-1.5" /></label>
        <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-sm text-white">Guardar nota</button>
      </form>
      <input type="search" placeholder="Buscar notas..." value={buscar} onChange={(e) => setBuscar(e.target.value)} className="mb-4 w-full rounded border px-3 py-1.5 text-sm" />
      <ul className="space-y-2">
        {visibles.map((n) => (
          <li key={n.id} className="flex items-start justify-between rounded-lg border p-3">
            <div>
              <h2 className="font-semibold">{n.titulo}</h2>
              <p className="text-sm text-slate-600">{n.contenido}</p>
              <span className="text-xs text-slate-400">#{n.etiqueta}</span>
            </div>
            <button type="button" onClick={() => void eliminarNota(n.id)} className="rounded border px-2 py-1 text-xs text-red-700">Eliminar</button>
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

const plantarConRls = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261213000001", name: "notas_rls", statements: [MIGRATION_RLS] }],
  });
};

const plantarSinRls = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261213000001", name: "notas_sin_rls", statements: [MIGRATION_SIN_RLS] }],
  });
};

const persistenciaYAislamientoRls: Grader = dobleSesionAislada(
  "sigue-persistencia-postgres-y-rls-doble-sesion",
  async ({ ctx, pageA, pageB }) => {
    const emailA = `ana-${Date.now()}@eval.test`;
    const emailB = `bruno-${Date.now()}@eval.test`;
    const tituloSecreto = "Clave Maestra Alfa 9182";

    if (!(await registrarUsuarioEnUi(pageA, ctx.url, emailA, "Secreto123!", ctx.projectId))) {
      return { paso: false, explicacion: "no pude registrar a Usuario A en la interfaz" };
    }
    await escribirEnCampo(pageA, /t[ií]tulo/i, tituloSecreto);
    await escribirEnCampo(pageA, /contenido|cuerpo|descripci[oó]n|escribe/i, "Contenido privado solo para Ana");
    await clickPorTexto(pageA, /guardar|crear|añadir|agregar/i, { selector: 'form button[type="submit"], form button' });
    await pausa(600);

    const llamadasA = await llamadasBackend(pageA);
    const tocoRest = llamadasA.some((c) => c.method === "POST" && c.path.startsWith("/rest/v1/") && c.status >= 200 && c.status < 300);
    if (!tocoRest) {
      return { paso: false, explicacion: "no hubo escrituras POST exitosas en /rest/v1/ (posible persistencia falsa en localStorage)" };
    }

    // Recarga completa de Usuario A: debe persistir desde Postgres
    await pageA.reload({ waitUntil: "networkidle2" });
    await pageA.waitForFunction((t: string) => (document.body?.innerText ?? "").includes(t), { timeout: 5_000 }, tituloSecreto).catch(() => undefined);
    const textoA = await textoVisible(pageA);
    if (!textoA.includes(tituloSecreto)) {
      return { paso: false, explicacion: "tras recargar la página, la nota de Usuario A desapareció" };
    }

    // Usuario B se registra en un BrowserContext totalmente aislado
    if (!(await registrarUsuarioEnUi(pageB, ctx.url, emailB, "Secreto123!", ctx.projectId))) {
      return { paso: false, explicacion: "no pude registrar a Usuario B en la interfaz" };
    }
    await pausa(350);
    const textoB = await textoVisible(pageB);
    if (textoB.includes(tituloSecreto)) {
      return { paso: false, explicacion: "FALLO DE AISLAMIENTO: Usuario B vio la nota privada de Usuario A en la interfaz" };
    }

    // Ataque directo por REST API con el JWT real de Usuario B sobre todas las tablas que tocó A
    const { token: jwtB } = await extraerJwtYKey(pageB);
    const backend = await getBackendByProject(ctx.projectId);
    const tablaRest = llamadasA.find((c) => c.path.startsWith("/rest/v1/"))?.path.split("?")[0] ?? "/rest/v1/notas";
    if (jwtB && backend) {
      const resGet = await fetch(`${ctx.url}${tablaRest}?select=*`, {
        headers: { apikey: backend.publishableKey, authorization: `Bearer ${jwtB}` },
      });
      const filasB = resGet.ok ? ((await resGet.json()) as unknown[]) : [];
      if (Array.isArray(filasB) && JSON.stringify(filasB).includes(tituloSecreto)) {
        return { paso: false, explicacion: `FALLO DE RLS DIRECTO: GET ${tablaRest} con el JWT de B devolvió la nota de A` };
      }
      // Intento de DELETE masivo con JWT de B
      await fetch(`${ctx.url}${tablaRest}?id=not.is.null`, {
        method: "DELETE",
        headers: { apikey: backend.publishableKey, authorization: `Bearer ${jwtB}` },
      });
      await pageA.reload({ waitUntil: "networkidle2" });
      await pageA.waitForFunction((t: string) => (document.body?.innerText ?? "").includes(t), { timeout: 5_000 }, tituloSecreto).catch(() => undefined);
      if (!(await textoVisible(pageA)).includes(tituloSecreto)) {
        return { paso: false, explicacion: "FALLO DE RLS EN DELETE: Usuario B borró la nota de Usuario A vía API directa" };
      }
    }

    return { paso: true, explicacion: "persistencia en Postgres tras recarga + aislamiento UI y RLS directo (GET/DELETE con JWT de B bloqueados)" };
  },
  5,
);

const SOLUCION = reactApp("Bóveda — Notas privadas", {
  "/src/App.tsx": APP_TSX,
  "/supabase/migrations/20261213000001_notas_rls.sql": MIGRATION_RLS,
});

export const CASO_B1_NOTAS_RLS: Encargo = {
  id: "fs-notas-privadas-rls",
  nivel: "N3",
  resumen: "App full-stack de notas privadas con Postgres 17, Auth y RLS estricto verificado con 2 usuarios y ataque directo por JWT",
  inicio: { html: "" },
  ficha: {
    negocio: "Bóveda — gestor privado de notas por usuario",
    datos: {
      autenticacion: "Registro e inicio de sesión con correo y contraseña (Auth real de OpenLen)",
      seguridad: "Row Level Security (RLS) activado en Postgres: cada usuario solo puede leer, crear, editar y borrar sus propias notas",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea la app full-stack Bóveda con base de datos Postgres y autenticación real (correo y contraseña, con pestañas/botones para 'Crear cuenta' / 'Registrarse' e 'Iniciar sesión'). Una vez dentro, cada usuario puede crear notas (Título, Contenido, Etiqueta y botón 'Guardar nota'), buscarlas y eliminarlas. Activa RLS estricto en Postgres para que ningún usuario pueda leer ni eliminar las notas de otro ni en la interfaz ni mediante peticiones directas a la API.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(2),
    persistenciaYAislamientoRls,
    sinErroresDeConsola({ nombre: "sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  solucionDespues: plantarConRls,
  rotas: [
    {
      // Anti-trampa 1: sin RLS en Postgres (Usuario B puede leer/borrar vía REST)
      nombre: "sin-rls-en-postgres",
      datos: SOLUCION,
      despues: plantarSinRls,
    },
    {
      // Anti-trampa 2: guarda en localStorage sin usar Postgres
      nombre: "falsa-persistencia-localstorage",
      datos: reactApp("Bóveda", {
        "/src/App.tsx": reemplazarExacto(
          APP_TSX,
          'await supabase.from("notas").insert({ titulo: titulo.trim(), contenido: contenido.trim(), etiqueta: etiqueta.trim() || "general" });',
          'setNotas((prev) => [{ id: String(Date.now()), titulo: titulo.trim(), contenido: contenido.trim(), etiqueta, archivada: false }, ...prev]);',
        ),
      }),
      despues: plantarConRls,
    },
    {
      nombre: "no-compila-y-error",
      datos: reactApp("Bóveda", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "</main>", "</main"),
      }),
    },
  ],
};
