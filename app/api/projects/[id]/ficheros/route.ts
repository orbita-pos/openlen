// Los ficheros del proyecto, para el explorador de la lente «Código». El GET, sólo lectura;
// el PUT guarda lo editado a mano (la #18, abajo); POST, PATCH y DELETE crean,
// renombran y borran, como el explorador de VS Code (`operar-a-mano.ts`).
//
// Es el MISMO árbol que ve Len en su terminal (F1 y F5 de plans/len-agente-2026):
// sale de `cargarFicherosDeLaTerminal` (páginas, `/supabase`, la memoria —LEN.md—,
// `/ajustes`) y de `soloLecturaDeLaTerminal` (`/.openlen`: resultados, bandeja,
// catálogo y versiones), así que el dueño y Len ven lo mismo, sin una
// segunda lista que se desfase. Fuera `/AGENTS.md` y `/.openlen/docs`: son el
// manual de la plataforma, no ficheros del proyecto del dueño.
//
//   GET                  → { ficheros: [{ ruta, contenido }], perezosos: [ruta] }
//   GET ?ruta=/.openlen/… → { ruta, contenido }   (los de sólo lectura se calculan al pedirlos)
//
// 401 sin sesión, 404 si no puedes abrir el proyecto — el mismo par que las
// demás rutas de proyecto. Lo ven el dueño y sus miembros; escriben el dueño y
// los editores (lib/projects/acceso.ts), y se guarda siempre con el id del dueño.

import { auth } from "@/auth";
import { exigirAcceso, type AccesoAlProyecto, type Permiso } from "@/lib/projects/acceso";
import { realDeps, type AgentSession } from "@/lib/agent/tools";
import { cargarFicherosDeLaTerminal } from "@/lib/agent/herramientas-de-ficheros";
import { soloLecturaDeLaTerminal } from "@/lib/agent/terminal/solo-lectura";
import { esDeLaPlataforma } from "@/lib/agent/ficheros/manual";
import { contentTypeFor } from "@/lib/agent/ficheros/folder";
import { parsePointer } from "@/lib/files/blob-pointer";
import { guardarAMano } from "@/lib/agent/terminal/editar-a-mano";
import { operarAMano, type ResultadoAMano } from "@/lib/agent/terminal/operar-a-mano";
import { conAutorDeLaPeticion, quienDeLaSesion } from "@/lib/projects/autor-del-cambio";
import { computeBuildFreshness, type BuildFreshness } from "@/lib/projects/build-freshness";
import { listProjectFileTimestamps } from "@/lib/backend/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const acceso = await accesoDe(id, "ver");
  if (acceso instanceof Response) return acceso;

  // La sesión de un turno que no existe: sólo hace falta para leer, como las herramientas.
  const sesion: AgentSession = {
    projectId: id,
    userId: acceso.duenoId,
    // La memoria PERSONAL que ve la lente es la de quien mira, no la del dueño.
    ...(acceso.quien !== acceso.duenoId ? { personId: acceso.quien } : {}),
    page: null,
    ownerEmail: null,
    imageEditsThisTurn: 0,
    photoSearchesThisTurn: 0,
    busquedasVaciasSeguidas: 0,
  };
  // Un miembro no ve `/.openlen/resultados` ni `/.openlen/bandeja`: son datos
  // de los visitantes, y eso es del dueño (lib/projects/acceso.ts).
  const deps = acceso.rol === "dueno" ? realDeps() : { ...realDeps(), resultados: undefined };

  const ruta = new URL(req.url).searchParams.get("ruta");
  if (ruta !== null) {
    const soloLectura = await soloLecturaDeLaTerminal(sesion, deps);
    if (!soloLectura.rutas.includes(ruta) || esDeLaPlataforma(ruta)) return json({ error: "not_found" }, 404);
    try {
      return json({ ruta, contenido: await soloLectura.leer(ruta) });
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "no se pudo leer" }, 500);
    }
  }

  const [todos, soloLectura, proyecto] = await Promise.all([
    cargarFicherosDeLaTerminal(sesion, deps),
    soloLecturaDeLaTerminal(sesion, deps),
    deps.loadProject(id, acceso.duenoId).catch(() => null),
  ]);
  const ficheros = Object.entries(todos)
    .filter(([r]) => !esDeLaPlataforma(r))
    .map(([r, contenido]) => {
      // Un binario no viaja en el árbol (spec local 2026-10-28): la lente lo pinta por su tamaño y su tipo,
      // y pide sus bytes a /ficheros/raw.
      const blob = parsePointer(contenido);
      return blob ? { ruta: r, binario: { size: blob.size, tipo: contentTypeFor(r) } } : { ruta: r, contenido };
    });
  let buildFreshness: BuildFreshness | undefined;
  if (proyecto?.data?.build?.outDir) {
    const timestamps = await listProjectFileTimestamps(id).catch(() => ({}));
    buildFreshness = computeBuildFreshness(proyecto.data.build.outDir, timestamps);
  }
  return json({
    ficheros,
    perezosos: soloLectura.rutas.filter((r) => !esDeLaPlataforma(r)),
    ...(buildFreshness ? { buildFreshness } : {}),
  });
}

/** Un fichero más grande que esto no se edita a mano en el navegador. */
const MAX_FICHERO = 2_000_000;

/**
 * PUT — guardar un fichero editado a mano en la lente «Código» (la #18 de
 * plans/len-agente-2026/notas/fase-5-taller.md), por el mismo camino que la
 * terminal del usuario (`lib/agent/terminal/editar-a-mano.ts`).
 *
 *   { ruta, contenido, base } → 200 { contenido }            (lo que quedó guardado)
 *                               409 { error: "cambio", actual } (cambió desde que lo abriste)
 *                               422 { error: "rechazado", detalle }
 *                               404 si no existe, 400 sin los tres, 413 si es enorme
 */
export const PUT = conAutorDeLaPeticion(quienDeLaSesion, async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const acceso = await accesoDe(id, "editar");
  if (acceso instanceof Response) return acceso;

  let cuerpo: { ruta?: unknown; contenido?: unknown; base?: unknown };
  try {
    cuerpo = (await req.json()) as typeof cuerpo;
  } catch {
    return json({ error: "sin_cuerpo" }, 400);
  }
  const { ruta, contenido, base } = cuerpo;
  if (typeof ruta !== "string" || !ruta.startsWith("/") || typeof contenido !== "string" || typeof base !== "string") {
    return json({ error: "sin_cuerpo" }, 400);
  }
  if (contenido.length > MAX_FICHERO) return json({ error: "demasiado_grande" }, 413);

  const r = await guardarAMano(id, acceso.duenoId, ruta, contenido, base, undefined, acceso.quien);
  if (r.ok) return json({ contenido: r.contenido });
  if (r.motivo === "cambio") return json({ error: "cambio", actual: r.actual }, 409);
  if (r.motivo === "rechazado") return json({ error: "rechazado", detalle: r.detalle }, 422);
  return json({ error: "not_found" }, 404);
});

/** Quién pide y con qué rol (lib/projects/acceso.ts); si no entra, la respuesta de error. */
async function accesoDe(id: string, permiso: Permiso): Promise<(AccesoAlProyecto & { readonly quien: string }) | Response> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return json({ error: "unauthorized" }, 401);
  const acceso = await exigirAcceso(id, userId, permiso);
  return acceso instanceof Response ? acceso : { ...acceso, quien: userId };
}


const esRuta = (x: unknown): x is string => typeof x === "string" && x.startsWith("/") && x.length <= 300 && !x.includes("\0");

function respuestaDe(r: ResultadoAMano): Response {
  if (r.ok) return json({ rutas: r.rutas });
  if (r.motivo === "existe") return json({ error: "existe", rutas: r.rutas }, 409);
  if (r.motivo === "no_existe") return json({ error: "not_found" }, 404);
  if (r.motivo === "pagina") return json({ error: "pagina", rutas: r.rutas }, 409);
  return json({ error: "rechazado", detalle: r.detalle }, 422);
}

async function cuerpoDe(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const c = (await req.json()) as unknown;
    return c && typeof c === "object" ? (c as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * POST — crear un fichero vacío («Nuevo archivo»). Una página nueva
 * (`/<slug>/index.html`) nace con un documento mínimo.
 *
 *   { ruta, contenido? } → 200 { rutas } · 409 { error: "existe" } · 422 { error: "rechazado", detalle }
 */
export const POST = conAutorDeLaPeticion(quienDeLaSesion, async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const acceso = await accesoDe(id, "editar");
  if (acceso instanceof Response) return acceso;
  const c = await cuerpoDe(req);
  if (!c || !esRuta(c.ruta) || (c.contenido !== undefined && typeof c.contenido !== "string")) return json({ error: "sin_cuerpo" }, 400);
  if (typeof c.contenido === "string" && c.contenido.length > MAX_FICHERO) return json({ error: "demasiado_grande" }, 413);
  return respuestaDe(await operarAMano(id, acceso.duenoId, { tipo: "crear", ruta: c.ruta, ...(typeof c.contenido === "string" ? { contenido: c.contenido } : {}) }, undefined, acceso.quien));
});

/**
 * PATCH — renombrar o mover un fichero o una carpeta (F2).
 *
 *   { de, a } → 200 { rutas } (las nuevas) · 409 «existe» o «pagina» · 422 «rechazado» · 404
 */
export const PATCH = conAutorDeLaPeticion(quienDeLaSesion, async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const acceso = await accesoDe(id, "editar");
  if (acceso instanceof Response) return acceso;
  const c = await cuerpoDe(req);
  if (!c || !esRuta(c.de) || !esRuta(c.a)) return json({ error: "sin_cuerpo" }, 400);
  return respuestaDe(await operarAMano(id, acceso.duenoId, { tipo: "renombrar", de: c.de, a: c.a }, undefined, acceso.quien));
});

/**
 * DELETE ?ruta=… — borrar un fichero o una carpeta entera (Supr). Las páginas
 * que haya dentro NO se borran aquí: vuelven en `409 { error: "pagina", rutas }`
 * y el cliente las quita con `DELETE /api/projects/[id]/pages/[slug]`.
 */
export const DELETE = conAutorDeLaPeticion(quienDeLaSesion, async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const acceso = await accesoDe(id, "editar");
  if (acceso instanceof Response) return acceso;
  const ruta = new URL(req.url).searchParams.get("ruta");
  if (!esRuta(ruta) || ruta === "/") return json({ error: "sin_cuerpo" }, 400);
  return respuestaDe(await operarAMano(id, acceso.duenoId, { tipo: "borrar", ruta }, undefined, acceso.quien));
});
