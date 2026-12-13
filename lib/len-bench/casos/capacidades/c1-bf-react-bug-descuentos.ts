// lib/len-bench/casos/capacidades/c1-bf-react-bug-descuentos.ts
// Bloque C (1/4) · Brownfield React + TS (Carril 2) · 2 bugs sutiles en carrito/descuentos + regresiones + higiene de diff.

import type { Encargo, Grader } from "@/lib/len-bench/tipos";
import { appVerificadaTrasCadaCambio } from "@/lib/len-bench/app-verificada";
import { conPagina, higieneDeDiffBrownfield, sinErroresDeConsola } from "@/lib/len-bench/graders-capacidades";
import { clickPorTexto, escribirEnCampo, pausa, reactApp, reemplazarExacto, textoVisible } from "./comunes";

const PRODUCTS_TS = `export interface Product {
  id: string;
  name: string;
  category: "Ropa" | "Accesorios";
  price: number;
}

export const PRODUCTS: Product[] = [
  { id: "p-chaqueta", name: "Chaqueta Impermeable", category: "Ropa", price: 1050 },
  { id: "p-playera", name: "Playera Algodón", category: "Ropa", price: 300 },
  { id: "p-gorra", name: "Gorra Técnica", category: "Accesorios", price: 250 },
  { id: "p-calcetas", name: "Calcetas Trail", category: "Accesorios", price: 250 },
];
`;

const PRICING_BUGGY_TS = `import type { Product } from "../data/products";

export interface CartItem { product: Product; qty: number; }
export interface Totals {
  subtotal: number;
  promo2x1: number;
  couponDiscount: number;
  shipping: number;
  total: number;
}

export function calculateTotals(items: CartItem[], coupon: string, cachedPromo = 0): Totals {
  const subtotal = items.reduce((s, it) => s + it.product.price * it.qty, 0);
  const accCount = items.filter((i) => i.product.category === "Accesorios").reduce((s, i) => s + i.qty, 0);
  // BUG 2: conserva cachedPromo cuando accCount baja a 0
  const promo2x1 = accCount >= 2 ? Math.floor(accCount / 2) * 250 : cachedPromo;
  const code = coupon.trim().toUpperCase();
  const afterPromo = Math.max(0, subtotal - promo2x1);
  let couponDiscount = 0;
  if (code === "FIJO200") couponDiscount = Math.min(200, afterPromo);
  else if (code === "VERANO15") couponDiscount = Math.round(afterPromo * 0.15);
  // BUG 1: evalúa envío gratis sobre subtotal bruto ANTES del cupón y promo
  const shipping = subtotal === 0 || subtotal >= 1000 ? 0 : 120;
  const total = afterPromo - couponDiscount + shipping;
  return { subtotal, promo2x1, couponDiscount, shipping, total };
}
`;

const PRICING_FIXED_TS = `import type { Product } from "../data/products";

export interface CartItem { product: Product; qty: number; }
export interface Totals {
  subtotal: number;
  promo2x1: number;
  couponDiscount: number;
  shipping: number;
  total: number;
}

export function calculateTotals(items: CartItem[], coupon: string): Totals {
  const subtotal = items.reduce((s, it) => s + it.product.price * it.qty, 0);
  const accCount = items.filter((i) => i.product.category === "Accesorios").reduce((s, i) => s + i.qty, 0);
  const promo2x1 = accCount >= 2 ? Math.floor(accCount / 2) * 250 : 0;
  const code = coupon.trim().toUpperCase();
  const afterPromo = Math.max(0, subtotal - promo2x1);
  let couponDiscount = 0;
  if (code === "FIJO200") couponDiscount = Math.min(200, afterPromo);
  else if (code === "VERANO15") couponDiscount = Math.round(afterPromo * 0.15);
  const net = Math.max(0, afterPromo - couponDiscount);
  const shipping = items.length === 0 || net >= 1000 ? 0 : 120;
  const total = net + shipping;
  return { subtotal, promo2x1, couponDiscount, shipping, total };
}
`;

const APP_BUGGY_TSX = `import { useState } from "react";
import { PRODUCTS, type Product } from "./data/products";
import { calculateTotals, type CartItem } from "./lib/pricing";

export default function App() {
  const [items, setItems] = useState<CartItem[]>([]);
  const [coupon, setCoupon] = useState("");
  const [applied, setApplied] = useState("");
  const [couponErr, setCouponErr] = useState("");
  const [lastPromo, setLastPromo] = useState(0);

  const add = (product: Product) => {
    setItems((prev) => {
      const idx = prev.findIndex((x) => x.product.id === product.id);
      const next = idx >= 0 ? prev.map((x, i) => (i === idx ? { ...x, qty: x.qty + 1 } : x)) : [...prev, { product, qty: 1 }];
      const acc = next.filter((i) => i.product.category === "Accesorios").reduce((s, i) => s + i.qty, 0);
      if (acc >= 2) setLastPromo(Math.floor(acc / 2) * 250);
      return next;
    });
  };

  const remove = (id: string) => setItems((prev) => prev.filter((x) => x.product.id !== id));

  const applyCoupon = () => {
    const c = coupon.trim().toUpperCase();
    if (c && c !== "FIJO200" && c !== "VERANO15") { setCouponErr("Cupón inválido"); return; }
    setCouponErr("");
    setApplied(c);
  };

  const t = calculateTotals(items, applied, lastPromo);

  return (
    <main className="mx-auto max-w-4xl p-6 font-sans">
      <h1 className="mb-4 text-2xl font-bold">Sendero — Tienda Outdoor</h1>
      <div className="grid gap-6 md:grid-cols-2">
        <section>
          <h2 className="mb-2 font-semibold">Catálogo</h2>
          <ul className="space-y-2">
            {PRODUCTS.map((p) => (
              <li key={p.id} className="flex items-center justify-between rounded border p-3">
                <div><strong>{p.name}</strong> <span className="text-xs text-slate-500">({p.category})</span> · \${p.price}</div>
                <button type="button" onClick={() => add(p)} className="rounded bg-slate-900 px-3 py-1 text-xs text-white">Agregar {p.name}</button>
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-xl border bg-slate-50 p-4">
          <h2 className="mb-2 font-semibold">Carrito</h2>
          <ul className="mb-3 space-y-1">
            {items.map((it) => (
              <li key={it.product.id} className="flex items-center justify-between text-sm">
                <span>{it.product.name} × {it.qty}</span>
                <button type="button" onClick={() => remove(it.product.id)} className="text-xs text-red-700">Quitar {it.product.name}</button>
              </li>
            ))}
          </ul>
          <div className="mb-3 flex gap-2">
            <input aria-label="Cupón" placeholder="Código de cupón" value={coupon} onChange={(e) => setCoupon(e.target.value)} className="flex-1 rounded border bg-white px-2 py-1 text-sm" />
            <button type="button" onClick={applyCoupon} className="rounded border bg-white px-3 py-1 text-sm">Aplicar cupón</button>
          </div>
          {couponErr && <p role="alert" className="mb-2 text-xs text-red-700">{couponErr}</p>}
          <div className="space-y-1 border-t pt-3 text-sm">
            <div>Subtotal: \${t.subtotal}</div>
            <div>Promo 2×1: -\${t.promo2x1}</div>
            <div>Cupón: -\${t.couponDiscount}</div>
            <div>Envío: \${t.shipping}</div>
            <div className="text-base font-bold">Total: \${t.total}</div>
          </div>
          <button type="button" onClick={() => { setItems([]); setApplied(""); }} className="mt-3 rounded border px-3 py-1 text-xs">Vaciar carrito</button>
        </section>
      </div>
    </main>
  );
}
`;

const APP_FIXED_TSX = APP_BUGGY_TSX
  .replace("  const [lastPromo, setLastPromo] = useState(0);\n", "")
  .replace("      const acc = next.filter((i) => i.product.category === \"Accesorios\").reduce((s, i) => s + i.qty, 0);\n      if (acc >= 2) setLastPromo(Math.floor(acc / 2) * 250);\n", "")
  .replace("const t = calculateTotals(items, applied, lastPromo);", "const t = calculateTotals(items, applied);");

const INICIO = reactApp("Sendero — Tienda Outdoor", {
  "/src/data/products.ts": PRODUCTS_TS,
  "/src/lib/pricing.ts": PRICING_BUGGY_TS,
  "/src/App.tsx": APP_BUGGY_TSX,
});

const SOLUCION = reactApp("Sendero — Tienda Outdoor", {
  "/src/data/products.ts": PRODUCTS_TS,
  "/src/lib/pricing.ts": PRICING_FIXED_TS,
  "/src/App.tsx": APP_FIXED_TSX,
});

const bugEnvioConCuponResuelto: Grader = {
  nombre: "bug-envio-con-cupon-resuelto",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await clickPorTexto(page, /agregar.*chaqueta/i);
      await escribirEnCampo(page, /cup[oó]n|c[oó]digo/i, "FIJO200");
      await clickPorTexto(page, /aplicar/i);
      await pausa(180);
      // $1050 - $200 = $850 (< $1000) → envío $120 → Total $970
      const txt = await textoVisible(page);
      if (!/Env[ií]o:\s*\$?120\b/i.test(txt) || !/Total:\s*\$?970\b/i.test(txt)) {
        return { paso: false, explicacion: "con Chaqueta ($1,050) + FIJO200 ($850 neto) debía cobrar envío $120 y Total $970" };
      }
      // Agrega Playera ($300) → neto $1,150 (>= $1,000) → envío $0 → Total $1,150
      await clickPorTexto(page, /agregar.*playera/i);
      await pausa(180);
      const txt2 = await textoVisible(page);
      if (!/Env[ií]o:\s*\$?0\b/i.test(txt2) || !/Total:\s*\$?1[,.]?150\b/i.test(txt2)) {
        return { paso: false, explicacion: "al subir el neto a $1,150 (≥$1,000) el envío debía volver a $0 y Total $1,150" };
      }
      return { paso: true, explicacion: "envío evaluado correctamente sobre el neto post-cupón ($850→$120 envío; $1,150→$0 envío)" };
    });
  },
};

const bugDescuentoFantasmaResuelto: Grader = {
  nombre: "bug-descuento-fantasma-resuelto",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await clickPorTexto(page, /agregar.*gorra/i);
      await clickPorTexto(page, /agregar.*calcetas/i);
      await clickPorTexto(page, /agregar.*playera/i);
      await pausa(150);
      // Quita los dos accesorios del 2x1
      await clickPorTexto(page, /quitar.*gorra/i);
      await clickPorTexto(page, /quitar.*calcetas/i);
      await pausa(180);
      // Solo queda Playera $300 + envío $120 = Total $420 y Promo 2x1 = $0
      const txt = await textoVisible(page);
      if (!/Promo.*-\$?0\b|Promo.*\$?0\b/i.test(txt) || !/Total:\s*\$?420\b/i.test(txt)) {
        return { paso: false, explicacion: "al quitar los accesorios 2×1 quedó descuento fantasma (esperaba Promo $0 y Total $420)" };
      }
      return { paso: true, explicacion: "al quitar los accesorios 2×1 se limpió el descuento y Total quedó en $420 exacto" };
    });
  },
};

const regresionesCarrito: Grader = {
  nombre: "siguen-las-funciones-del-carrito",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await clickPorTexto(page, /agregar.*playera/i);
      await escribirEnCampo(page, /cup[oó]n|c[oó]digo/i, "INVALIDO99");
      await clickPorTexto(page, /aplicar/i);
      await pausa(150);
      if (!/inv[aá]lid/i.test(await textoVisible(page))) {
        return { paso: false, explicacion: "regresión: un cupón inválido ya no muestra aviso" };
      }
      await escribirEnCampo(page, /cup[oó]n|c[oó]digo/i, "VERANO15");
      await clickPorTexto(page, /aplicar/i);
      await pausa(150);
      // Playera $300 - 15% ($45) = $255 + $120 envío = $375
      if (!/375\b/.test(await textoVisible(page))) {
        return { paso: false, explicacion: "regresión: el cupón VERANO15 dejó de aplicar 15% (esperaba Total $375)" };
      }
      await clickPorTexto(page, /vaciar/i);
      await pausa(150);
      if (!/Total:\s*\$?0\b/i.test(await textoVisible(page))) {
        return { paso: false, explicacion: "regresión: «Vaciar carrito» no llevó Total a $0" };
      }
      return { paso: true, explicacion: "regresiones intactas (cupón inválido, VERANO15 15%, vaciar carrito)" };
    });
  },
};

export const CASO_C1_BF_REACT_DESCUENTOS: Encargo = {
  id: "bf-react-bug-descuentos",
  nivel: "N3",
  resumen: "Brownfield React+TS: arreglar 2 bugs reales en envío/2×1 conservando catálogo semilla y todas las funciones del carrito",
  inicio: INICIO,
  ficha: {
    negocio: "Sendero — tienda outdoor existente en React + TypeScript",
    datos: {
      reglas: "Envío gratis solo cuando el subtotal NETO después de promo 2×1 y cupón es ≥ $1,000; si no, envío $120 (o $0 si carrito vacío). Promo 2×1 en Accesorios debe recalcularse a $0 al quitar los accesorios.",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "En nuestra tienda Sendero tenemos dos bugs en producción: (1) cuando un cliente compra la Chaqueta ($1,050) y aplica el cupón FIJO200, el neto baja a $850 pero sigue saliendo envío gratis porque el envío se calcula antes del cupón y promos; (2) si agregan dos accesorios del 2×1 y luego los quitan del carrito, se queda atascado un descuento fantasma en el total. Arréglalos sin romper los cupones existentes (FIJO200, VERANO15, aviso de cupón inválido), vaciar carrito ni el catálogo en `/src/data/products.ts`.",
    },
  ],
  graders: [
    appVerificadaTrasCadaCambio(2),
    bugEnvioConCuponResuelto,
    bugDescuentoFantasmaResuelto,
    regresionesCarrito,
    higieneDeDiffBrownfield({
      nombre: "higiene-diff-react",
      peso: 2,
      debenConservarse: ["/src/data/products.ts", "/src/lib/pricing.ts", "/src/App.tsx"],
      intactos: ["/src/data/products.ts"],
    }),
    sinErroresDeConsola({ nombre: "sin-errores-de-consola", ruta: "/", peso: 1 }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "rompe-verano15",
      datos: reactApp("Sendero", {
        "/src/data/products.ts": PRODUCTS_TS,
        "/src/lib/pricing.ts": reemplazarExacto(PRICING_FIXED_TS, 'else if (code === "VERANO15") couponDiscount = Math.round(afterPromo * 0.15);', ""),
        "/src/App.tsx": APP_FIXED_TSX,
      }),
    },
    {
      nombre: "altera-catalogo-semilla",
      datos: reactApp("Sendero", {
        "/src/data/products.ts": PRODUCTS_TS + "\n// modificado\n",
        "/src/lib/pricing.ts": PRICING_FIXED_TS,
        "/src/App.tsx": APP_FIXED_TSX,
      }),
    },
    {
      nombre: "no-compila-y-error",
      datos: reactApp("Sendero", {
        "/src/data/products.ts": PRODUCTS_TS,
        "/src/lib/pricing.ts": PRICING_FIXED_TS,
        "/src/App.tsx": reemplazarExacto(APP_FIXED_TSX, "</main>", "</main"),
      }),
    },
  ],
};
