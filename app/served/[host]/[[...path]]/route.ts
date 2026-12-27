import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { contentTypeFor as folderContentType, isPublishableFolderPath } from "@/lib/agent/ficheros/folder";
import {
  abResponseHeaders,
  evaluateAbManifest,
  isBlockedInternalAbPath,
  isInternalAbFile,
  releaseAbManifests,
  resolveVariantBFile,
  type AbServeDecision,
} from "@/lib/ab/serve";
import { lookupDomain } from "@/lib/custom-domains";
import { NOT_FOUND_HTML } from "@/lib/publish/not-found-page";
import { PAGE_PERMISSIONS_POLICY } from "@/lib/publish/permissions-policy";

// ─────────────────────────────────────────────────────────────────────────────
// Custom-domain HTML server (`/served/...`).
//
// Caddy receives a request like `https://landing.miempresa.com/about`,
// rewrites it to `/served/landing.miempresa.com/about`, and proxies here.
// This handler:
//
//   1. Looks up the host in `customDomains` (must be verified).
//   2. Resolves it to a project + subdomain.
//   3. Serves the static file from /var/www/openlen/<sub>/current/<path>
//      (for /assets/*, first what publishing baked in /var/www/openlen/<sub>/assets/)
//
// The path prefix is `/served/` (not `/_custom/`) because Next.js App Router
// excludes any folder starting with `_` from the route tree — that
// convention is intentional, so we use a regular segment with a name
// unlikely to collide with a user route. Any unauthenticated probe to
// /served/<random> falls through to a 404 via lookupDomain returning null.
//
// Form submissions (POST /api/f/<sub>) and analytics beacons (POST /c/<id>)
// are NOT rewritten by Caddy — they hit the regular Next routes directly,
// so this handler only sees GET/HEAD for static page content.
//
// The architecture invariant says "no Node hop on published pages", which
// we preserve for *.openlen.com (Caddy serves directly from disk for the
// wildcard). Custom domains accept one Node hop in exchange for not having
// to dynamically rewrite the Caddy config every time a domain is added —
// the tradeoff is documented and revisitable when traffic justifies it.
// ─────────────────────────────────────────────────────────────────────────────

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PUBLISH_ROOT = process.env.PUBLISH_ROOT?.trim() || "/var/www/openlen";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
};

const HTML_CACHE =
  "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400";
const ASSET_CACHE = "public, max-age=2592000, immutable";
/** LA CARPETA (pieza 9 de Len 2.5): ficheros de nombre fijo, como `public/` en
 *  Vercel — se revalidan siempre, o un `js/app.js` nuevo no llegaría y un
 *  `sw.js` viejo dejaría a los visitantes en la versión de antes. Es lo mismo
 *  que pone Caddy en `*.openlen.app` (`@carpeta`). */
const FOLDER_CACHE = "public, max-age=0, must-revalidate";

const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": PAGE_PERMISSIONS_POLICY,
};

function contentTypeFor(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

function cacheControlFor(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".html" || ext === ".htm" || ext === "") return HTML_CACHE;
  return ASSET_CACHE;
}

/** Reject paths that try to escape the subdomain root via `..`, null bytes,
 *  or any character that wouldn't appear in a legitimate static asset path. */
function isPathSafe(parts: string[]): boolean {
  for (const p of parts) {
    if (!p) continue;
    if (p === "." || p === "..") return false;
    if (p.includes("\0")) return false;
    if (p.includes("/") || p.includes("\\")) return false;
    if (p.length > 200) return false;
  }
  return true;
}

interface ResolvedFile {
  absolutePath: string;
  contentType: string;
  cacheControl: string;
}

/** Segments that stand in for the live release. Normally `current` is a
 *  symlink to `releases/<sha>` and resolves on its own. Where symlinks need
 *  privileges (Windows dev), publishToDir falls back to writing the sha into
 *  `current` as a regular FILE — read it so local dev serves the release
 *  instead of 404ing on a path that isn't a directory. */
async function currentSegments(subDir: string): Promise<string[]> {
  try {
    const s = await stat(path.join(subDir, "current"));
    if (s.isDirectory()) return ["current"];
    const sha = (await readFile(path.join(subDir, "current"), "utf8")).trim();
    // Our own file, but it composes a path — keep it to a bare hex token.
    if (!/^[a-f0-9]{6,64}$/i.test(sha)) return ["current"];
    return ["releases", sha];
  } catch {
    return ["current"];
  }
}

/** Mirror the nginx wildcard root layout: requests to / return index.html,
 *  `shared` paths under /assets/ resolve to the shared assets dir (sibling of
 *  `current/`), and everything else lives under the current release. */
function resolveFile(
  subdomain: string,
  pathParts: string[],
  releaseSegments: string[],
  shared: boolean,
): ResolvedFile | null {
  if (!isPathSafe(pathParts)) return null;
  const subDir = path.join(PUBLISH_ROOT, subdomain);

  // /assets/<file> — published-asset cache (Unsplash hotlinks, LocalFs
  // uploads). Lives in <sub>/assets/, shared across releases.
  if (shared) {
    const filename = pathParts.slice(1).join("/");
    const absolutePath = path.join(subDir, "assets", filename);
    return {
      absolutePath,
      contentType: contentTypeFor(filename),
      cacheControl: ASSET_CACHE,
    };
  }

  // Empty path or trailing-slash directory → index.html in current release.
  if (pathParts.length === 0 || pathParts[pathParts.length - 1] === "") {
    const indexParts =
      pathParts.length === 0 ? ["index.html"] : [...pathParts, "index.html"];
    const absolutePath = path.join(subDir, ...releaseSegments, ...indexParts);
    return {
      absolutePath,
      contentType: "text/html; charset=utf-8",
      cacheControl: HTML_CACHE,
    };
  }

  // Specific file under the current release.
  const absolutePath = path.join(subDir, ...releaseSegments, ...pathParts);
  // Un fichero de la carpeta: su tipo y sin caché inmutable.
  const ruta = `/${pathParts.join("/")}`;
  if (isPublishableFolderPath(ruta)) {
    return { absolutePath, contentType: folderContentType(ruta), cacheControl: FOLDER_CACHE };
  }
  return {
    absolutePath,
    contentType: contentTypeFor(absolutePath),
    cacheControl: cacheControlFor(absolutePath),
  };
}

let publishRootReal: Promise<string> | null = null;

/** True when `p` is inside the publish root, whether that root is written with or without a symlink in
 *  it (a release directory is resolved with `realpath`, the root as configured need not be). */
async function isInsidePublishRoot(p: string): Promise<boolean> {
  const norm = path.normalize(p);
  if (norm.startsWith(path.normalize(PUBLISH_ROOT) + path.sep)) return true;
  publishRootReal ??= realpath(PUBLISH_ROOT).catch(() => PUBLISH_ROOT);
  return norm.startsWith(path.normalize(await publishRootReal) + path.sep);
}

/** Whether the visitor came over https. Behind Caddy, Node sees plain http on every request, so the
 *  protocol of `req.url` says nothing: Caddy's X-Forwarded-Proto (the first value) does; without it,
 *  the scheme the site is configured with (`NEXT_PUBLIC_SITE_URL`, https in production), and last
 *  the URL's own (local dev). */
function isSecureRequest(req: Request, reqUrl: URL): boolean {
  const forwarded = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded) return forwarded === "https";
  if ((process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().toLowerCase().startsWith("https://")) return true;
  return reqUrl.protocol === "https:";
}

/** El Host de la petición, sin puerto y en minúsculas. */
function hostDeLaPeticion(req: Request): string {
  return (req.headers.get("host") ?? "").trim().toLowerCase().replace(/:\d+$/, "");
}

async function serve(
  req: Request,
  params: { host: string; path?: string[] },
  includeBody: boolean,
): Promise<Response> {
  const host = params.host.toLowerCase();
  // 🔴 SÓLO EN SU PROPIO HOST (2026-10-04). Caddy reescribe la RUTA de
  // `landing.miempresa.com/about` a `/served/landing.miempresa.com/about` y
  // deja el Host como estaba. Pero esta ruta existe también en openlen.com (el
  // bloque apex lo manda todo a Next y el middleware no la toca), así que
  // `https://openlen.com/served/<dominio>/` servía la página publicada en el
  // origen de la APP: su JavaScript corría como openlen.com, con la sesión de
  // quien abriera el enlace. Lo encontró el revisor de publicación al abrir la
  // entrada a lo pegado; existía desde que hay dominios propios (bastaba con
  // pedirle el script a Len). Si el Host no es el dominio, no existe.
  if (hostDeLaPeticion(req) !== host) return notFound(includeBody);
  const found = await lookupDomain(host);
  if (!found || !found.verified || !found.subdomain) {
    return notFound(includeBody);
  }

  const pathParts = params.path ?? [];
  const urlPath = pathParts.length === 0 ? "/" : `/${pathParts.join("/")}`;
  if (isBlockedInternalAbPath(urlPath)) return notFound(includeBody);

  const subDir = path.join(PUBLISH_ROOT, found.subdomain);
  const releaseSegments = await currentSegments(subDir);
  const releaseDir = path.join(subDir, ...releaseSegments);
  // The project's own /assets/ is in the release, like any other folder of it (@own_assets in the Caddyfile).
  const shared =
    pathParts[0] === "assets" &&
    isPathSafe(pathParts) &&
    (await stat(path.join(subDir, ...pathParts)).then((s) => s.isFile(), () => false));
  const resolved = resolveFile(found.subdomain, pathParts, releaseSegments, shared);
  if (!resolved) return notFound(includeBody);

  // Containment check — never let a constructed path escape the publish root.
  const rootNorm = path.normalize(PUBLISH_ROOT) + path.sep;
  let absNorm = path.normalize(resolved.absolutePath);
  if (!absNorm.startsWith(rootNorm)) return notFound(includeBody);

  // Edge A/B testing fallback for custom domains served through Next.js.
  let abDecision: AbServeDecision | null = null;
  let servedFromBTree = false;
  // The release directory the request is served from, once it is resolved (below).
  let releaseReal = releaseDir;
  if (!shared) {
    // ONE release per request. `current` is swapped in one move by a publish, so the manifest, Variant
    // B's files AND control's file are all read from the directory `current` named at this moment
    // (resolved once, cached per release) — never through `current` again, which a publish may have
    // pointed at the next release by the time the file is read.
    const { manifest, dir: abDir } = await releaseAbManifests.get(releaseDir);
    const releaseNorm = path.normalize(releaseDir);
    if (
      abDir !== releaseNorm &&
      (absNorm === releaseNorm || absNorm.startsWith(releaseNorm + path.sep)) &&
      (await isInsidePublishRoot(abDir))
    ) {
      absNorm = path.join(abDir, path.relative(releaseNorm, absNorm));
      releaseReal = abDir;
    }
    if (manifest) {
      const reqUrl = new URL(req.url);
      const clientIp =
        req.headers.get("cf-connecting-ip")?.split(",")[0]?.trim() ||
        req.headers.get("x-real-ip")?.split(",")[0]?.trim() ||
        "unknown";
      const d = evaluateAbManifest(manifest, {
        urlPath,
        searchParams: reqUrl.searchParams,
        cookieHeader: req.headers.get("cookie"),
        userAgent: req.headers.get("user-agent"),
        acceptLanguage: req.headers.get("accept-language"),
        clientIp,
        secureCookie: isSecureRequest(req, reqUrl),
      });
      if (d) {
        if (d.variantBPath) {
          const bFile = await resolveVariantBFile(abDir, d.variantBPath, d.isPageRoute);
          if (bFile && (await isInsidePublishRoot(bFile))) {
            absNorm = bFile;
            servedFromBTree = true;
            abDecision = d;
          } else {
            // B did not ship this page or file: control's. A decided FILE is no-store all the same
            // (control's bytes are as unshareable as B's), so the decision stays.
            abDecision = { ...d, variant: "a", variantBPath: null };
          }
        } else {
          abDecision = d;
        }
      }
    }
  }

  // Second lock on the experiment's files, on the RESOLVED file (symlinks and case-folding
  // included): a visitor's request never reads <release>/openlen/ab.json or anything under
  // <release>/openlen/ab/. Variant B's own tree is read through the A/B routing above.
  if (!servedFromBTree) {
    const [realFile, realRelease] = await Promise.all([
      realpath(absNorm).catch(() => absNorm),
      releaseReal !== releaseDir ? releaseReal : realpath(releaseDir).catch(() => releaseDir),
    ]);
    if (isInternalAbFile(realRelease, realFile)) return notFound(includeBody);
  }

  let body: ArrayBuffer | null = null;
  let size: number;
  let validators: { readonly etag: string; readonly lastModified: string } | null = null;
  try {
    const s = await stat(absNorm);
    if (!s.isFile()) return notFound(includeBody);
    size = s.size;
    // VALIDATORS, as Caddy's file_server gives them on *.openlen.app (the file's time and size): a custom
    // domain has no Cloudflare in front, and a folder file revalidates on every visit — without them every
    // visit downloaded the whole folder again. Never on a file an A/B decision serves: it is no-store and
    // never revalidated (lib/ab/serve.ts).
    if (!abDecision) {
      validators = { etag: `W/"${Math.floor(s.mtimeMs).toString(36)}-${s.size.toString(36)}"`, lastModified: s.mtime.toUTCString() };
      if (notModified(req, validators.etag, s.mtime)) {
        return new Response(null, {
          status: 304,
          headers: { ETag: validators.etag, "Last-Modified": validators.lastModified, "Cache-Control": resolved.cacheControl, ...SECURITY_HEADERS },
        });
      }
    }
    if (includeBody) {
      const buf = await readFile(absNorm);
      // Slice into a standalone ArrayBuffer — node's `Buffer` shares a pool
      // ArrayBuffer with other allocations, and the Response constructor in
      // newer @types/node typings rejects Uint8Array<ArrayBufferLike>.
      const ab = new ArrayBuffer(buf.byteLength);
      new Uint8Array(ab).set(buf);
      body = ab;
    }
  } catch {
    return notFound(includeBody);
  }

  const headers: Record<string, string> = {
    "Content-Type": resolved.contentType,
    "Content-Length": String(size),
    "Cache-Control": resolved.cacheControl,
    ...(validators ? { ETag: validators.etag, "Last-Modified": validators.lastModified } : {}),
    ...SECURITY_HEADERS,
    ...(abDecision ? abResponseHeaders(abDecision, size) : {}),
  };

  return new Response(includeBody ? body : null, { status: 200, headers });
}

/** RFC 9110 §13.1: `If-None-Match` decides when it comes (weak comparison, as a GET allows); otherwise
 *  `If-Modified-Since`, to the second the `Last-Modified` header carries. */
function notModified(req: Request, etag: string, mtime: Date): boolean {
  const ifNoneMatch = req.headers.get("if-none-match");
  if (ifNoneMatch !== null) {
    const opaque = (tag: string) => tag.trim().replace(/^W\//, "");
    return ifNoneMatch.split(",").some((tag) => tag.trim() === "*" || opaque(tag) === opaque(etag));
  }
  const ifModifiedSince = req.headers.get("if-modified-since");
  if (ifModifiedSince === null) return false;
  const since = Date.parse(ifModifiedSince);
  return Number.isFinite(since) && Math.floor(mtime.getTime() / 1000) * 1000 <= since;
}

// The branded dead-link page (same HTML Caddy serves for dead *.openlen.com
// subdomains via handle_errors). Body omitted on HEAD per spec.
function notFound(includeBody: boolean): Response {
  return new Response(includeBody ? NOT_FOUND_HTML : null, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ host: string; path?: string[] }> },
): Promise<Response> {
  return serve(req, await params, true);
}

export async function HEAD(
  req: Request,
  { params }: { params: Promise<{ host: string; path?: string[] }> },
): Promise<Response> {
  return serve(req, await params, false);
}
