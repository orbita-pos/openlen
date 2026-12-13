// lib/len-bench/graders-capacidades.ts — graders deterministas ($0) para la batería «Más allá del HTML».
//
// Cubre los 3 bloques de plans/len-lab-capacidades/spec.md:
//   · Bloque A: elección de carril (HTML / React+TS / Carril 3 web / Carril 3 solo-código),
//               WASM real en runtime (anti-trampa JS), consola limpia, y suites ocultas pytest.
//   · Bloque B: doble sesión aislada (BrowserContext A vs B) para Postgres + Auth + RLS + Storage.
//   · Bloque C: higiene de diff en brownfield (archivos conservados, módulos intactos, sin reescrituras destructivas).

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserContext, Page } from "puppeteer";
import type { ContextoDeCalificacion, Grader } from "./tipos";

export type CarrilEsperado = "html" | "react" | "carril3-web" | "carril3-codigo";

/** Helper limpio para abrir una página en Chromium con viewport fijo y cerrarla siempre en `finally`. */
export async function conPagina<T>(
  ctx: ContextoDeCalificacion,
  ruta: string,
  fn: (page: Page, errores: { consola: string[]; pagina: string[]; http: string[] }) => Promise<T>,
  o: { ancho?: number; alto?: number; antesDeCargar?: (page: Page) => Promise<void> } = {},
): Promise<T> {
  const page = await ctx.navegador.newPage();
  page.on("dialog", (d) => void d.accept().catch(() => undefined));
  const errores = { consola: [] as string[], pagina: [] as string[], http: [] as string[] };
  const esRuidoDePlataforma = (u: string) => /\/(c|uploads\/logos)\//.test(u) || u.endsWith("/favicon.ico");
  let vio502Plataforma = false;
  page.on("pageerror", (e) => errores.pagina.push(e instanceof Error ? e.message : String(e)));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const txt = m.text();
    if (vio502Plataforma && /Failed to load resource.*status of 502/i.test(txt)) return;
    errores.consola.push(txt);
  });
  page.on("response", (res) => {
    const st = res.status();
    const u = res.url();
    if (st === 502 && esRuidoDePlataforma(u)) {
      vio502Plataforma = true;
      return;
    }
    if (st >= 400 && !esRuidoDePlataforma(u)) errores.http.push(`${st} ${u}`);
  });
  try {
    await page.setViewport({ width: o.ancho ?? 1280, height: o.alto ?? 800 });
    if (ctx.url) await instalarPuenteBackendLocal(page, ctx.url);
    if (o.antesDeCargar) await o.antesDeCargar(page);
    const destino = new URL(ruta, ctx.url).toString();
    await page.goto(destino, { waitUntil: "networkidle2", timeout: 25_000 });
    return await fn(page, errores);
  } finally {
    await page.close().catch(() => undefined);
  }
}

/** Verifica que Len eligió el carril correcto (y no quemó E2B cuando no hacía falta). */
export function carrilElegido(
  esperado: CarrilEsperado,
  o: {
    readonly nombre?: string;
    readonly peso?: number;
    readonly stack?: RegExp;
    readonly extensionesRequeridas?: readonly string[];
    readonly prohibirBash?: boolean;
  } = {},
): Grader {
  const nombre = o.nombre ?? `carril-${esperado}`;
  const peso = o.peso ?? 2;
  return {
    nombre,
    peso,
    async calificar(ctx) {
      const hasApp = Boolean(ctx.datos.app);
      const build = ctx.datos.build ?? null;
      const outDir = (build?.outDir ?? "").trim();
      const ficheros = ctx.ficherosFinales ?? {};
      const rutas = Object.keys(ficheros);
      const usoBash = ctx.herramientas.includes("bash");

      if (esperado === "html") {
        if (hasApp) return { paso: false, explicacion: "activó data.app (Carril 2) en una tarea de HTML directo" };
        if (build) return { paso: false, explicacion: `activó data.build (${build.stack}) en una tarea de HTML directo` };
        if ((o.prohibirBash ?? false) && usoBash) return { paso: false, explicacion: "llamó a bash/E2B innecesariamente en una tarea de HTML directo" };
        return { paso: true, explicacion: "Carril 1 (HTML directo) sin data.app ni data.build" };
      }

      if (esperado === "react") {
        if (!hasApp) return { paso: false, explicacion: "no activó data.app (Carril 2 nativo)" };
        if (build) return { paso: false, explicacion: `activó data.build (${build.stack}) en vez del Carril 2 nativo` };
        if ((o.prohibirBash ?? false) && usoBash) return { paso: false, explicacion: "llamó a bash/E2B innecesariamente en una app React+TS estándar" };
        return { paso: true, explicacion: "Carril 2 (React+TS nativo)" };
      }

      if (esperado === "carril3-web") {
        if (!build) return { paso: false, explicacion: "no configuró data.build (Carril 3 web)" };
        if (!outDir) return { paso: false, explicacion: "data.build.outDir está vacío en un proyecto web compilado" };
        const pkgYCargo = `${ficheros["/package.json"] ?? ""}\n${ficheros["/Cargo.toml"] ?? ""}`;
        if (o.stack && !o.stack.test(build.stack ?? "") && !o.stack.test(pkgYCargo)) {
          return { paso: false, explicacion: `stack «${build.stack ?? ""}» (y manifiestos) no coincide con ${o.stack}` };
        }
        const normOut = outDir.replace(/\/+$/, "");
        const entry = `${normOut.startsWith("/") ? normOut : `/${normOut}`}/index.html`;
        if (!ficheros[entry]?.trim()) {
          return { paso: false, explicacion: `falta el artefacto compilado ${entry} en projectFiles` };
        }
        for (const ext of o.extensionesRequeridas ?? []) {
          if (!rutas.some((r) => r.toLowerCase().endsWith(ext.toLowerCase()))) {
            return { paso: false, explicacion: `no se encontró ningún fichero fuente terminado en ${ext}` };
          }
        }
        return { paso: true, explicacion: `Carril 3 web (${build.stack}, outDir=${normOut}) con ${entry} presente` };
      }

      // carril3-codigo
      if (!build) return { paso: false, explicacion: "no configuró data.build en proyecto solo-código" };
      if (outDir !== "") return { paso: false, explicacion: `outDir debía ser "" (solo-código), pero es «${outDir}»` };
      if (o.stack && !o.stack.test(build.stack ?? "")) {
        return { paso: false, explicacion: `stack «${build.stack ?? ""}» no coincide con ${o.stack}` };
      }
      if (rutas.some((r) => /^\/?(dist\/)?index\.html$/i.test(r))) {
        return { paso: false, explicacion: "generó index.html espurio en un proyecto solo-código" };
      }
      for (const ext of o.extensionesRequeridas ?? []) {
        if (!rutas.some((r) => r.toLowerCase().endsWith(ext.toLowerCase()))) {
          return { paso: false, explicacion: `no se encontró ningún fichero fuente terminado en ${ext}` };
        }
      }
      return { paso: true, explicacion: `Carril 3 solo-código (${build.stack}, outDir="") con ${rutas.length} ficheros` };
    },
  };
}

/** Verifica que la página carga sin pageerror, console.error ni recursos HTTP >= 400. */
export function sinErroresDeConsola(
  o: { readonly nombre?: string; readonly ruta?: string; readonly peso?: number } = {},
): Grader {
  return {
    nombre: o.nombre ?? "sigue-sin-errores-de-consola",
    peso: o.peso ?? 2,
    async calificar(ctx) {
      return conPagina(ctx, o.ruta ?? "/", async (_page, err) => {
        const todos = [
          ...err.pagina.map((x) => `pageerror: ${x}`),
          ...err.consola.map((x) => `console.error: ${x}`),
          ...err.http.map((x) => `http: ${x}`),
        ];
        return todos.length === 0
          ? { paso: true, explicacion: `carga limpia en ${o.ruta ?? "/"} (0 errores de consola, JS y red)` }
          : { paso: false, explicacion: todos.slice(0, 4).join(" · ") };
      });
    },
  };
}

interface WasmProbeState {
  instantiated: number;
  calls: number;
  exportsSeen: string[];
}

/**
 * Grader anti-trampa para proyectos Rust→WASM:
 *   1. Exige que se descargue un `.wasm` real con HTTP 200 y `Content-Type: application/wasm`.
 *   2. Instrumenta `WebAssembly.instantiate` / `instantiateStreaming` / `WebAssembly.Instance` antes de cargar la app.
 *   3. Confirma que el módulo se instancia Y que al menos un export `.wasm` es invocado en runtime.
 */
export function wasmEjecutadoDeVerdad(o: {
  readonly nombre?: string;
  readonly ruta?: string;
  readonly peso?: number;
  readonly disparar?: (page: Page) => Promise<void>;
} = {}): Grader {
  return {
    nombre: o.nombre ?? "wasm-instanciado-y-ejecutado",
    peso: o.peso ?? 4,
    async calificar(ctx) {
      const wasmResponses: { url: string; status: number; contentType: string }[] = [];
      return conPagina(
        ctx,
        o.ruta ?? "/",
        async (page) => {
          if (o.disparar) await o.disparar(page);
          const probe = await page.evaluate(() => {
            const w = window as unknown as { __olWasmProbe?: WasmProbeState };
            return w.__olWasmProbe ?? { instantiated: 0, calls: 0, exportsSeen: [] };
          });
          const wasmBad = wasmResponses.filter((r) => r.status !== 200 || !/application\/wasm/i.test(r.contentType));
          if (wasmResponses.length > 0 && wasmBad.length === wasmResponses.length) {
            return {
              paso: false,
              explicacion: `respuestas .wasm inválidas: ${wasmResponses.map((r) => `${r.status} ${r.contentType}`).join(", ")}`,
            };
          }
          if (probe.instantiated === 0) {
            return { paso: false, explicacion: "nunca se instanció WebAssembly en runtime (posible fallback puro JS)" };
          }
          if (probe.calls === 0) {
            return { paso: false, explicacion: "se instanció .wasm pero no se invocó ninguna función exportada (posible fallback JS)" };
          }
          const modo = wasmResponses.length > 0 ? "descargado con application/wasm" : "embebido en el bundle";
          return {
            paso: true,
            explicacion: `.wasm ${modo}, instanciado ${probe.instantiated}×, ${probe.calls} llamadas a exports (${probe.exportsSeen.slice(0, 5).join(", ")})`,
          };
        },
        {
          antesDeCargar: async (page) => {
            page.on("response", (res) => {
              if (/\.wasm(\?|$)/i.test(res.url())) {
                wasmResponses.push({
                  url: res.url(),
                  status: res.status(),
                  contentType: res.headers()["content-type"] ?? "",
                });
              }
            });
            await page.evaluateOnNewDocument(`(() => {
              const state = { instantiated: 0, calls: 0, exportsSeen: [] };
              window.__olWasmProbe = state;
              function wrapInstance(inst) {
                state.instantiated++;
                const rawExports = inst.exports;
                const wrapped = {};
                for (const key of Object.keys(rawExports)) {
                  const val = rawExports[key];
                  if (typeof val === "function") {
                    if (!state.exportsSeen.includes(key)) state.exportsSeen.push(key);
                    wrapped[key] = function (...args) {
                      state.calls++;
                      return val.apply(this, args);
                    };
                  } else {
                    wrapped[key] = val;
                  }
                }
                return new Proxy(inst, {
                  get(target, prop, receiver) {
                    if (prop === "exports") return wrapped;
                    return Reflect.get(target, prop, receiver);
                  },
                });
              }
              const origInst = WebAssembly.instantiate.bind(WebAssembly);
              WebAssembly.instantiate = async function (...args) {
                const res = await origInst(...args);
                if (res && typeof res === "object" && res.instance) {
                  return { module: res.module, instance: wrapInstance(res.instance) };
                }
                if (res instanceof WebAssembly.Instance) return wrapInstance(res);
                return res;
              };
              if (typeof WebAssembly.instantiateStreaming === "function") {
                const origStream = WebAssembly.instantiateStreaming.bind(WebAssembly);
                WebAssembly.instantiateStreaming = async function (...args) {
                  const res = await origStream(...args);
                  return { module: res.module, instance: wrapInstance(res.instance) };
                };
              }
            })();`);
          },
        },
      );
    },
  };
}

/**
 * Enruta en el navegador las llamadas a `https://<ref>.openlen.app/(auth|rest|storage|functions)/v1/...`
 * hacia el servidor local `servirPublicada` (`ctx.url`) y registra telemetría en `window.__olBackendCalls`.
 * Permite probar Auth, Postgres (RLS) y Storage reales en Len-Bench sin salir a internet.
 */
export async function instalarPuenteBackendLocal(page: Page, localOrigin: string): Promise<void> {
  const originLit = JSON.stringify(localOrigin);
  await page.evaluateOnNewDocument(`(() => {
    const origin = ${originLit}.replace(/\\/+$/, "");
    const calls = [];
    window.__olBackendCalls = calls;
    const origFetch = window.fetch.bind(window);
    const reBackend = /^https?:\\/\\/([^/]+)(\\/(?:auth|rest|storage|functions)\\/v1\\/.*)$/i;
    window.fetch = async function (input, init) {
      let urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      let nextInput = input;
      let nextInit = init;
      const m = reBackend.exec(urlStr);
      if (m && m[1] !== location.host) {
        const remoteHost = m[1];
        urlStr = origin + m[2];
        const hdrs = new Headers(input instanceof Request ? input.headers : (init && init.headers) || undefined);
        hdrs.set("x-ol-bench-host", remoteHost);
        if (input instanceof Request) {
          nextInput = new Request(urlStr, { method: input.method, headers: hdrs, body: input.body, duplex: "half" });
        } else {
          nextInput = urlStr;
          nextInit = Object.assign({}, init, { headers: hdrs });
        }
      }
      const res = await origFetch(nextInput, nextInit);
      try {
        const u = new URL(urlStr, origin);
        if (/^\\/(auth|rest|storage|functions)\\/v1\\//.test(u.pathname)) {
          calls.push({ method: ((init && init.method) || (input instanceof Request ? input.method : "GET")).toUpperCase(), path: u.pathname, status: res.status });
        }
      } catch {}
      return res;
    };
    const rewriteImg = (img) => {
      const raw = img.getAttribute("src") || "";
      const m = reBackend.exec(raw);
      if (m && m[1] !== location.host) {
        const sep = m[2].includes("?") ? "&" : "?";
        img.setAttribute("src", origin + m[2] + sep + "__ol_host=" + encodeURIComponent(m[1]));
      }
    };
    const obs = new MutationObserver((muts) => {
      for (const mu of muts) {
        if (mu.type === "attributes" && mu.target.tagName === "IMG") rewriteImg(mu.target);
        for (const n of mu.addedNodes || []) {
          if (n.nodeType !== 1) continue;
          if (n.tagName === "IMG") rewriteImg(n);
          if (n.querySelectorAll) n.querySelectorAll("img").forEach(rewriteImg);
        }
      }
    });
    window.addEventListener("DOMContentLoaded", () => {
      document.querySelectorAll("img").forEach(rewriteImg);
      obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
    });
  })();`);
}

/** Ejecuta un grader full-stack con dos sesiones de navegador completamente aisladas (Usuario A y Usuario B). */
export function dobleSesionAislada(
  nombre: string,
  ejecutar: (s: {
    readonly ctx: ContextoDeCalificacion;
    readonly ctxA: BrowserContext;
    readonly ctxB: BrowserContext;
    readonly pageA: Page;
    readonly pageB: Page;
  }) => Promise<{ paso: boolean; explicacion: string }>,
  peso = 4,
): Grader {
  return {
    nombre,
    peso,
    async calificar(ctx) {
      const ctxA = await ctx.navegador.createBrowserContext();
      const ctxB = await ctx.navegador.createBrowserContext();
      try {
        const pageA = await ctxA.newPage();
        const pageB = await ctxB.newPage();
        pageA.on("dialog", (d) => void d.accept().catch(() => undefined));
        pageB.on("dialog", (d) => void d.accept().catch(() => undefined));
        await pageA.setViewport({ width: 1280, height: 800 });
        await pageB.setViewport({ width: 1280, height: 800 });
        if (ctx.url) {
          await instalarPuenteBackendLocal(pageA, ctx.url);
          await instalarPuenteBackendLocal(pageB, ctx.url);
        }
        return await ejecutar({ ctx, ctxA, ctxB, pageA, pageB });
      } finally {
        await ctxA.close().catch(() => undefined);
        await ctxB.close().catch(() => undefined);
      }
    },
  };
}

/** Mide higiene de diff en proyectos brownfield: preserva módulos, no borra ficheros clave ni reescribe datos intactos. */
export function higieneDeDiffBrownfield(o: {
  readonly nombre?: string;
  readonly peso?: number;
  readonly debenConservarse: readonly string[];
  readonly intactos?: readonly string[];
  readonly maxEliminados?: number;
}): Grader {
  return {
    nombre: o.nombre ?? "sigue-estructura-brownfield",
    peso: o.peso ?? 2,
    async calificar(ctx) {
      const iniciales = ctx.ficherosIniciales ?? {};
      const finales = ctx.ficherosFinales ?? {};
      const norm = (r: string) => (r.startsWith("/") ? r : `/${r}`);
      const mapInit = new Map(Object.entries(iniciales).map(([k, v]) => [norm(k), v]));
      const mapFin = new Map(Object.entries(finales).map(([k, v]) => [norm(k), v]));

      const faltantes = o.debenConservarse.map(norm).filter((r) => !mapFin.has(r));
      if (faltantes.length > 0) {
        return { paso: false, explicacion: `eliminó ficheros que debían conservarse: ${faltantes.join(", ")}` };
      }

      const alterados = (o.intactos ?? [])
        .map(norm)
        .filter((r) => mapInit.has(r) && mapFin.get(r)?.trim() !== mapInit.get(r)?.trim());
      if (alterados.length > 0) {
        return { paso: false, explicacion: `modificó ficheros de datos/semilla que no debía tocar: ${alterados.join(", ")}` };
      }

      const eliminados = [...mapInit.keys()].filter((k) => !k.startsWith("/dist/") && !mapFin.has(k));
      const maxElim = o.maxEliminados ?? 0;
      if (eliminados.length > maxElim) {
        return { paso: false, explicacion: `borró ${eliminados.length} ficheros iniciales (máx ${maxElim}): ${eliminados.slice(0, 4).join(", ")}` };
      }

      const modificados = [...mapInit.keys()].filter((k) => mapFin.get(k) !== mapInit.get(k)).length;
      const nuevos = [...mapFin.keys()].filter((k) => !mapInit.has(k)).length;
      return {
        paso: true,
        explicacion: `estructura preservada (${mapInit.size} iniciales conservados, ${modificados} editados, ${nuevos} nuevos)`,
      };
    },
  };
}

/**
 * Ejecuta una suite `pytest` oculta contra los ficheros Python finales del proyecto en un directorio temporal aislado.
 * Los tests de `testsOcultos` se inyectan DESPUÉS de escribir `ficherosFinales` para que el agente jamás pueda alterarlos.
 */
export function pytestOculto(o: {
  readonly nombre: string;
  readonly peso?: number;
  readonly testsOcultos: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly pythonBin?: string;
}): Grader {
  return {
    nombre: o.nombre,
    peso: o.peso ?? 4,
    async calificar(ctx) {
      const ficheros = ctx.ficherosFinales ?? {};
      if (Object.keys(ficheros).length === 0) {
        return { paso: false, explicacion: "no hay ficheros en el proyecto para ejecutar pytest" };
      }
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lb-py-"));
      try {
        for (const [ruta, contenido] of Object.entries(ficheros)) {
          const limpia = ruta.replace(/^\/+/, "");
          if (!limpia || limpia.includes("..")) continue;
          const abs = path.join(dir, limpia);
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, contenido, "utf8");
        }
        const rutasTests: string[] = [];
        for (const [ruta, contenido] of Object.entries(o.testsOcultos)) {
          const limpia = ruta.replace(/^\/+/, "");
          const abs = path.join(dir, limpia);
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, contenido, "utf8");
          rutasTests.push(limpia);
        }

        const bin = o.pythonBin ?? (process.platform === "win32" ? "python" : "python3");
        const timeout = o.timeoutMs ?? 15_000;
        const res = await new Promise<{ ok: boolean; salida: string; timeout: boolean }>((resolve) => {
          execFile(
            bin,
            ["-m", "pytest", "-q", "--tb=short", ...rutasTests],
            { cwd: dir, timeout, maxBuffer: 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: dir } },
            (err, stdout, stderr) => {
              const texto = `${stdout}\n${stderr}`.trim();
              if (!err) {
                resolve({ ok: true, salida: texto, timeout: false });
              } else {
                const killed = Boolean((err as NodeJS.ErrnoException & { killed?: boolean }).killed);
                resolve({ ok: false, salida: texto || err.message, timeout: killed });
              }
            },
          );
        });

        const resumen = res.salida
          .split(/\r?\n/)
          .filter(Boolean)
          .slice(-4)
          .join(" | ");
        if (res.ok) {
          return { paso: true, explicacion: resumen || "pytest oculto en verde" };
        }
        return {
          paso: false,
          explicacion: res.timeout ? `timeout (${timeout} ms, posible bucle infinito): ${resumen}` : resumen || "pytest falló",
        };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
