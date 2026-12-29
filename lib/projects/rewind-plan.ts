// GOING BACK TO BEFORE A MESSAGE (editing a sent message, as Claude Code's /rewind): what the turns from it on changed,
// as ONE change per path, so that undoing them is one write. Pure; `rewind.ts` has the database.
//
// Nobody else's work is lost: each step has to start from a version that one of those turns began with or left. If in
// between, or after, there is another one —edited by hand, or from another chat— nothing goes back, and it says which.
// A turn already undone needs nothing special: what it went back to is one of those versions.
import { contenidoActual, type CambioDelTurno } from "./deshacer-turno-plan";
import type { ProjectData } from "./types";

export type RewindPlan =
  | { readonly ok: true; readonly changes: readonly CambioDelTurno[]; readonly stays: readonly string[] }
  | { readonly ok: false; readonly clash: readonly string[] };

export function planRewind(
  turns: readonly (readonly CambioDelTurno[])[],
  now: { readonly data: ProjectData; readonly ficheros: Readonly<Record<string, string>> },
): RewindPlan {
  const paths = new Map<string, { readonly before: string | null; readonly known: Set<string | null> }>();
  const stays = new Set<string>();
  const clash = new Set<string>();
  for (const change of turns.flat()) {
    if (!change.deshacible) {
      stays.add(change.ruta);
      continue;
    }
    const its = paths.get(change.ruta);
    if (!its) paths.set(change.ruta, { before: change.antes, known: new Set([change.antes, change.despues]) });
    else {
      if (!its.known.has(change.antes)) clash.add(change.ruta);
      its.known.add(change.despues);
    }
  }
  const changes: CambioDelTurno[] = [];
  for (const [ruta, { before, known }] of paths) {
    const current = contenidoActual(ruta, now.data, now.ficheros);
    if (current === before) continue;
    if (!known.has(current)) clash.add(ruta);
    changes.push({ ruta, antes: before, despues: current, deshacible: true });
  }
  if (clash.size > 0) return { ok: false, clash: [...clash].sort() };
  return { ok: true, changes, stays: [...stays].sort() };
}
