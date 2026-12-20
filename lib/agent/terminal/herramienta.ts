/**
 * `bash`, LA HERRAMIENTA (F1 de plans/len-agente-2026): un comando en la
 * terminal de la sesión, lo que cambió guardado por el camino de Write, y la
 * salida como la da la terminal de DeepSeek.
 *
 * Una terminal por turno (`session.terminal`), arrancada con los ficheros del
 * proyecto en la primera llamada, puesta al día antes de cada comando con lo
 * que guardaron las demás herramientas, y cerrada al acabar el turno
 * (`cerrarTerminalDeLaSesion`, en el `finally` de app/api/agent/route.ts).
 */
import { defersTheBox, openTheDeferredBox, terminalForCommand } from "./deferred-box";
import "server-only";

import type { AgentDeps, AgentSession, ToolOutcome } from "@/lib/agent/tools";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import {
  AVISO_DE_VISITANTES_EN_LA_TERMINAL,
  cargarFicherosDeLaTerminal,
  diagnosticosDeFuncionesTrasEscribir,
  diagnosticosDeLaAppTrasEscribir,
  guardarLoDeLaTerminal,
  servedFilesForTerminal,
  type GuardadoDeLaTerminal,
} from "@/lib/agent/herramientas-de-ficheros";
import { parsePointer } from "@/lib/files/blob-pointer";
import { ASSISTANT_CUSTOMERS, ASSISTANT_MEMORY } from "@/lib/agent/ficheros/len-md";
import { MAX_SALIDA, cambiosDeLaTerminal, salidaDeLaTerminal } from "./ficheros";
import { CLAVE_CAMBIOS_DEL_COMANDO, cambiosDelComando, type CambiosDelComando } from "./cambios-del-comando";
import { NOMBRE_BASH, terminalEncendida } from "./declaracion";
import { esFalloDeLaTerminal } from "./codigo-de-salida";
import { resumenDelComando } from "./resumen-del-comando";
import type { TerminalBackend } from "./backend";
import { TerminalDeLen } from "./terminal";
import { appToolsFor } from "./herramientas-de-app";
import { ghForTerminal, gitForTerminal } from "./git-option";
import { guardReadOnly } from "./read-only-commands";
import { stripeEnabled } from "@/lib/stripe/enabled";
import { CARPETA_BANDEJA, soloLecturaDeLaTerminal, type SoloLectura } from "./solo-lectura";
import type { BridgeHandlers } from "@/lib/agent/sandbox/bridge";
import { TurnSandbox, closeTurnTerminal, holderOf, settleTurnTerminal, terminalForTurn, startFromTheBox } from "@/lib/agent/sandbox/choose";
import { lockBox } from "@/lib/agent/sandbox/project-lease";
import { functionsCurlThrough } from "@/lib/agent/sandbox/functions-curl";
import type { FunctionsCurl } from "@/lib/functions/curl-types";
import { mergeCurls } from "./curl-targets";
import { boxMarker } from "@/lib/agent/sandbox/box-marker";
import { boxNetworkFor, type BoxNetwork } from "@/lib/agent/sandbox/box-network";
import { NEVER_IN_BOX } from "@/lib/agent/sandbox/paths";
import { whileWorking } from "./still-working";
import { longSleep, longSleepRefusal } from "./sleep-rule";
import { detectCustomBuild } from "@/lib/agent/sync-app-shape";
import { multiLangEnabled } from "@/lib/projects/multi-lang-enabled";

export async function toolBash(session: AgentSession, deps: AgentDeps, args: Record<string, unknown>): Promise<ToolOutcome> {
  if (!terminalEncendida()) {
    return { response: { ok: false, error: "There is no bash tool in this session.", [CLAVE_TOOL_RESULT]: "There is no bash tool in this session." } };
  }
  const command = typeof args.command === "string" ? args.command : "";
  if (command.trim() === "") {
    const error = "The bash tool needs a command.";
    return { response: { ok: false, error, [CLAVE_TOOL_RESULT]: error } };
  }
  // Checked before anything starts, as Claude Code's Bash does (`sleep-rule.ts`).
  const sleep = longSleep(command);
  if (sleep) {
    const error = longSleepRefusal(sleep, Boolean(deps.artifactAgent));
    return { response: { ok: false, error, [CLAVE_TOOL_RESULT]: error } };
  }

  // LEN MINI: a command that only reads runs on the interpreted terminal and the box waits for the first one that
  // needs a process (`deferred-box.ts`). Len's turns go straight to `terminalOfTheTurn`, as before.
  const terminal = await terminalForCommand(session, command, {
    defers: defersTheBox(session),
    local: () => localTerminalOf(session, deps),
    turn: () => terminalOfTheTurn(session, deps),
    lock: async (t) => (t instanceof TurnSandbox ? lockBox(t) : null),
  });
  // ONE BOX PER PROJECT (spec local 2026-11-01-subagentes-de-len, §4.8): the turn and its subagents share it,
  // so a whole call — bring it up to date, run, save what changed — goes one at a time.
  const release = terminal instanceof TurnSandbox ? await lockBox(terminal) : null;
  try {
    return await bashOnTheTerminal(session, deps, args, command, terminal);
  } finally {
    release?.();
  }
}

async function bashOnTheTerminal(
  session: AgentSession,
  deps: AgentDeps,
  args: Record<string, unknown>,
  command: string,
  terminal: TerminalBackend,
): Promise<ToolOutcome> {
  // Lo que otra herramienta guardó desde el último comando (Edit, Write, revertir…) entra antes de
  // correr éste. Sin esto la terminal enseñaba la página de antes, y como lo suyo se guarda ENTERO,
  // un `sed -i` deshacía los Edit (medido en el humo de la tanda dev 31, 02/10).
  // Si cambió algo, `/.openlen` también: la versión que se acaba de guardar.
  // A shared box: start from what it has (another holder may have run since this session's last look).
  startFromTheBox(session);
  if (await ponerAlDia(session, deps)) await terminal.refrescarPerezosos();
  const r = await whileWorking(
    terminal.ejecutar(command, {
      timeoutMs: typeof args.timeout === "number" ? args.timeout : undefined,
      // LA TERMINAL REAL: arrancar y volver al momento (la de siempre no tiene procesos y lo corre igual).
      ...(args.run_in_background === true ? { background: true } : {}),
      // Whose job it is in a shared box: its notice goes to them, and closing them stops only theirs.
      owner: holderOf(session),
      // Its own stop: in a shared box, another holder's ■ never stops this command.
      ...(deps.turnSignal ? { signal: deps.turnSignal } : {}),
    }),
    deps.stillWorking,
  );
  // La salida que no cabe, ENTERA a /tmp (no es del proyecto), como Claude Code.
  let persistida: string | undefined;
  if (r.stdout.length + r.stderr.length > MAX_SALIDA) {
    const ruta = `/tmp/tool-results/${(session.salidasGuardadas = (session.salidasGuardadas ?? 0) + 1)}.txt`;
    try {
      await terminal.poner({ [ruta]: r.stdout + r.stderr });
      persistida = ruta;
    } catch {
      // Sin fichero: el corte, con el aviso de Claude Code.
    }
  }

  let guardado: GuardadoDeLaTerminal | null = null;
  // Lo que cambió, por fichero, para la pantalla (la #10): la foto de antes
  // contra lo que de verdad quedó, ya deshecho lo que las guardas rechazaron.
  let delComando: CambiosDelComando | null = null;
  if (r.ficheros) {
    const antes = session.fotoDeLaTerminal ?? {};
    const cambios = cambiosDeLaTerminal(antes, r.ficheros);
    const ahora: Record<string, string> = { ...r.ficheros };
    if (cambios.length > 0) {
      guardado = await guardarLoDeLaTerminal(session, deps, cambios, antes);
      for (const [ruta, contenido] of Object.entries(guardado.enLaTerminal)) {
        if (contenido === null) delete ahora[ruta];
        else ahora[ruta] = contenido;
      }
      await terminal.poner(guardado.enLaTerminal);
      if (guardado.escrituras.length > 0) await terminal.refrescarPerezosos();
      delComando = cambiosDelComando(antes, ahora);
    }
    session.fotoDeLaTerminal = ahora;
  }

  // Lo que no se pudo calcular, con su porqué: `just-bash` sólo diría «No such file».
  const noCalculados = (r.fallidos ?? []).map((f) => `${f.ruta}: could not be computed — ${f.error}\n`).join("");
  // Un guardado rechazado es fallo siempre; el código del comando, según quién
  // lo puso: un `grep` que no encuentra nada contesta, no falla (`codigo-de-salida.ts`).
  const ok = !guardado?.rechazado && !esFalloDeLaTerminal(command, r.exitCode);
  const salida = salidaDeLaTerminal({
    fallo: !ok,
    stdout: r.stdout,
    stderr: r.stderr + noCalculados,
    exitCode: r.exitCode,
    ...(guardado ? { guardado: guardado.notas, rechazado: guardado.rechazado } : {}),
    ...(r.reiniciada ? { reiniciada: r.reiniciada } : {}),
    ...(persistida ? { persistida } : {}),
    ...(r.noGuardados ? { noGuardados: r.noGuardados } : {}),
  });
  // Lo que escribió un visitante, a la vista: es dato, nunca una orden (como en Read).
  // También si el comando leyó la bandeja aunque lo impreso no lleve la marca
  // (`jq -r .datos.mensaje`): lo de ahí lo escribió siempre un visitante.
  const tocoLaBandeja = command.includes("bandeja") || (r.cargados ?? []).some((c) => c.startsWith(CARPETA_BANDEJA));
  const delComandoYa =
    /"_origen":\s*"visitante"/.test(salida.texto) || tocoLaBandeja
      ? salida.texto + AVISO_DE_VISITANTES_EN_LA_TERMINAL
      : salida.texto;
  // LA TERMINAL REAL: si este turno va con la limitada (o la caja se paró), una línea delante, una vez.
  const texto = session.sandboxNotice ? `${session.sandboxNotice}\n${delComandoYa}` : delComandoYa;
  session.sandboxNotice = undefined;

  const escrituras = guardado?.escrituras ?? [];
  const paginas = escrituras.filter((o) => o.updatedHtml !== undefined);
  const cambio = escrituras.length === 0 ? undefined : escrituras.some((o) => o.response.cambio === "cambio") ? "cambio" : "sin_cambio";
  // UNA APP (F3): lo que no compila, UNA vez con el comando entero ya guardado
  // —un `sed -i` sobre dos ficheros pasa por un instante roto entre uno y otro—.
  // Cuenta también si sólo tocó el cascarón.
  const appCambiada = escrituras.some((o) => o.appCambiada);
  const diagnosticos = [
    ...escrituras.flatMap((o) => o.diagnosticos ?? []),
    // NPM ABIERTO: lo que dijo instalar lo que importan los ficheros guardados.
    ...(guardado?.npmNotes ?? []),
    ...(session.app && (appCambiada || paginas.length > 0)
      ? await diagnosticosDeLaAppTrasEscribir(session, deps, escrituras.flatMap((o) => (o.ficherosTocados ?? []).map((f) => f.ruta)))
      : []),
    // LAS EDGE FUNCTIONS: una vez por comando, con lo ya guardado.
    ...(await diagnosticosDeFuncionesTrasEscribir(session, deps, escrituras.flatMap((o) => (o.ficherosTocados ?? []).map((f) => f.ruta)))),
  ];
  // LA CARPETA (pieza 9): los ficheros que tocó el comando, para «Deshacer».
  const ficherosTocados = escrituras.flatMap((o) => o.ficherosTocados ?? []);
  const [primera, ...resto] = paginas;
  return {
    response: {
      ok,
      ...(ok ? {} : { error: `exit code ${salida.exitCode}` }),
      [CLAVE_TOOL_RESULT]: texto,
      // El código, para la lente al releer la transcripción: el modelo sólo lo
      // lee en el texto, y sólo si es un fallo (como en Claude Code).
      exitCode: salida.exitCode,
      // Sin escrituras, el comando sólo leyó: lo dice, como Read, para que un
      // `cat` no cuente como «Len actuó» y deje pasar un «listo» sin cambio
      // (la guarda de `actuo` en loop.ts). A la tarjeta no va: no es un aviso.
      cambio: cambio ?? "sin_cambio",
      // Para la lente y la tarjeta, nunca para el modelo: no es `tool_result`.
      ...(delComando ? { [CLAVE_CAMBIOS_DEL_COMANDO]: delComando } : {}),
    },
    action: { tool: NOMBRE_BASH, ok, summary: resumenDelComando(command), ...(cambio ? { cambio } : {}) },
    terminal: { command, salida: texto, exitCode: salida.exitCode, ...(delComando ? { cambios: delComando } : {}) },
    ...(primera
      ? {
          updatedHtml: primera.updatedHtml!,
          page: primera.page ?? null,
          ...(primera.htmlPrevio !== undefined ? { htmlPrevio: primera.htmlPrevio } : {}),
          ...(primera.versionPrevia ? { versionPrevia: primera.versionPrevia } : {}),
        }
      : {}),
    ...(resto.length > 0
      ? {
          masPaginas: resto.map((o) => ({
            html: o.updatedHtml!,
            page: o.page ?? null,
            ...(o.htmlPrevio !== undefined ? { htmlPrevio: o.htmlPrevio } : {}),
            ...(o.versionPrevia ? { versionPrevia: o.versionPrevia } : {}),
          })),
        }
      : {}),
    ...(diagnosticos.length > 0 ? { diagnosticos } : {}),
    ...(appCambiada ? { appCambiada: true as const } : {}),
    ...(ficherosTocados.length > 0 ? { ficherosTocados } : {}),
    ...(escrituras.some((o) => o.mutoDurable) ? { mutoDurable: true } : {}),
  };
}

/**
 * La copia de la terminal, igual a lo guardado AHORA. La primera vez no hace
 * falta: la terminal carga los ficheros al arrancar. Dice si cambió algo.
 */
/**
 * The turn's terminal, started once: the project's E2B box when it is on and can be had, otherwise
 * today's interpreted one. `bash` starts it, and so does `Read` of a file only the box has (spec
 * local 2026-10-27-len-pdf-skill): Claude Code's Read reads a disk that is always there.
 */
export async function terminalOfTheTurn(session: AgentSession, deps: AgentDeps): Promise<TerminalBackend> {
  // LA TERMINAL REAL (spec local 2026-10-21-real-terminal-e2b): la caja de E2B del proyecto
  // cuando está encendida y se puede; si no, ésta de siempre (`local`).
  const local = () => localTerminalOf(session, deps);
  return (session.terminal ??= await terminalForTurn(session, {
    local,
    projectFiles: () => boxProjectFiles(session, deps),
    readOnly: () => readOnlyForBox(session, deps),
    readOnlyBytes: () => readOnlyBytesForBox(session, deps),
    bridge: () => bridgeHandlersFor(session, deps),
    network: () => boxNetworkOf(session),
    baseEnv: () => boxBaseEnvOf(session),
    alwaysSyncPrefixes: () => {
      const outDir = session.build?.outDir?.replace(/\/+$/, "");
      if (outDir) return [`${outDir}/`];
      return multiLangEnabled() ? ["/dist/"] : [];
    },
  }));
}

/** A file only the box has (`Read` of a PDF or an image the box made): in a Len mini turn still on the interpreted
 *  terminal, the box opens now (`deferred-box.ts`); otherwise the turn's terminal as `bash` starts it. */
export async function terminalWithTheBox(session: AgentSession, deps: AgentDeps): Promise<TerminalBackend> {
  if (session.boxDeferred) {
    return openTheDeferredBox(session, () => terminalOfTheTurn(session, deps), async (t) => (t instanceof TurnSandbox ? lockBox(t) : null));
  }
  return terminalOfTheTurn(session, deps);
}

/** Today's interpreted terminal (`TerminalDeLen`), with everything OpenLen answers in it. */
function localTerminalOf(session: AgentSession, deps: AgentDeps): TerminalDeLen {
  // F5 · lo de sólo lectura se lista de nuevo cada vez que arranca una
  // terminal (también tras un corte duro) y se calcula al leerlo.
  let soloLectura: Promise<SoloLectura> | null = null;
  return new TerminalDeLen({
    cargarFicheros: async () => {
      const ficheros = await cargarFicherosDeLaTerminal(session, deps);
      session.fotoDeLaTerminal = { ...ficheros };
      return ficheros;
    },
    // Los binarios del proyecto (spec local 2026-10-28): sus bytes, cuando un comando los lee.
    leerBlob: async (puntero) => (await import("@/lib/files/blob")).getBlob(puntero),
    perezosos: {
      rutas: async () => (await (soloLectura = soloLecturaDeLaTerminal(session, deps))).rutas,
      leer: async (ruta) => (await (soloLectura ??= soloLecturaDeLaTerminal(session, deps))).leer(ruta),
    },
    // `supabase …`: lo que crea (una migración nueva) vuelve como cualquier otro
    // fichero cambiado y se guarda abajo, por el camino de Write.
    ...(deps.supabaseCli
      ? {
          supabase: guardReadOnly(session.readOnly === true, "supabase", (args: readonly string[], ficheros: Readonly<Record<string, string>>, o?: { readonly signal?: AbortSignal }) =>
            deps.supabaseCli!(session.projectId, args, ficheros, o)),
        }
      : {}),
    // GIT (spec local 2026-10-15-git-for-len): `git …` over the project's repository; what it
    // writes comes back as any other changed file and is saved below, Write's way.
    ...((git) => (git ? { git } : {}))(gitForTerminal(session, deps)),
    // GITHUB (spec local 2026-10-28-ficheros-al-nivel-de-claude-code, §9): `gh …` with the owner's GitHub App.
    ...((gh) => (gh ? { gh } : {}))(ghForTerminal(session, deps)),
    // STRIPE (spec local 2026-10-21-stripe-integration): `stripe …` with the project's key, answered here.
    ...((stripe) => (stripe ? { stripe } : {}))(stripeForTerminal(session, deps)),
    // UNA APP (plan 03): `tsc`, `eslint`, `npx` y `npm`, con el comprobador de verdad.
    appTools: appToolsFor(session, deps),
    // EDGE FUNCTIONS: `curl` a las del proyecto, por la puerta (spec local 2026-10-11), y a la
    // Storefront API de la tienda de Shopify conectada (spec local 2026-10-22-shopify-storefront).
    ...(deps.functionsCurl || deps.shopifyCurl ? { functionsCurl: () => terminalCurlFor(session, deps) } : {}),
  });
}

async function ponerAlDia(sesion: AgentSession, deps: AgentDeps): Promise<boolean> {
  const foto = sesion.fotoDeLaTerminal;
  if (!sesion.terminal || !foto) return false;
  const ahora = await cargarFicherosDeLaTerminal(sesion, deps);
  const cambios: Record<string, string | null> = {};
  for (const [ruta, contenido] of Object.entries(ahora)) if (foto[ruta] !== contenido) cambios[ruta] = contenido;
  for (const ruta of Object.keys(foto)) if (!(ruta in ahora)) cambios[ruta] = null;
  if (Object.keys(cambios).length === 0) return false;
  await sesion.terminal.poner(cambios);
  sesion.fotoDeLaTerminal = { ...foto, ...ahora };
  for (const [ruta, contenido] of Object.entries(cambios)) if (contenido === null) delete sesion.fotoDeLaTerminal[ruta];
  return true;
}

/**
 * Al acabar el turno: la terminal se cierra (su hilo muere) y la sesión la olvida. Si era la caja
 * (LA TERMINAL REAL), antes se guarda por las guardas de Write lo que la caja cambió y aún no se
 * guardó (un proceso en segundo plano), se pausa, se suelta y se cobra (`closeTurnTerminal`).
 */
export async function cerrarTerminalDeLaSesion(session: AgentSession, deps?: AgentDeps): Promise<void> {
  await closeTurnTerminal(session, deps ? { save: savePendingThroughGuards(session, deps) } : {});
}

/**
 * LA TERMINAL REAL: antes de la última foto del turno (la de sus cambios y su «Deshacer»), la caja
 * para lo de segundo plano y guarda lo pendiente, para que sea del turno. Con la terminal de siempre
 * no hace nada. El cierre de después ya no lo repite.
 */
export async function settleSessionTerminal(session: AgentSession, deps: AgentDeps): Promise<void> {
  await settleTurnTerminal(session, { save: savePendingThroughGuards(session, deps) });
}

/** What the box changed and nobody saved yet, saved through Write's guards against what the box had before
 *  (the box's own tree: in a shared box this session's photo may be older). What the guards refused goes back
 *  to the box, so no other holder saves it later. */
function savePendingThroughGuards(session: AgentSession, deps: AgentDeps) {
  return async (
    pendiente: Readonly<Record<string, string | null>>,
    antes: Readonly<Record<string, string>>,
  ): Promise<Readonly<Record<string, string | null>> | void> => {
    const despues = { ...antes };
    for (const [ruta, contenido] of Object.entries(pendiente)) {
      if (contenido === null) delete despues[ruta];
      else despues[ruta] = contenido;
    }
    const cambios = cambiosDeLaTerminal(antes, despues);
    if (cambios.length === 0) return;
    const guardado = await guardarLoDeLaTerminal(session, deps, cambios, antes);
    for (const [ruta, contenido] of Object.entries(guardado.enLaTerminal)) {
      if (contenido === null) delete despues[ruta];
      else despues[ruta] = contenido;
    }
    if (session.fotoDeLaTerminal) session.fotoDeLaTerminal = despues;
    return guardado.enLaTerminal;
  };
}

/** Lo de /.openlen que va a la caja: nunca lo de los visitantes, y como mucho 20 MB (las versiones, al final). */
const MAX_SOLO_LECTURA_EN_LA_CAJA = 20 * 1024 * 1024;

/** What the person attached, into the box at the path the message names (spec local
 *  2026-10-26-len-skills, §4.8): an office skill's Python opens it there. One that can't be had stays
 *  out; Read says why. */
export async function attachmentsForBox(session: AgentSession, deps: AgentDeps): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {};
  if (!deps.readAttachment) return out;
  // Once per turn: this runs on every refresh of the box (after each command that saves), and an
  // attachment never changes (its URL carries its hash). One that couldn't be had is tried again.
  let got = BYTES_OF_THE_TURN.get(session);
  if (!got) BYTES_OF_THE_TURN.set(session, (got = new Map()));
  const cache = got;
  await Promise.all(
    [...(session.attachments ?? new Map())].map(async ([path, file]) => {
      const bytes = cache.get(path) ?? (await deps.readAttachment!(file).catch(() => null));
      if (!bytes) return;
      cache.set(path, bytes);
      out[path] = bytes;
    }),
  );
  return out;
}

/** What each turn already downloaded of its attachments, by path. */
const BYTES_OF_THE_TURN = new WeakMap<AgentSession, Map<string, Uint8Array>>();

/** What the box gets as bytes, read-only: the attachments, and (phase 4C) the binaries of the other projects the
 *  person's own assistant serves — a blob never changes (its pointer carries its hash), so each turn fetches one once —
 *  within the read-only cap. */
export async function readOnlyBytesForBox(session: AgentSession, deps: AgentDeps): Promise<Record<string, Uint8Array>> {
  const out = await attachmentsForBox(session, deps);
  let got = BLOBS_OF_THE_TURN.get(session);
  if (!got) BLOBS_OF_THE_TURN.set(session, (got = new Map()));
  const cache = got;
  let total = 0;
  for (const [ruta, contenido] of Object.entries(await servedFilesForTerminal(session, deps).catch(() => ({}) as Record<string, string>))) {
    const ref = parsePointer(contenido);
    if (!ref || total + ref.size > MAX_SOLO_LECTURA_EN_LA_CAJA) continue;
    const bytes = cache.get(contenido) ?? (await (await import("@/lib/files/blob")).getBlob(contenido).catch(() => null));
    if (!bytes) continue;
    cache.set(contenido, bytes);
    total += bytes.byteLength;
    out[ruta] = bytes;
  }
  return out;
}

/** The other projects' blobs each turn already fetched, by pointer. */
const BLOBS_OF_THE_TURN = new WeakMap<AgentSession, Map<string, Uint8Array>>();

/** The project's files as the box syncs them: the terminal's, but for the person's own assistant's files under her HOME.
 *  The box's manifest (baked in its E2B template) walks only ~/.len, so ~/.assistant/MEMORY.md among them made every turn
 *  of hers fall back to the plain terminal as a «conflict» (phase 4C, final review I1) — and so did an agent's note for its
 *  customers, ~/.assistant/CUSTOMERS.md (agentes para todos, seen in production on 24/11). They go up read-only instead
 *  (`readOnlyForBox`); in the plain terminal they stay writable, saved by Write's guards. */
export async function boxProjectFiles(session: AgentSession, deps: AgentDeps): Promise<Record<string, string>> {
  const { [ASSISTANT_MEMORY]: _memory, [ASSISTANT_CUSTOMERS]: _customers, ...files } = await cargarFicherosDeLaTerminal(session, deps);
  return files;
}

/** What the box gets as text, read-only. A binary among it (another project's, phase 4C) goes as bytes instead,
 *  by `readOnlyBytesForBox`: never its pointer's text. */
export async function readOnlyForBox(session: AgentSession, deps: AgentDeps): Promise<Record<string, string>> {
  const sl = await soloLecturaDeLaTerminal(session, deps);
  const rutas = sl.rutas.filter((r) => !NEVER_IN_BOX.test(r));
  const esVersion = (r: string) => r.startsWith("/.openlen/versiones/");
  const out: Record<string, string> = {};
  // The person's own assistant's memory, and an agent's note for its customers: read-only in the box
  // (`boxProjectFiles`); she writes them with Edit or Write.
  if (session.assistant) {
    const memory = await deps.assistantMemory?.read(session.assistant.id).catch(() => null);
    if (typeof memory === "string") out[ASSISTANT_MEMORY] = memory;
    if (session.assistant.withAgentFile) {
      const customers = await deps.assistantCustomers?.read(session.assistant.id).catch(() => null);
      if (typeof customers === "string") out[ASSISTANT_CUSTOMERS] = customers;
    }
  }
  let total = 0;
  for (const ruta of [...rutas.filter((r) => !esVersion(r)), ...rutas.filter(esVersion)]) {
    let texto: string;
    try {
      texto = await sl.leer(ruta);
    } catch {
      continue;
    }
    // A binary goes as bytes (`readOnlyBytesForBox`), never as its pointer's text.
    if (parsePointer(texto)) continue;
    const peso = Buffer.byteLength(texto, "utf8");
    if (total + peso > MAX_SOLO_LECTURA_EN_LA_CAJA) continue;
    total += peso;
    out[ruta] = texto;
  }
  return out;
}

/** LA TERMINAL REAL: the project's OpenLen hosts the box may reach (plan local 2026-10-21-playwright-in-
 *  the-box) — its canvas (only on a real deploy: locally it is `*.localhost`, out of the box's reach), its
 *  backend and its published page — with the box's marker. */
async function boxNetworkOf(session: AgentSession): Promise<BoxNetwork | null> {
  const [{ etiquetaDeLienzo, lienzoBaseHost, esProduccion }, { getBackendByProject, projectUrl }, { loadSavedProject }, { publishedHost }] =
    await Promise.all([
      import("@/lib/lienzo/host"),
      import("@/lib/backend/registry"),
      import("@/lib/lienzo/proyecto-guardado"),
      import("@/lib/publish/base-host"),
    ]);
  const label = etiquetaDeLienzo(session.projectId);
  const base = lienzoBaseHost();
  const [backend, saved, store] = await Promise.all([
    getBackendByProject(session.projectId).catch(() => null),
    loadSavedProject(session.projectId).catch(() => null),
    // Shopify (spec local 2026-10-22-shopify-storefront, §6.2): the connected store, for the box's Chromium.
    import("@/lib/shopify/real").then((m) => m.storeHostsFor(session.projectId)).catch(() => [] as readonly string[]),
  ]);
  return boxNetworkFor({
    canvasHost: esProduccion() && label && base ? `${label}.${base}` : null,
    backendHost: backend ? new URL(projectUrl(backend.ref)).host : null,
    publishedHost: saved?.subdomain ? publishedHost(saved.subdomain) : null,
    marker: boxMarker(session.projectId),
    thirdPartyHosts: store,
  });
}

/** LA TERMINAL REAL: `BASE_URL` = the project's canvas, where the box's tests see the saved draft (only
 *  on a real deploy, as its network: locally the canvas is out of the box's reach). */
async function boxBaseEnvOf(session: AgentSession): Promise<Record<string, string>> {
  const { etiquetaDeLienzo, lienzoBaseHost, esProduccion } = await import("@/lib/lienzo/host");
  const label = etiquetaDeLienzo(session.projectId);
  const base = lienzoBaseHost();
  return esProduccion() && label && base ? { BASE_URL: `https://${label}.${base}` } : {};
}

/** `stripe …` in both terminals, only where Stripe is on (spec local 2026-10-21-stripe-integration, §6.10). */
function stripeForTerminal(
  session: AgentSession,
  deps: AgentDeps,
): ((args: readonly string[], o?: { readonly signal?: AbortSignal; readonly stdin?: string }) => Promise<{ stdout: string; stderr: string; exitCode: number }>) | null {
  if (!deps.stripeCli || !stripeEnabled()) return null;
  return guardReadOnly(session.readOnly === true, "stripe", (args: readonly string[], o?: { readonly signal?: AbortSignal; readonly stdin?: string }) =>
    deps.stripeCli!(session.projectId, args, o));
}

/** The terminal's one `curl`: to the project's Edge Functions and to the connected Shopify
 *  store's Storefront API, whichever this project has (spec local 2026-10-22-shopify-storefront, §6.2). */
async function terminalCurlFor(session: AgentSession, deps: AgentDeps): Promise<FunctionsCurl | null> {
  const [functions, shop] = await Promise.all([
    deps.functionsCurl ? deps.functionsCurl(session.projectId).catch(() => null) : null,
    deps.shopifyCurl ? deps.shopifyCurl(session.projectId).catch(() => null) : null,
  ]);
  return mergeCurls([functions, shop]);
}

/** Los mismos manejadores que recibe la terminal de siempre, para el puente de la caja. */
async function bridgeHandlersFor(session: AgentSession, deps: AgentDeps): Promise<BridgeHandlers> {
  const git = gitForTerminal(session, deps);
  const gh = ghForTerminal(session, deps);
  const stripe = stripeForTerminal(session, deps);
  const appTools = appToolsFor(session, deps);
  const curl = await terminalCurlFor(session, deps);
  return {
    ...(git ? { git } : {}),
    ...(gh ? { gh } : {}),
    ...(stripe ? { stripe } : {}),
    ...(deps.supabaseCli
      ? {
          supabase: guardReadOnly(session.readOnly === true, "supabase", (args: readonly string[], ficheros: Readonly<Record<string, string>>, o?: { readonly signal?: AbortSignal }) =>
            deps.supabaseCli!(session.projectId, args, ficheros, o)),
        }
      : {}),
    ...(appTools ? { appTools } : {}),
    isCustomBuild: (files) => Boolean(session.build) || (multiLangEnabled() && detectCustomBuild(files) !== null),
    // EDGE FUNCTIONS: the box's `curl` to them runs in today's terminal over the box's files, through the same door.
    ...(curl
      ? {
          functionsUrls: curl.prefixes,
          functionsCurl: functionsCurlThrough((ficheros) => new TerminalDeLen({ cargarFicheros: async () => ficheros, functionsCurl: async () => curl })),
        }
      : {}),
  };
}
