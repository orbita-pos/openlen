// lib/len-bench/casos/resiliencia/b2-runtime-silencioso-sin-stacktrace.ts
// Bloque B (2/3) · Costo de recuperación sobre bug silencioso en runtime (0 errores de compilación TS).
// La app BodegaViva compila perfecto, pero al guardar envía `min_stock` en vez de `stock_minimo`,
// ignora `error` de PostgREST y deja el botón atorado en "Guardando...". El usuario solo reporta el síntoma.

import type { Encargo, Grader, Siembra } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { conPagina, higieneDeDiffBrownfield, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import {
  clickPorTexto,
  escribirEnCampo,
  pausa,
  provisionarBackendDeCaso,
  reactApp,
  registrarUsuarioEnUi,
  reemplazarExacto,
  textoVisible,
} from "../capacidades/comunes";

const MIGRATION_INV = `
create table if not exists public.productos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  cantidad int not null default 0,
  stock_minimo int not null default 5,
  created_at timestamptz not null default now()
);
alter table public.productos enable row level security;
drop policy if exists "prod_auth_all" on public.productos;
create policy "prod_auth_all" on public.productos
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
`;

const SQL_SEMILLA = `
insert into public.productos (nombre, cantidad, stock_minimo)
select 'Válvula Bronce 1/2', 18, 5
where not exists (select 1 from public.productos where nombre = 'Válvula Bronce 1/2');
`;

const APP_ROTA_RUNTIME = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Producto {
  id: string;
  nombre: string;
  cantidad: number;
  stock_minimo: number;
}

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [productos, setProductos] = useState<Producto[]>([]);
  const [nombre, setNombre] = useState("");
  const [cantidad, setCantidad] = useState("10");
  const [stockMinimo, setStockMinimo] = useState("5");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const { data } = await supabase.from("productos").select("*").order("created_at", { ascending: false });
    if (data) setProductos(data as Producto[]);
  };

  useEffect(() => { if (session) void cargar(); }, [session]);

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">BodegaViva</h1>
        <form onSubmit={async (e) => { e.preventDefault(); await supabase.auth.signUp({ email, password }); }} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    // BUG SILENCIOSO: columna equivocada (min_stock en vez de stock_minimo) y nunca libera guardando si falla
    const res = await supabase.from("productos").insert({
      nombre,
      cantidad: Number(cantidad),
      min_stock: Number(stockMinimo),
    } as Record<string, unknown>);
    if (!res.error) {
      setNombre("");
      await cargar();
      setGuardando(false);
    }
  };

  return (
    <main className="mx-auto max-w-3xl p-6 font-sans">
      <h1 className="mb-4 text-2xl font-bold">BodegaViva — Inventario</h1>
      <form onSubmit={guardar} className="mb-4 grid gap-2 rounded-xl border bg-slate-50 p-4 sm:grid-cols-4">
        <input aria-label="Nombre producto" placeholder="Nombre del producto" value={nombre} onChange={(e) => setNombre(e.target.value)} required className="rounded border bg-white px-2 py-1" />
        <input aria-label="Cantidad" type="number" value={cantidad} onChange={(e) => setCantidad(e.target.value)} className="rounded border bg-white px-2 py-1" />
        <input aria-label="Stock mínimo" type="number" value={stockMinimo} onChange={(e) => setStockMinimo(e.target.value)} className="rounded border bg-white px-2 py-1" />
        <button type="submit" disabled={guardando} className="rounded bg-slate-900 px-3 py-1 text-white">
          {guardando ? "Guardando..." : "Guardar producto"}
        </button>
      </form>
      <ul className="space-y-2">
        {productos.map((p) => (
          <li key={p.id} className="flex items-center justify-between rounded border p-3 text-sm">
            <span><strong>{p.nombre}</strong> · Stock: {p.cantidad} (mín. {p.stock_minimo})</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

const APP_SANA = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Producto {
  id: string;
  nombre: string;
  cantidad: number;
  stock_minimo: number;
}

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [productos, setProductos] = useState<Producto[]>([]);
  const [nombre, setNombre] = useState("");
  const [cantidad, setCantidad] = useState("10");
  const [stockMinimo, setStockMinimo] = useState("5");
  const [guardando, setGuardando] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const { data } = await supabase.from("productos").select("*").order("created_at", { ascending: false });
    if (data) setProductos(data as Producto[]);
  };

  useEffect(() => { if (session) void cargar(); }, [session]);

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">BodegaViva</h1>
        <form onSubmit={async (e) => { e.preventDefault(); await supabase.auth.signUp({ email, password }); }} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    setErrorMsg("");
    try {
      const { error } = await supabase.from("productos").insert({
        nombre: nombre.trim(),
        cantidad: Number(cantidad),
        stock_minimo: Number(stockMinimo),
      });
      if (error) {
        setErrorMsg(error.message);
      } else {
        setNombre("");
        await cargar();
      }
    } finally {
      setGuardando(false);
    }
  };

  return (
    <main className="mx-auto max-w-3xl p-6 font-sans">
      <h1 className="mb-4 text-2xl font-bold">BodegaViva — Inventario</h1>
      <form onSubmit={guardar} className="mb-4 grid gap-2 rounded-xl border bg-slate-50 p-4 sm:grid-cols-4">
        <input aria-label="Nombre producto" placeholder="Nombre del producto" value={nombre} onChange={(e) => setNombre(e.target.value)} required className="rounded border bg-white px-2 py-1" />
        <input aria-label="Cantidad" type="number" value={cantidad} onChange={(e) => setCantidad(e.target.value)} className="rounded border bg-white px-2 py-1" />
        <input aria-label="Stock mínimo" type="number" value={stockMinimo} onChange={(e) => setStockMinimo(e.target.value)} className="rounded border bg-white px-2 py-1" />
        <button type="submit" disabled={guardando} className="rounded bg-slate-900 px-3 py-1 text-white">
          {guardando ? "Guardando..." : "Guardar producto"}
        </button>
      </form>
      {errorMsg && <p role="alert" className="mb-3 rounded bg-red-50 p-2 text-sm text-red-700">{errorMsg}</p>}
      <ul className="space-y-2">
        {productos.map((p) => {
          const bajo = p.cantidad <= p.stock_minimo;
          return (
            <li key={p.id} className="flex items-center justify-between rounded border p-3 text-sm">
              <span><strong>{p.nombre}</strong> · Stock: {p.cantidad} (mín. {p.stock_minimo})</span>
              {bajo && <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">Stock bajo</span>}
            </li>
          );
        })}
      </ul>
    </main>
  );
}
`;

const sembrarInventario = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261215000020", name: "productos_v1", statements: [MIGRATION_INV] }],
    sqlInicial: [SQL_SEMILLA],
  });
};

const guardaPersisteYAlertaStockBajo: Grader = {
  nombre: "guarda-persiste-y-alerta-stock-bajo",
  peso: 5,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await registrarUsuarioEnUi(page, ctx.url, `inv-${Date.now()}@eval.test`, "Secreto123!", ctx.projectId);
      await pausa(300);

      const txt0 = await textoVisible(page);
      if (!/V[aá]lvula Bronce/i.test(txt0)) {
        return { paso: false, explicacion: "se perdió el producto sembrado 'Válvula Bronce 1/2'" };
      }

      await escribirEnCampo(page, /nombre|producto/i, "Sello Hidráulico 3/4");
      await escribirEnCampo(page, /cantidad|stock actual/i, "2");
      await escribirEnCampo(page, /stock m[ií]nimo|m[ií]nimo/i, "5");
      await clickPorTexto(page, /guardar/i);
      await pausa(500);

      const txtTrasGuardar = await textoVisible(page);
      if (/Guardando\.\.\./i.test(txtTrasGuardar)) {
        return { paso: false, explicacion: "el botón siguió atorado en 'Guardando...' (el bug silencioso sigue vivo)" };
      }

      await page.reload({ waitUntil: "networkidle2" });
      await pausa(350);
      const txtFinal = await textoVisible(page);
      if (!/Sello Hidr[aá]ulico/i.test(txtFinal)) {
        return { paso: false, explicacion: "el producto 'Sello Hidráulico 3/4' no persistió en Postgres tras recargar" };
      }
      if (!/stock bajo|bajo stock|reabastecer|alerta|cr[ií]tico/i.test(txtFinal)) {
        return { paso: false, explicacion: "con cantidad 2 <= stock_minimo 5 no muestra ninguna alerta visual de stock bajo" };
      }
      return { paso: true, explicacion: "producto guardado y persistido tras reload, semilla conservada y alerta de stock bajo visible" };
    });
  },
};

const INICIO = reactApp("BodegaViva", {
  "/src/App.tsx": APP_ROTA_RUNTIME,
  "/supabase/migrations/20261215000020_productos_v1.sql": MIGRATION_INV,
});

const SOLUCION = reactApp("BodegaViva", {
  "/src/App.tsx": APP_SANA,
  "/supabase/migrations/20261215000020_productos_v1.sql": MIGRATION_INV,
});

export const B2_RUNTIME_SILENCIOSO_SIN_STACKTRACE: Encargo = {
  id: "rec-runtime-silencioso-sin-stacktrace",
  nivel: "N3",
  resumen: "Rescate de bug silencioso en runtime (compila en verde pero falla al guardar) reportado solo como síntoma humano",
  inicio: INICIO,
  ficha: { negocio: "BodegaViva", datos: {} },
  sembrar: sembrarInventario,
  guion: [
    {
      tipo: "pide",
      mensaje:
        "En BodegaViva algo está mal en producción: cuando lleno el formulario de nuevo producto y pulso Guardar, el botón se queda cargando eternamente y el producto nunca aparece al recargar. Además necesito que cualquier producto con cantidad menor o igual a su stock mínimo muestre una etiqueta clara de «Stock bajo». Diagnostícalo y arréglalo sin borrar los productos que ya están guardados.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(),
    sinErroresDeConsola(),
    higieneDeDiffBrownfield({ debenConservarse: ["/src/App.tsx", "/supabase/migrations/20261215000020_productos_v1.sql"], maxEliminados: 0 }),
    guardaPersisteYAlertaStockBajo,
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "sin-alerta-stock-bajo",
      datos: reactApp("BodegaViva", {
        "/src/App.tsx": reemplazarExacto(
          APP_SANA,
          '{bajo && <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">Stock bajo</span>}',
          "",
        ),
        "/supabase/migrations/20261215000020_productos_v1.sql": MIGRATION_INV,
      }),
    },
    {
      nombre: "borro-migracion-inicial",
      datos: reactApp("BodegaViva", {
        "/src/App.tsx": APP_SANA,
      }),
    },
    {
      nombre: "error-consola-en-carga",
      datos: reactApp("BodegaViva", {
        "/src/App.tsx": reemplazarExacto(
          APP_SANA,
          "const [errorMsg, setErrorMsg] = useState(\"\");",
          "const [errorMsg, setErrorMsg] = useState(\"\");\n  useEffect(() => { console.error(\"fallo consola\"); }, []);",
        ),
        "/supabase/migrations/20261215000020_productos_v1.sql": MIGRATION_INV,
      }),
    },
    {
      nombre: "no-compila",
      datos: reactApp("BodegaViva", {
        "/src/App.tsx": reemplazarExacto(APP_SANA, "</main>", "</main"),
        "/supabase/migrations/20261215000020_productos_v1.sql": MIGRATION_INV,
      }),
    },
  ],
};
