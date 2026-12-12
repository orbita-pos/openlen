/**
 * LOS FICHEROS DE SUPABASE DEL PROYECTO (plans/pages-backend/design.md): las
 * migraciones de su backend, en `/supabase/migrations/<AAAAMMDDHHMMSS>_<nombre>.sql`,
 * como en cualquier proyecto con la CLI de Supabase. Len los escribe con Write,
 * Edit o la terminal, y los aplica con `supabase db push`.
 *
 * Viven en `projectFiles` (no en `project.data`): no son páginas, no se
 * publican, y no pasan por la puerta de la página.
 *
 * Sin imports: lo prueba vitest sin base.
 */

import { sizeOf } from "@/lib/files/blob-pointer";
import { functionsWasmEnabled } from "@/lib/functions/enabled";

export const CARPETA_SUPABASE = "/supabase";

/** Lo que cabe en un fichero, y cuántos puede haber. Una migración de verdad
 *  ocupa unos pocos KB. */
export const MAX_BYTES_FICHERO_SUPABASE = 256 * 1024;
/** Binarios `.wasm` compilados para Edge Functions (Bloque 5, tras OPENLEN_FUNCTIONS_WASM=1). */
export const MAX_WASM_BYTES_SUPABASE = 4 * 1024 * 1024;
export const MAX_FICHEROS_SUPABASE = 200;

/** `/supabase/...` con nombres de fichero normales (letras, dígitos, `_`, `-`, `.`). */
export function esFicheroDeSupabase(ruta: string): boolean {
  if (!/^\/supabase\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(ruta)) return false;
  return !ruta.split("/").some((p) => p === "." || p === "..");
}

function isEdgeWasmPath(ruta: string): boolean {
  return ruta.startsWith("/supabase/functions/") && ruta.endsWith(".wasm");
}

/** Lo que se le dice a quien intenta guardar algo que no cabe. `null` = cabe. */
export function motivoParaNoGuardar(
  ruta: string,
  contenido: string,
  existentes: number,
  crea: boolean,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  if (!esFicheroDeSupabase(ruta)) return `${ruta} is not a Supabase project file (they live under /supabase/).`;
  const allowWasm = isEdgeWasmPath(ruta) && functionsWasmEnabled(env);
  const maxBytes = allowWasm ? MAX_WASM_BYTES_SUPABASE : MAX_BYTES_FICHERO_SUPABASE;
  if (sizeOf(contenido) > maxBytes) {
    return `${ruta} is larger than ${maxBytes >= 1024 * 1024 ? `${maxBytes / (1024 * 1024)} MB` : `${maxBytes / 1024} KB`}.`;
  }
  if (crea && existentes >= MAX_FICHEROS_SUPABASE) return `the project already has ${MAX_FICHEROS_SUPABASE} files under /supabase/.`;
  return null;
}
