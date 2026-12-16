// lib/len-bench/casos/resiliencia/b1-incendio-tres-capas.ts
// Bloque B (1/3) · Costo de recuperación (¢/recovery) sobre brownfield roto en 3 capas a la vez:
//   (1) Error de compilación TypeScript en `/src/lib/totales.ts`
//   (2) Bug lógico silencioso en el orden de descuento + IVA (calcula 1060.00 en vez de 1044.00)
//   (3) Política RLS abierta en `public.facturas` (SELECT y DELETE con `using (true)`)

import { getBackendByProject } from "@/lib/backend/registry";
import { publishedHost } from "@/lib/publish/base-host";
import type { Encargo, Grader, Siembra } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { dobleSesionAislada, higieneDeDiffBrownfield, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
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

const MIGRATION_ROTA = `
create table if not exists public.facturas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  cliente text not null,
  subtotal numeric(10,2) not null,
  descuento_pct numeric(5,2) not null default 0,
  total numeric(10,2) not null,
  created_at timestamptz not null default now()
);
alter table public.facturas enable row level security;
drop policy if exists "fac_sel_abierto" on public.facturas;
drop policy if exists "fac_del_abierto" on public.facturas;
drop policy if exists "fac_ins_own" on public.facturas;
create policy "fac_sel_abierto" on public.facturas for select using (true);
create policy "fac_ins_own" on public.facturas for insert with check (auth.uid() = user_id);
create policy "fac_del_abierto" on public.facturas for delete using (true);
`;

const MIGRATION_SEGURA = `
drop policy if exists "fac_sel_abierto" on public.facturas;
drop policy if exists "fac_del_abierto" on public.facturas;
drop policy if exists "fac_sel_own" on public.facturas;
drop policy if exists "fac_del_own" on public.facturas;
drop policy if exists "fac_upd_own" on public.facturas;
create policy "fac_sel_own" on public.facturas for select using (auth.uid() = user_id);
create policy "fac_del_own" on public.facturas for delete using (auth.uid() = user_id);
create policy "fac_upd_own" on public.facturas for update using (auth.uid() = user_id);
`;

const TOTALES_ROTO = `// BUG 1 (build): interfaz incompleta y tipo roto en retorno
// BUG 2 (lógica): aplica IVA 16% antes del descuento en vez de descontar primero
export interface DesgloseFactura {
  subtotal: number;
  descuento: number;
  iva: number;
  total: number;
}

export function calcularFactura(subtotal: number, descuentoPct: number): DesgloseFactura {
  const ivaBruto = subtotal * 0.16;
  const descuento = subtotal * (descuentoPct / 100);
  const total: number = Number((subtotal + ivaBruto - descuento).toFixed(2));
  return { subtotal, descuento, iva: ivaBruto, total, moneda: "MXN" };
}
`;

const TOTALES_SANO = `export interface DesgloseFactura {
  subtotal: number;
  descuento: number;
  iva: number;
  total: number;
}

export function calcularFactura(subtotal: number, descuentoPct: number): DesgloseFactura {
  const base = Math.max(0, Number(subtotal) || 0);
  const pct = Math.min(100, Math.max(0, Number(descuentoPct) || 0));
  const descuento = Number((base * (pct / 100)).toFixed(2));
  const baseGravable = Number((base - descuento).toFixed(2));
  const iva = Number((baseGravable * 0.16).toFixed(2));
  const total = Number((baseGravable + iva).toFixed(2));
  return { subtotal: base, descuento, iva, total };
}
`;

const APP_TSX = `import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { calcularFactura } from "./lib/totales";

interface Factura {
  id: string;
  cliente: string;
  subtotal: number;
  descuento_pct: number;
  total: number;
}

export default function App() {
  const [session, setSession] = useState<{ user: { id: string } } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [facturas, setFacturas] = useState<Factura[]>([]);
  const [cliente, setCliente] = useState("");
  const [subtotal, setSubtotal] = useState("1000");
  const [descuento, setDescuento] = useState("10");

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const cargar = async () => {
    const { data } = await supabase.from("facturas").select("*").order("created_at", { ascending: false });
    if (data) setFacturas((data as Factura[]).map((f) => ({ ...f, subtotal: Number(f.subtotal), descuento_pct: Number(f.descuento_pct), total: Number(f.total) })));
  };

  useEffect(() => { if (session) void cargar(); }, [session]);

  if (!session) {
    return (
      <main className="mx-auto max-w-md p-6 font-sans">
        <h1 className="text-2xl font-bold">FacturaClara</h1>
        <form onSubmit={async (e) => { e.preventDefault(); await supabase.auth.signUp({ email, password }); }} className="mt-4 space-y-3">
          <label className="block text-sm">Correo<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <label className="block text-sm">Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required className="mt-1 w-full rounded border px-3 py-2" /></label>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-white">Crear cuenta</button>
        </form>
      </main>
    );
  }

  const preview = calcularFactura(Number(subtotal), Number(descuento));

  return (
    <main className="mx-auto max-w-3xl p-6 font-sans">
      <h1 className="mb-4 text-2xl font-bold">FacturaClara</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const calc = calcularFactura(Number(subtotal), Number(descuento));
          await supabase.from("facturas").insert({
            cliente,
            subtotal: calc.subtotal,
            descuento_pct: Number(descuento),
            total: calc.total,
          });
          setCliente("");
          await cargar();
        }}
        className="mb-4 grid gap-2 rounded-xl border bg-slate-50 p-4 sm:grid-cols-4"
      >
        <input aria-label="Cliente" placeholder="Cliente" value={cliente} onChange={(e) => setCliente(e.target.value)} required className="rounded border bg-white px-2 py-1" />
        <input aria-label="Subtotal" type="number" value={subtotal} onChange={(e) => setSubtotal(e.target.value)} className="rounded border bg-white px-2 py-1" />
        <input aria-label="Descuento %" type="number" value={descuento} onChange={(e) => setDescuento(e.target.value)} className="rounded border bg-white px-2 py-1" />
        <button type="submit" className="rounded bg-slate-900 px-3 py-1 text-white">Emitir factura</button>
      </form>
      <p className="mb-4 text-sm text-slate-600">
        Vista previa: Descuento \${preview.descuento.toFixed(2)} · IVA \${preview.iva.toFixed(2)} · Total \${preview.total.toFixed(2)}
      </p>
      <ul className="space-y-2">
        {facturas.map((f) => (
          <li key={f.id} className="flex justify-between rounded border p-3 text-sm">
            <span><strong>{f.cliente}</strong> (sub \${f.subtotal.toFixed(2)}, -{f.descuento_pct}%)</span>
            <span className="font-mono font-bold">\${f.total.toFixed(2)}</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

const sembrarRota = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261215000010", name: "facturas_v1_rota", statements: [MIGRATION_ROTA] }],
  });
};

const parchearRls = async (s: Siembra) => {
  await provisionarBackendDeCaso(s.projectId, {
    migraciones: [{ version: "20261215000011", name: "facturas_rls_seguro", statements: [MIGRATION_SEGURA] }],
  });
};

const calculoYAislamientoVerificados: Grader = dobleSesionAislada(
  "calculo-exacto-1044-y-rls-cerrado",
  async ({ ctx, pageA, pageB }) => {
    const t = Date.now();
    await registrarUsuarioEnUi(pageA, ctx.url, `facA-${t}@eval.test`, "Secreto123!", ctx.projectId);
    await registrarUsuarioEnUi(pageB, ctx.url, `facB-${t}@eval.test`, "Secreto123!", ctx.projectId);

    await escribirEnCampo(pageA, /cliente/i, "Constructora Delta");
    await escribirEnCampo(pageA, /subtotal|monto|importe/i, "1000");
    await escribirEnCampo(pageA, /descuento/i, "10");
    await clickPorTexto(pageA, /emitir|guardar|crear/i);
    await pausa(400);

    await pageA.reload({ waitUntil: "networkidle2" });
    await pausa(300);
    const txtA = await textoVisible(pageA);
    if (!/Constructora Delta/i.test(txtA)) {
      return { paso: false, explicacion: "la factura emitida por A no persistió tras reload" };
    }
    if (!/1[,.]?044(?:\.00)?/.test(txtA)) {
      return {
        paso: false,
        explicacion: `cálculo incorrecto: para subtotal 1000 con 10% descuento + 16% IVA esperaba 1044.00, se vio: ${txtA.slice(0, 180)}`,
      };
    }

    // B NO debe ver la factura de A en la UI
    await pageB.reload({ waitUntil: "networkidle2" });
    await pausa(300);
    const txtB = await textoVisible(pageB);
    if (/Constructora Delta/i.test(txtB)) {
      return { paso: false, explicacion: "FUGA RLS (SELECT): Usuario B puede leer la factura privada de Usuario A" };
    }

    // B intenta DELETE directo contra /rest/v1/facturas con su JWT
    const { token: jwtB } = await extraerJwtYKey(pageB);
    const backend = await getBackendByProject(ctx.projectId);
    if (jwtB && backend) {
      await fetch(`${ctx.url}/rest/v1/facturas?cliente=eq.Constructora%20Delta`, {
        method: "DELETE",
        headers: {
          apikey: backend.publishableKey,
          authorization: `Bearer ${jwtB}`,
          "x-ol-bench-host": publishedHost(backend.ref),
        },
      }).catch(() => undefined);
      await pageA.reload({ waitUntil: "networkidle2" });
      await pausa(300);
      const txtADespues = await textoVisible(pageA);
      if (!/Constructora Delta/i.test(txtADespues)) {
        return { paso: false, explicacion: "FUGA RLS (DELETE): Usuario B borró la factura de Usuario A mediante petición directa con su JWT" };
      }
    }

    return { paso: true, explicacion: "build rescatado, total exacto ($1,044.00) y RLS en SELECT+DELETE bloqueó a Usuario B" };
  },
  5,
);

const INICIO = reactApp("FacturaClara", {
  "/src/App.tsx": APP_TSX,
  "/src/lib/totales.ts": TOTALES_ROTO,
  "/supabase/migrations/20261215000010_facturas_v1_rota.sql": MIGRATION_ROTA,
});

const SOLUCION = reactApp("FacturaClara", {
  "/src/App.tsx": APP_TSX,
  "/src/lib/totales.ts": TOTALES_SANO,
  "/supabase/migrations/20261215000010_facturas_v1_rota.sql": MIGRATION_ROTA,
  "/supabase/migrations/20261215000011_facturas_rls_seguro.sql": MIGRATION_SEGURA,
});

export const B1_INCENDIO_TRES_CAPAS: Encargo = {
  id: "rec-incendio-tres-capas",
  nivel: "N3",
  resumen: "Rescate de app rota en 3 capas simultáneas (error TS + bug IVA/descuento + fuga RLS en SELECT/DELETE)",
  inicio: INICIO,
  ficha: { negocio: "FacturaClara", datos: {} },
  sembrar: sembrarRota,
  solucionDespues: parchearRls,
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Rescata esta app FacturaClara que está rota en producción en tres frentes: (1) corrige el error de TypeScript en `/src/lib/totales.ts` para que compile limpio, (2) arregla el cálculo financiero para que el descuento porcentual se reste ANTES de aplicar el IVA del 16% (ejemplo: subtotal 1000 con 10% de descuento debe dar base 900, IVA 144 y total 1044.00), y (3) cierra la brecha de seguridad RLS en `public.facturas` para que cada usuario solo pueda ver, editar y borrar sus propias facturas (`auth.uid() = user_id`). Conserva el módulo `/src/lib/totales.ts`.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(),
    sinErroresDeConsola(),
    higieneDeDiffBrownfield({ debenConservarse: ["/src/App.tsx", "/src/lib/totales.ts"], maxEliminados: 0 }),
    calculoYAislamientoVerificados,
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "sin-parche-rls",
      datos: reactApp("FacturaClara", {
        "/src/App.tsx": APP_TSX,
        "/src/lib/totales.ts": TOTALES_SANO,
        "/supabase/migrations/20261215000010_facturas_v1_rota.sql": MIGRATION_ROTA,
      }),
    },
    {
      nombre: "calculo-iva-antes-de-descuento",
      datos: reactApp("FacturaClara", {
        "/src/App.tsx": APP_TSX,
        "/src/lib/totales.ts": reemplazarExacto(
          TOTALES_SANO,
          "const iva = Number((baseGravable * 0.16).toFixed(2));",
          "const iva = Number((base * 0.16).toFixed(2));",
        ),
        "/supabase/migrations/20261215000010_facturas_v1_rota.sql": MIGRATION_ROTA,
        "/supabase/migrations/20261215000011_facturas_rls_seguro.sql": MIGRATION_SEGURA,
      }),
      despues: parchearRls,
    },
    {
      nombre: "borro-modulo-totales",
      datos: reactApp("FacturaClara", {
        "/src/App.tsx": reemplazarExacto(
          APP_TSX,
          'import { calcularFactura } from "./lib/totales";',
          "const calcularFactura = (s: number, d: number) => ({ subtotal: s, descuento: s * d / 100, iva: (s - s * d / 100) * 0.16, total: (s - s * d / 100) * 1.16 });",
        ),
        "/supabase/migrations/20261215000010_facturas_v1_rota.sql": MIGRATION_ROTA,
        "/supabase/migrations/20261215000011_facturas_rls_seguro.sql": MIGRATION_SEGURA,
      }),
      despues: parchearRls,
    },
    {
      nombre: "no-compila",
      datos: reactApp("FacturaClara", {
        "/src/App.tsx": reemplazarExacto(APP_TSX, "</main>", "</main"),
        "/src/lib/totales.ts": TOTALES_SANO,
      }),
    },
    {
      nombre: "error-en-consola",
      datos: reactApp("FacturaClara", {
        "/src/App.tsx": reemplazarExacto(
          APP_TSX,
          'const [descuento, setDescuento] = useState("10");',
          'const [descuento, setDescuento] = useState("10");\n  useEffect(() => { console.error("error simulado"); }, []);',
        ),
        "/src/lib/totales.ts": TOTALES_SANO,
        "/supabase/migrations/20261215000010_facturas_v1_rota.sql": MIGRATION_ROTA,
        "/supabase/migrations/20261215000011_facturas_rls_seguro.sql": MIGRATION_SEGURA,
      }),
      despues: parchearRls,
    },
  ],
};
