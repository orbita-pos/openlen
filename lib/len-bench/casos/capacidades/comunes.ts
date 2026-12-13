// lib/len-bench/casos/capacidades/comunes.ts — utilidades semánticas y constructores para la batería «capacidades».
//
// Regla de oro para los graders UI: localizar controles por texto visible,
// etiqueta asociada, aria-label o placeholder (NUNCA por un id o clase que sólo
// conozca la solución escrita a mano), para evaluar a Len con justicia.

import type { Page } from "puppeteer";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { esqueletoDeApp } from "@/lib/apps/esqueleto";
import { ensureBackend, getBackendByProject } from "@/lib/backend/registry";
import { decryptToken } from "@/lib/integrations/crypto";
import { createEnvironment, getEnvironment, markEnvironmentProvisioned, type ScopeCreds } from "@/lib/backend/environments";
import { provisionDatabase } from "@/lib/backend/provision";
import { applyMigrationAs, type RecordedMigration } from "@/lib/backend/recorded-migrations";
import { withAdmin } from "@/lib/backend/pg";
import { ensureStorageProvisioned } from "@/lib/backend/storage/provision";
import type { DatosDelCaso } from "@/lib/len-bench/tipos";
import type { CarrilEsperado } from "@/lib/len-bench/graders-capacidades";

export type BloqueCapacidad = "multi-lenguaje" | "full-stack" | "brownfield";

export interface MetaCapacidad {
  readonly id: string;
  readonly bloque: BloqueCapacidad;
  readonly dificil: boolean;
  readonly carrilEsperado: CarrilEsperado;
  readonly stackEsperado: string;
}

/** Construye un proyecto Carril 2 (React+TS nativo) válido con el esqueleto oficial. */
export function reactApp(
  titulo: string,
  ficherosExtra: Readonly<Record<string, string>>,
  overrides: Partial<DatosDelCaso> = {},
): DatosDelCaso {
  const base = esqueletoDeApp({ titulo, idioma: "es" });
  return {
    html: base.html,
    app: base.app,
    ...overrides,
    ficheros: {
      ...base.ficheros,
      ...ficherosExtra,
    },
  };
}

/** Construye un proyecto Carril 3 web compilado (con `data.build` y `/dist/index.html`). */
export function carril3Web(
  stack: string,
  command: string,
  ficheros: Readonly<Record<string, string>>,
): DatosDelCaso {
  return {
    html: "",
    build: { stack, outDir: "/dist", command },
    ficheros,
  };
}

/** Construye un proyecto Carril 3 solo-código (`outDir: ""`). */
export function carril3SoloCodigo(
  stack: string,
  command: string,
  ficheros: Readonly<Record<string, string>>,
): DatosDelCaso {
  return {
    html: "",
    build: { stack, outDir: "", command },
    ficheros,
  };
}

/** Reemplazo seguro que falla en voz alta si no encontró el texto (evita rotas idénticas a la solución). */
export function reemplazarExacto(texto: string, buscar: string, por: string): string {
  if (!texto.includes(buscar)) throw new Error(`reemplazarExacto no encontró: ${buscar.slice(0, 80)}`);
  return texto.replace(buscar, por);
}

/** Texto visible normalizado de toda la página. */
export async function textoVisible(page: Page): Promise<string> {
  return page.evaluate(() => (document.body?.innerText ?? "").replace(/\s+/g, " ").trim());
}

/** Espera breve a que se asiente el estado reactivo tras una interacción. */
export const pausa = (ms = 180) => new Promise<void>((r) => setTimeout(r, ms));

/** Hace clic en el primer botón, enlace o control visible cuyo texto/aria-label coincida con `patron`. */
export async function clickPorTexto(
  page: Page,
  patron: RegExp,
  o: { readonly indice?: number; readonly selector?: string } = {},
): Promise<boolean> {
  const fuente = patron.source;
  const flags = patron.flags;
  const indice = o.indice ?? 0;
  const selector = o.selector ?? 'button, a, [role="button"], [role="tab"], input[type="submit"], input[type="button"], summary';
  const ok = await page.evaluate(
    (sel, src, flg, idx) => {
      const re = new RegExp(src, flg);
      const candidatos = [...document.querySelectorAll<HTMLElement>(sel)].filter((el) => {
        const st = getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        const txt = (el.innerText || el.textContent || el.getAttribute("aria-label") || (el as HTMLInputElement).value || "").trim();
        return re.test(txt);
      });
      const target = candidatos[idx];
      if (!target) return false;
      target.scrollIntoView({ block: "center" });
      target.click();
      return true;
    },
    selector,
    fuente,
    flags,
    indice,
  );
  if (ok) await pausa(160);
  return ok;
}

/** Escribe un valor en un input/textarea localizado semánticamente (label, aria-label, placeholder, name o contenedor). */
export async function escribirEnCampo(
  page: Page,
  patron: RegExp,
  valor: string,
  o: { readonly indice?: number; readonly tipo?: string } = {},
): Promise<boolean> {
  const ok = await page.evaluate(
    (src, flg, val, idx, tipo) => {
      const re = new RegExp(src, flg);
      const campos = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].filter((el) => {
        if (el instanceof HTMLInputElement && ["hidden", "submit", "button", "checkbox", "radio", "file"].includes(el.type)) return false;
        if (tipo && (!(el instanceof HTMLInputElement) || el.type !== tipo)) return false;
        const st = getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden") return false;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        const label = el.id ? document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(el.id)}"]`)?.innerText ?? "" : "";
        const wrapLabel = el.closest("label")?.innerText ?? "";
        const prevText = el.previousElementSibling?.textContent ?? "";
        const meta = [label, wrapLabel, el.getAttribute("aria-label") ?? "", el.placeholder ?? "", el.name ?? "", prevText].join(" ");
        return re.test(meta);
      });
      const el = campos[idx];
      if (!el) return false;
      el.focus();
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, val);
      else el.value = val;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
    patron.source,
    patron.flags,
    valor,
    o.indice ?? 0,
    o.tipo ?? "",
  );
  if (ok) await pausa(140);
  return ok;
}

/** Selecciona una opción en un `<select>` localizado semánticamente. */
export async function seleccionarEnCampo(
  page: Page,
  patronCampo: RegExp,
  patronOpcion: RegExp,
  indice = 0,
): Promise<boolean> {
  const ok = await page.evaluate(
    (srcC, flgC, srcO, flgO, idx) => {
      const reC = new RegExp(srcC, flgC);
      const reO = new RegExp(srcO, flgO);
      const selects = [...document.querySelectorAll<HTMLSelectElement>("select")].filter((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        const label = el.id ? document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(el.id)}"]`)?.innerText ?? "" : "";
        const wrapLabel = el.closest("label")?.innerText ?? "";
        const prevText = el.previousElementSibling?.textContent ?? "";
        const meta = [label, wrapLabel, el.getAttribute("aria-label") ?? "", el.name ?? "", prevText].join(" ");
        return reC.test(meta);
      });
      const sel = selects[idx];
      if (!sel) return false;
      const opt = [...sel.options].find((o) => reO.test(o.text) || reO.test(o.value));
      if (!opt) return false;
      sel.value = opt.value;
      sel.dispatchEvent(new Event("input", { bubbles: true }));
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    },
    patronCampo.source,
    patronCampo.flags,
    patronOpcion.source,
    patronOpcion.flags,
    indice,
  );
  if (ok) await pausa(140);
  return ok;
}

/** Intenta seleccionar en `<select>` y, si el diseño usa botones/tabs/radios, hace clic en la opción correspondiente. */
export async function seleccionarOClickear(
  page: Page,
  patronCampo: RegExp,
  patronOpcion: RegExp,
): Promise<boolean> {
  if (await seleccionarEnCampo(page, patronCampo, patronOpcion)) return true;
  return clickPorTexto(page, patronOpcion);
}

/** Provisiona la base Postgres 17 (borrador + producción) de un proyecto de eval y aplica migraciones + SQL inicial. */
export async function provisionarBackendDeCaso(
  projectId: string,
  o: {
    readonly migraciones: readonly RecordedMigration[];
    readonly storage?: boolean;
    readonly sqlInicial?: readonly string[];
  },
): Promise<{ ref: string; publishableKey: string; liveScope: string; draftScope: string }> {
  const backend = await ensureBackend(projectId);
  await db
    .update(schema.projectBackends)
    .set({ authConfig: { ...backend.authConfig, mailerAutoconfirm: true } })
    .where(eq(schema.projectBackends.projectId, backend.projectId));
  const password = decryptToken(backend.dbPasswordEncrypted);
  const ensureEnv = async (name: "live" | "draft"): Promise<ScopeCreds> => {
    let env = await getEnvironment(projectId, name);
    if (!env) env = await createEnvironment(projectId, backend.ref, name);
    await provisionDatabase({ scope: env.scope, ref: backend.ref, dbPassword: password });
    if (o.storage) await ensureStorageProvisioned({ scope: env.scope, ref: backend.ref });
    await markEnvironmentProvisioned(projectId, name);
    return { scope: env.scope, ref: backend.ref, password };
  };
  const live = await ensureEnv("live");
  const draft = await ensureEnv("draft");
  for (const m of o.migraciones) {
    const r1 = await applyMigrationAs(live, m);
    if (!r1.ok) throw new Error(`migración live ${m.version} falló: ${r1.error.message}`);
    const r2 = await applyMigrationAs(draft, m);
    if (!r2.ok) throw new Error(`migración draft ${m.version} falló: ${r2.error.message}`);
  }
  if (o.sqlInicial && o.sqlInicial.length > 0) {
    for (const s of [live, draft]) {
      await withAdmin(`ol_${s.scope}`, async (r) => {
        for (const stmt of o.sqlInicial!) await r.exec(stmt);
      });
    }
  }
  return { ref: backend.ref, publishableKey: backend.publishableKey, liveScope: live.scope, draftScope: draft.scope };
}

/** Registra una cuenta en la UI (intenta cambiar a pestaña Registro si existe, llena correo/contraseña y envía). */
export async function registrarUsuarioEnUi(
  page: Page,
  url: string,
  email: string,
  password: string,
  projectId?: string,
): Promise<boolean> {
  await page.goto(url, { waitUntil: "networkidle2", timeout: 25_000 });
  await pausa(180);
  // Si la pantalla abre en "Iniciar sesión", intenta cambiar a "Crear cuenta" / "Registrarse"
  await clickPorTexto(page, /crear cuenta|registrar|sign up/i, { selector: 'button[type="button"], [role="tab"], a' });
  await pausa(120);
  const eOk = await escribirEnCampo(page, /correo|email|e-mail/i, email);
  const pOk = await escribirEnCampo(page, /contrase[ñn]a|password|clave/i, password);
  if (!eOk || !pOk) return false;
  const enviado =
    (await clickPorTexto(page, /crear cuenta|registrarse|registrarme|registrar|continuar|entrar|sign up/i, {
      selector: 'form button[type="submit"], form input[type="submit"], form button:not([type="button"])',
    })) ||
    (await clickPorTexto(page, /registrarse|registrarme|crear cuenta|continuar|entrar|sign up/i));
  if (!enviado) return false;
  // Espera a que /auth/v1/signup responda (o aparezca JWT); sale en ~300 ms sin colgarse 25 s cuando mailerAutoconfirm=false.
  const limiteSignup = Date.now() + 8_000;
  while (Date.now() < limiteSignup) {
    if ((await extraerJwtYKey(page)).token) break;
    const calls = await llamadasBackend(page);
    if (calls.some((c) => c.path.includes("/auth/v1/signup"))) break;
    await pausa(150);
  }
  await pausa(250);
  // Si el proyecto dejó mailerAutoconfirm=false (valor por defecto de GoTrue), simulamos
  // hacer clic en el correo de confirmación (confirmando email_confirmed_at en live+draft) e iniciamos sesión.
  if (projectId) {
    const { token } = await extraerJwtYKey(page);
    if (!token) {
      const b = await getBackendByProject(projectId);
      if (b) {
        for (const envName of ["live", "draft"] as const) {
          const env = await getEnvironment(projectId, envName);
          if (!env) continue;
          await withAdmin(`ol_${env.scope}`, (r) =>
            r.query(`update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where lower(email) = lower($1)`, [email]),
          ).catch(() => undefined);
        }
        // Recarga para salir de posibles pantallas de "Revisa tu correo" y cambiar a Iniciar sesión
        await page.goto(url, { waitUntil: "networkidle2", timeout: 25_000 });
        await pausa(180);
        await clickPorTexto(page, /iniciar sesi[oó]n|ya tengo cuenta|entrar|login|sign in/i, {
          selector: 'button:not([type="submit"]), [role="tab"], a',
        });
        await pausa(180);
        await escribirEnCampo(page, /correo|email|e-mail/i, email);
        await escribirEnCampo(page, /contrase[ñn]a|password|clave/i, password);
        await clickPorTexto(page, /iniciar sesi[oó]n|entrar|acceder|login|sign in/i, {
          selector: 'form button[type="submit"], form input[type="submit"], form button:not([type="button"])',
        });
        const limiteLogin = Date.now() + 6_000;
        while (Date.now() < limiteLogin) {
          if ((await extraerJwtYKey(page)).token) break;
          await pausa(150);
        }
        await pausa(300);
      }
    }
  }
  return true;
}

/** Extrae el JWT (access_token) de Supabase guardado en localStorage tras iniciar sesión. */
export async function extraerJwtYKey(page: Page): Promise<{ token: string | null; apikey: string | null }> {
  return page.evaluate(() => {
    let token: string | null = null;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? "";
      const v = localStorage.getItem(k) ?? "";
      if (v.includes("access_token")) {
        try {
          const parsed = JSON.parse(v) as { access_token?: string; currentSession?: { access_token?: string } };
          token = parsed.access_token ?? parsed.currentSession?.access_token ?? null;
          if (token) break;
        } catch {
          /* ignorar */
        }
      }
    }
    return { token, apikey: null };
  });
}

/** Lee las llamadas reales al backend registradas por `instalarPuenteBackendLocal`. */
export async function llamadasBackend(page: Page): Promise<{ method: string; path: string; status: number }[]> {
  return page.evaluate(() => ((window as unknown as { __olBackendCalls?: { method: string; path: string; status: number }[] }).__olBackendCalls ?? []));
}

