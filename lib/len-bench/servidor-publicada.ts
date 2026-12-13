// lib/len-bench/servidor-publicada.ts — la publicada, servida como en producción.
//
// Copia del bloque `*.openlen.app` de infra/caddy/Caddyfile, en lo que un
// visitante puede tocar:
//   · los prefijos con `handle` propio van a Next (formularios, chat,
//     analítica…), CON el Host de la publicada, como hace reverse_proxy;
//   · `/assets/*` sale de `<sub>/assets`;
//   · todo lo demás es `try_files {path} {path}/index.html /index.html` sobre
//     `<sub>/current` — y por eso un enlace roto devuelve la HOME (memoria
//     `caddy-broken-links-serve-home`). Los graders lo saben.
//
// ⚠️ `/uploads/*` NO es un proxy en Caddy: es `file_server` sobre
// /var/openlen/uploads. Aquí va a Next porque, sin R2, el almacenamiento local
// escribe en ./public/uploads (lib/storage/index.ts) y quien sirve esa carpeta
// en local es Next. Mismo fichero, otro camino.
//
// lib/publish/flight-check.ts tiene otro servidor de releases, pero sólo sirve
// la home y `/assets/` para Lighthouse: sin try_files ni proxy no vale aquí.
//
// Si el Caddyfile gana o pierde un `handle`, esta lista se queda atrás, pero
// no en silencio: servidor-publicada.test.ts lee el bloque del Caddyfile y se
// pone rojo. Al tocar el Caddyfile, tocar esto.

import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

export const PREFIJOS_A_NEXT: readonly string[] = [
  "/c/", "/api/f/", "/api/lienzo/", "/api/m/", "/api/cm/", "/api/bk/", "/api/b/", "/api/chat/", "/uploads/",
  // El backend de las páginas (lib/backend): la API de Supabase.
  "/rest/v1/", "/auth/v1/",
  // Su Storage (carril D): en el host de la página Next contesta 404, como en producción.
  "/storage/v1/",
  // Su Realtime (carril D): en producción va a su servicio (:4100), que en el host de la
  // página contesta 404 como aquí Next; supabase-js lo llama por la URL del proyecto.
  "/realtime/v1/",
  // Sus Edge Functions (lib/functions) y la IA de las apps (lib/app-ai): las atiende Next.
  "/functions/v1/", "/ai/v1/",
  // El correo de los proyectos (lib/project-email): el API de Resend que llaman sus Edge
  // Functions con la llave secreta del proyecto. Lo atiende Next, como en producción.
  "/email/v1/",
];

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json",
  ".webp": "image/webp", ".avif": "image/avif", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff",
  ".xml": "application/xml", ".txt": "text/plain",
  // LOS FUENTES DE UNA APP se publican COMPILADOS en su misma ruta, y un
  // `<script type="module">` exige un tipo de JavaScript: como el `@fuentes`
  // del Caddyfile. Sin esto la app de un caso salía en blanco (MIME vacío).
  ".mjs": "text/javascript", ".jsx": "text/javascript; charset=utf-8", ".tsx": "text/javascript; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8", ".webmanifest": "application/manifest+json", ".md": "text/markdown; charset=utf-8",
  ".wasm": "application/wasm",
};

async function existeFichero(p: string): Promise<boolean> {
  return fs.stat(p).then((s) => s.isFile(), () => false);
}

/**
 * La carpeta de la release viva. En la caja `current` es un enlace a
 * `releases/<sha>`; en Windows sin modo desarrollador `publishToDir` no puede
 * crear el enlace (EPERM) y deja un FICHERO con el sha dentro
 * (lib/publish/filesystem.ts). Medido en esta máquina el 2026-09-23: da EPERM.
 * Sin esto, `/` servía ese fichero y la «home» publicada era el sha.
 */
async function dirDeLaRelease(subDir: string): Promise<string> {
  const current = path.join(subDir, "current");
  if (await existeFichero(current)) {
    return path.join(subDir, "releases", (await fs.readFile(current, "utf8")).trim());
  }
  return current;
}

export async function servirPublicada(o: {
  readonly raiz: string;
  readonly sub: string;
  readonly next: string;
  readonly hostPublicado: string;
}): Promise<{ url: string; cerrar(): Promise<void> }> {
  const subDir = path.join(o.raiz, o.sub);
  const assets = path.join(subDir, "assets");

  const servidor = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://lb.local");
      const ruta = decodeURIComponent(url.pathname);
      if (PREFIJOS_A_NEXT.some((p) => ruta.startsWith(p))) {
        const destino = new URL(req.url ?? "/", o.next);
        // Si el puente local de pruebas preservó el host del backend (`<ref>.openlen.app`),
        // lo reenvía como Host (necesario para /storage/v1/ y fiel a producción).
        const qHost = destino.searchParams.get("__ol_host");
        if (qHost) destino.searchParams.delete("__ol_host");
        const rawBenchHost = (typeof req.headers["x-ol-bench-host"] === "string" ? req.headers["x-ol-bench-host"] : qHost) ?? "";
        const targetHost = /^[a-z0-9.-]+$/i.test(rawBenchHost) ? rawBenchHost : o.hostPublicado;
        // El `Origin` y el `Referer` de la propia publicada son los de su host, como en
        // producción. Sin esto Chromium mandaba 127.0.0.1 y un GET sin Origin caía en `draft`.
        const localPrefix = `http://${req.headers.host}`;
        const origen = req.headers.origin === localPrefix ? { origin: `https://${o.hostPublicado}` } : {};
        const referer =
          typeof req.headers.referer === "string" && req.headers.referer.startsWith(localPrefix)
            ? { referer: `https://${o.hostPublicado}${req.headers.referer.slice(localPrefix.length)}` }
            : {};
        const headersOut: Record<string, string | string[] | undefined> = {
          ...req.headers,
          ...origen,
          ...referer,
          host: targetHost,
          "x-forwarded-host": targetHost,
        };
        delete headersOut["x-ol-bench-host"];
        const prox = http.request(destino, { method: req.method, headers: headersOut }, (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        });
        prox.on("error", (e) => res.writeHead(502).end(`proxy: ${e.message}`));
        req.pipe(prox);
        return;
      }
      let fichero: string | null = null;
      if (ruta.startsWith("/assets/")) {
        const rel = ruta.slice("/assets/".length).replace(/^\/+/, "");
        const segmentos = rel.split("/");
        if (rel.length > 0 && segmentos.every((s) => /^[A-Za-z0-9._-]+$/.test(s) && s !== "." && s !== "..")) {
          const candidato = path.join(assets, ...segmentos);
          if (await existeFichero(candidato)) {
            fichero = candidato;
          } else {
            const actual = await dirDeLaRelease(subDir);
            const enRelease = path.join(actual, "assets", ...segmentos);
            if (await existeFichero(enRelease)) fichero = enRelease;
          }
        }
      } else {
        const limpia = path.normalize(ruta).replace(/^([/\\])+/, "");
        if (limpia.includes("..")) {
          res.writeHead(400).end();
          return;
        }
        // Por petición y no al arrancar: si el encargo vuelve a publicar, la
        // release viva cambia y el servidor tiene que ver la nueva.
        const actual = await dirDeLaRelease(subDir);
        for (const c of [path.join(actual, limpia), path.join(actual, limpia, "index.html"), path.join(actual, "index.html")]) {
          if (await existeFichero(c)) {
            fichero = c;
            break;
          }
        }
      }
      if (!fichero || !(await existeFichero(fichero))) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": MIME[path.extname(fichero).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-store" });
      res.end(await fs.readFile(fichero));
    })().catch((e: unknown) => res.writeHead(500).end(String(e)));
  });

  await new Promise<void>((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(0, "127.0.0.1", resolve);
  });
  const a = servidor.address();
  if (a === null || typeof a === "string") throw new Error("el servidor de la publicada no consiguió puerto");
  return {
    url: `http://127.0.0.1:${a.port}`,
    // `close()` a secas espera a que el cliente suelte sus conexiones, y
    // Chromium deja la suya viva tras enviar un formulario: se cortan todas.
    cerrar: () =>
      new Promise<void>((r) => {
        servidor.close(() => r());
        servidor.closeAllConnections();
      }),
  };
}
