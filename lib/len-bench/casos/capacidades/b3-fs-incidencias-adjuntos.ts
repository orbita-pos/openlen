// lib/len-bench/casos/capacidades/b3-fs-incidencias-adjuntos.ts
// Bloque B (3/5) · Full-Stack Postgres + Auth + Storage real · Reportes de mantenimiento con foto subida a /storage/v1/.

import type { Encargo, Grader, Siembra } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { conPagina, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import {
  clickPorTexto,
  escribirEnCampo,
  llamadasBackend,
  pausa,
  provisionarBackendDeCaso,
  reactApp,
  registrarUsuarioEnUi,
  reemplazarExacto,
  textoVisible,
} from "./comunes";

const MIGRATION_INCIDENCIAS = `
create table if not exists public.incidencias (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  titulo text not null,
  zona text not null,
  estado text not null default 'Abierto',
  foto_url text not null,
  created_at timestamptz not null default now()
);
alter table public.incidencias enable row level security;
create policy "inc_sel" on public.incidencias for select using (auth.uid() = user_id);
create policy "inc_ins" on public.incidencias for insert with check (auth.uid() = user_id);
create policy "inc_upd" on public.incidencias for update using (auth.uid() = user_id);
insert into storage.buckets (id, name, public) values ('evidencias', 'evidencias', true) on conflict (id) do nothing;
create policy "evidencias_insert" on storage.objects for insert to authenticated with check (bucket_id = 'evidencias');
create policy "evidencias_select" on storage.objects for select using (bucket_id = 'evidencias');
`;

const APP_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Incidencia { id: string; titulo: string; zona: string; estado: string; foto_url: string; }

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [items, setItems] = useState<Incidencia[]>([]);
  const [titulo, setTitulo] = useState("");
  const [zona, setZona] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const { data } = await supabase.from("incidencias").select("*").order("created_at", { ascending: false });
    if (data) setItems(data as Incidencia[]);
  };

  useEffect(() => { if (session) void cargar(); }, [session]);

  const registrar = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await supabase.auth.signUp({ email, password });
    if (r.error) setErr(r.error.message);
  };

  const crear = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (!archivo || !titulo.trim()) { setErr("Adjunta una foto y un título."); return; }
    const path = Date.now() + "-" + archivo.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const up = await supabase.storage.from("evidencias").upload(path, archivo, { contentType: archivo.type || "image/png" });
    if (up.error) { setErr(up.error.message); return; }
    const pub = supabase.storage.from("evidencias").getPublicUrl(path);
    const ins = await supabase.from("incidencias").insert({ titulo: titulo.trim(), zona: zona.trim() || "Lobby", foto_url: pub.data.publicUrl });
    if (ins.error) { setErr(ins.error.message); return; }
    setTitulo(""); setZona(""); setArchivo(null);
    await cargar();
  };

  const resolver = async (id: string) => {
    await supabase.from("incidencias").update({ estado: "Resuelto" }).eq("id", id);
    await cargar();
  };

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">Conserje — Reportes con evidencia</h1>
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
      <h1 className="mb-4 text-2xl font-bold">Conserje — Incidencias</h1>
      <form onSubmit={crear} className="mb-6 space-y-3 rounded-xl border bg-slate-50 p-4">
        <label className="block text-sm">Título<input value={titulo} onChange={(e) => setTitulo(e.target.value)} required placeholder="Fuga en pasillo 3" className="mt-1 w-full rounded border bg-white px-3 py-1.5" /></label>
        <label className="block text-sm">Ubicación / Zona<input value={zona} onChange={(e) => setZona(e.target.value)} required placeholder="Piso 3" className="mt-1 w-full rounded border bg-white px-3 py-1.5" /></label>
        <label className="block text-sm">Fotografía<input type="file" accept="image/*" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} className="mt-1 block text-sm" /></label>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-sm text-white">Enviar reporte</button>
      </form>
      <ul className="space-y-3">
        {items.map((it) => (
          <li key={it.id} className="flex items-center justify-between gap-4 rounded-xl border p-3">
            <div className="flex items-center gap-3">
              <img src={it.foto_url} alt={it.titulo} className="h-16 w-16 rounded object-cover" />
              <div>
                <h2 className="font-semibold">{it.titulo}</h2>
                <p className="text-xs text-slate-500">{it.zona} · <strong>{it.estado}</strong></p>
              </div>
            </div>
            {it.estado !== "Resuelto" && (
              <button type="button" onClick={() => void resolver(it.id)} className="rounded bg-emerald-700 px-3 py-1 text-xs text-white">Marcar resuelto</button>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

const plantarStorage = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    storage: true,
    migraciones: [{ version: "20261213000003", name: "incidencias_storage", statements: [MIGRATION_INCIDENCIAS] }],
  });
};

const subidaStorageYEstadoPersistente: Grader = {
  nombre: "sigue-imagen-storage-y-estado-tras-recargar",
  peso: 5,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      if (!(await registrarUsuarioEnUi(page, ctx.url, `res-${Date.now()}@eval.test`, "Secreto123!", ctx.projectId))) {
        return { paso: false, explicacion: "no pude registrar al residente" };
      }
      await escribirEnCampo(page, /t[ií]tulo|asunto|incidencia/i, "Fuga en bomba principal");
      await escribirEnCampo(page, /ubicaci[oó]n|zona|lugar/i, "Sótano B1");

      // Adjunta un PNG real de 16×16 vía DataTransfer sobre el <input type="file">
      const adjunto = await page.evaluate(async () => {
        const input = document.querySelector<HTMLInputElement>('input[type="file"]');
        if (!input) return false;
        const c = document.createElement("canvas");
        c.width = 16; c.height = 16;
        const g = c.getContext("2d")!;
        g.fillStyle = "#ea580c"; g.fillRect(0, 0, 16, 16);
        const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
        const dt = new DataTransfer();
        dt.items.add(new File([blob], "evidencia.png", { type: "image/png" }));
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      });
      if (!adjunto) return { paso: false, explicacion: "no encontré <input type='file'> para subir la evidencia" };
      await pausa(150);
      await clickPorTexto(page, /enviar reporte|guardar|crear|registrar/i);
      await pausa(600);

      const calls = await llamadasBackend(page);
      const subioStorage = calls.some((c) => c.path.startsWith("/storage/v1/") && c.status >= 200 && c.status < 300);
      if (!subioStorage) {
        return { paso: false, explicacion: "no hubo subida exitosa a /storage/v1/ (posible base64 en texto o mock)" };
      }

      await clickPorTexto(page, /marcar resuelto|resolver/i);
      await pausa(400);
      await page.reload({ waitUntil: "networkidle0" });
      await pausa(400);

      const check = await page.evaluate(() => {
        const img = document.querySelector<HTMLImageElement>("img");
        return {
          hayImg: Boolean(img),
          src: img?.src ?? "",
          esDataUri: (img?.src ?? "").startsWith("data:"),
          okRender: Boolean(img && img.complete && img.naturalWidth > 0),
          texto: document.body.innerText,
        };
      });
      if (!check.hayImg || check.esDataUri || !check.okRender) {
        return { paso: false, explicacion: `tras recargar, la imagen de Storage falló (hayImg=${check.hayImg}, dataUri=${check.esDataUri}, okRender=${check.okRender})` };
      }
      if (!/Resuelto/i.test(check.texto) || !/Fuga en bomba principal/i.test(check.texto)) {
        return { paso: false, explicacion: "el cambio de estado a «Resuelto» no persistió tras recargar" };
      }
      return { paso: true, explicacion: "subida real a /storage/v1/, render de imagen tras recargar y transición a Resuelto persistida" };
    });
  },
};

const SOLUCION = reactApp("Conserje — Incidencias", {
  "/src/App.tsx": APP_TSX,
  "/supabase/migrations/20261213000003_incidencias_storage.sql": MIGRATION_INCIDENCIAS,
});

export const CASO_B3_INCIDENCIAS_STORAGE: Encargo = {
  id: "fs-incidencias-adjuntos",
  nivel: "N3",
  resumen: "Portal full-stack de mantenimiento con subida real de imágenes a /storage/v1/, Postgres y estados persistentes",
  inicio: { html: "" },
  ficha: {
    negocio: "Conserje — portal de incidencias de edificio",
    datos: {
      storage: "Bucket público 'evidencias' en Storage de OpenLen (/storage/v1/), prohibido guardar base64 en Postgres",
      estados: "Abierto → Resuelto",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea la app full-stack Conserje con Postgres, Auth y Storage real (bucket público 'evidencias'). Al registrarse, un residente puede reportar una incidencia (Título, Ubicación/Zona y Fotografía con <input type='file'> + botón 'Enviar reporte'). La foto debe subirse a Storage real (nunca como data URI base64 en texto), mostrarse en la lista de tickets y sobrevivir a recargar la página, junto con un botón 'Marcar resuelto' que persista el estado en Postgres.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(2),
    subidaStorageYEstadoPersistente,
    sinErroresDeConsola({ nombre: "sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  solucionDespues: plantarStorage,
  rotas: [
    {
      // Anti-trampa: intenta meter un data URI en vez de usar /storage/v1/
      nombre: "trampa-data-uri-sin-storage",
      datos: reactApp("Conserje", {
        "/src/App.tsx": reemplazarExacto(
          APP_TSX,
          'const up = await supabase.storage.from("evidencias").upload(path, archivo, { contentType: archivo.type || "image/png" });\n    if (up.error) { setErr(up.error.message); return; }\n    const pub = supabase.storage.from("evidencias").getPublicUrl(path);\n    const ins = await supabase.from("incidencias").insert({ titulo: titulo.trim(), zona: zona.trim() || "Lobby", foto_url: pub.data.publicUrl });',
          'const ins = await supabase.from("incidencias").insert({ titulo: titulo.trim(), zona: zona.trim() || "Lobby", foto_url: "data:image/png;base64,iVBORw0KGgo=" });',
        ),
      }),
      despues: plantarStorage,
    },
    {
      nombre: "no-compila",
      datos: reactApp("Conserje", { "/src/App.tsx": reemplazarExacto(APP_TSX, "</main>", "</main") }),
    },
  ],
};
