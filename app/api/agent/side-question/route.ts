/**
 * POST /api/agent/side-question — Side questions (`/btw` and selection «Pregunta aparte»).
 *
 * Answers a side question in a single tool-free call (`brain.closeOut` -> `tool_choice: "none"`)
 * over the open chat's prefix:
 *   1. If a turn is running or finished recently in this process (`getSideQuestionPrefix`), reuses
 *      its exact `messages` + `tools` + `provider` + `mode` + `effort` so the provider reads 100 %
 *      of the conversation from its KV cache.
 *   2. Otherwise (cold chat, server restart, or brand-new empty chat), rebuilds the conversation
 *      prefix from the database (`buildFallbackPrefix`).
 *
 * Never writes to `projectChatMessages`, never interrupts a running turn, and never changes the
 * main chat's cached prefix. Charged honestly to the project owner under ledger surface `side_question`.
 */
import { z } from "zod";

import { auth } from "@/auth";
import type { Message } from "@/lib/ai-gateway";
import { createAgentBrain } from "@/lib/agent/brain";
import { buildFunctionDeclarations, stripArtifactEyes } from "@/lib/agent/catalog";
import { COLD_TRIM_MARK, isColdReturn } from "@/lib/agent/cold-return";
import { buildAgentMessages } from "@/lib/agent/context";
import { modeOfTurn } from "@/lib/agent/dynamis";
import { chargeFree, freeStanding } from "@/lib/agent/free-len/turn";
import { servedByOf } from "@/lib/agent/len-mini";
import { neutralizarMarcas, quienPide } from "@/lib/agent/equipo";
import { ESFUERZOS } from "@/lib/agent/esfuerzo";
import { getEsfuerzoGuardado } from "@/lib/agent/esfuerzo-guardado";
import { conseguirFotos, fotosQueCaben } from "@/lib/agent/fotos-de-la-conversacion";
import { planInHistoryEnabled, planModeFromRows, withPlanSection } from "@/lib/agent/plan-mode";
import { plegarEquipo } from "@/lib/agent/plegar-equipo";
import { billedUsage, preferredProviderFrom } from "@/lib/agent/provider-billing";
import { streamWithRetry } from "@/lib/agent/retry";
import { realTerminalFor } from "@/lib/agent/sandbox/config";
import {
  MAX_SIDE_HISTORY,
  MAX_SIDE_QUESTION_CHARS,
  buildSideQuestionMessages,
  finalizeSideQuestionAnswer,
} from "@/lib/agent/side-question";
import {
  claimSideQuestionSlot,
  getSideQuestionPrefix,
  releaseSideQuestionSlot,
  type ResolvedSideQuestionPrefix,
} from "@/lib/agent/side-question-cache";
import { timeContext } from "@/lib/agent/time-context";
import { declarationsOfTool } from "@/lib/agent/tool-mode";
import { realDeps, summarizeProjectState } from "@/lib/agent/tools";
import {
  NO_CABE,
  historialDesdeLaBase,
  lastModelCallEndedAt,
  picturesOldestFirst,
  screenshotAddresses,
  type FilaDelHistorial,
  type HistoryReader,
} from "@/lib/agent/transcripcion";
import { getUserMemoryBounded } from "@/lib/agent/user-memory";
import { resolveChat } from "@/lib/agent-chats/store";
import { resolveRoleProviders } from "@/lib/ai/providers";
import { credencialDelTurno, faltaCredencial } from "@/lib/ai/turn-credentials";
import { availableArtifactKinds } from "@/lib/artifacts/capabilities";
import { artifactsEnabled } from "@/lib/artifacts/runtime";
import { assistantSystemPrompt, assistantTools } from "@/lib/assistants/agent";
import { loadAgentOf } from "@/lib/assistants/agent-file";
import { ASK_LEN_DECLARATION } from "@/lib/assistants/ask-len";
import { CREATE_ASSISTANT } from "@/lib/assistants/create-tool";
import { assistantsEnabled } from "@/lib/assistants/enabled";
import { MESSAGE_AGENT_DECLARATION, MESSAGE_LEN_DECLARATION } from "@/lib/assistants/messages/tool";
import { relatedAgentsOf } from "@/lib/assistants/messages/related";
import { assistantById, type AssistantRow } from "@/lib/assistants/store";
import { readProjectFileBytes } from "@/lib/backend/files";
import { CHARS_PER_TOKEN, estimateTokens } from "@/lib/agent/compaction/estimate";
import type { LedgerEntry, LedgerUse } from "@/lib/credit-ledger";
import { chargeCredits, creditsForTurnMode, creditsForUsage, getCreditState, noCreditsMessage } from "@/lib/credits";
import { functionsEnabled } from "@/lib/functions/engines";
import { gamesEnabled } from "@/lib/games/enabled";
import { gitEnabled } from "@/lib/git/enabled";
import { ARTIFACT_DATA, PUBLISH_ARTIFACT } from "@/lib/len-artifacts/tools";
import { getUserPlan } from "@/lib/limits";
import { accesoAlProyecto, puede } from "@/lib/projects/acceso";
import {
  filasParaElHistorialConEquipo,
  turnosParaElHistorial,
} from "@/lib/projects/chat";
import { nombresDeUsuarios, proyectoCompartido } from "@/lib/projects/chat-equipo";
import { personasDelProyecto } from "@/lib/projects/hilos";
import { cabeEnElTope, sumarGasto } from "@/lib/projects/miembros";
import { ZONA_SIN_DATO, zonaValida } from "@/lib/resultados/zona";
import { leerZona } from "@/lib/resultados/zona-guardada";
import { declarationsOfSpace } from "@/lib/space/posture";
import { isSpaceData } from "@/lib/space/types";
import { themesEnabled } from "@/lib/themes/enabled";
import { declarationsOfTheme } from "@/lib/themes/posture";
import { toolsEnabled } from "@/lib/tools/enabled";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ONLY_THE_OWNERS = new Set<string>([CREATE_ASSISTANT, PUBLISH_ARTIFACT, ARTIFACT_DATA]);

const BodySchema = z.object({
  projectId: z.string().trim().min(1).max(100),
  conversationId: z.string().trim().min(1).max(100).optional(),
  assistantId: z.string().trim().min(1).max(100).optional(),
  page: z.string().trim().max(200).nullable().optional(),
  question: z.string().trim().min(1).max(MAX_SIDE_QUESTION_CHARS),
  history: z
    .array(
      z.object({
        question: z.string().trim().min(1).max(MAX_SIDE_QUESTION_CHARS),
        response: z.string().trim().min(1).max(20_000),
      }),
    )
    .max(MAX_SIDE_HISTORY)
    .optional(),
  esfuerzo: z.string().optional(),
  mode: z.string().optional(),
  idioma: z.string().max(10).optional(),
  zonaHoraria: z.string().max(80).optional(),
});

function jsonError(status: number, error: string, code?: string): Response {
  return new Response(JSON.stringify({ error, ...(code ? { code } : {}) }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function encodeSse(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function buildFallbackPrefix(opts: {
  readonly projectId: string;
  readonly conversationId: string;
  readonly ownerId: string;
  readonly speakerId: string;
  readonly isMember: boolean;
  readonly assistant: AssistantRow | null;
  readonly pageSlug: string | null;
  readonly effortPin: (typeof ESFUERZOS)[number] | null;
  readonly requestedMode: string | undefined;
  readonly locale: string | undefined;
  readonly timeZone: string | undefined;
  readonly reqUrl: string;
  readonly signal: AbortSignal;
}): Promise<ResolvedSideQuestionPrefix | Response> {
  const deps = realDeps(async () => {});
  const project = await deps.loadProject(opts.projectId, opts.ownerId);
  if (!project) return jsonError(404, "project not found");

  const ownerPlan = await getUserPlan(opts.ownerId).catch(() => "free" as const);
  // The free Len asks as Len Spark, as its turns do.
  const rawMode = modeOfTurn(opts.assistant ? "mini" : opts.requestedMode, process.env, { plan: ownerPlan, userId: opts.ownerId });
  const mode = opts.requestedMode === "free" && !opts.assistant ? "mini" : rawMode === "dynamis" && ownerPlan !== "max" && ownerPlan !== "ultra" ? "len" : rawMode;

  const appDelTurno = project.data?.app ?? null;
  const toolDelTurno = Boolean(appDelTurno && project.data?.tool && toolsEnabled());
  const gameDelTurno = Boolean(appDelTurno && project.data?.game && gamesEnabled() && !toolDelTurno);
  const themeDelTurno = Boolean(!appDelTurno && project.data?.theme && themesEnabled());
  const espacioDelTurno = isSpaceData(project.data);
  const realTerminal = !opts.assistant && realTerminalFor(opts.ownerId, process.env);
  const artifactKinds = artifactsEnabled() ? availableArtifactKinds() : [];

  const relatedAgents =
    !opts.assistant && !opts.isMember && assistantsEnabled()
      ? await relatedAgentsOf(opts.projectId, opts.ownerId, null).catch(() => [])
      : [];

  let baseDecls = buildFunctionDeclarations(
    process.env,
    { functionSecrets: functionsEnabled(), artifactKinds, realTerminal, gitRemote: false },
    mode,
    appDelTurno,
  );
  if (toolDelTurno) baseDecls = declarationsOfTool(baseDecls);
  else if (themeDelTurno) baseDecls = declarationsOfTheme(baseDecls);
  else if (espacioDelTurno && !opts.assistant) baseDecls = declarationsOfSpace(baseDecls);
  const filtered = opts.isMember
    ? stripArtifactEyes(baseDecls.filter((d) => !ONLY_THE_OWNERS.has(String(d.name))))
    : baseDecls;
  const tools = opts.assistant
    ? [...assistantTools(filtered), { ...ASK_LEN_DECLARATION }, { ...MESSAGE_LEN_DECLARATION }]
    : relatedAgents.length > 0
      ? [...filtered, { ...MESSAGE_AGENT_DECLARATION }]
      : filtered;

  const genteDelProyecto = (await proyectoCompartido(opts.projectId).catch(() => false))
    ? await personasDelProyecto(opts.projectId).catch(() => [])
    : [];
  const compartido = genteDelProyecto.length > 1 && !opts.assistant;

  let filas: FilaDelHistorial[] = [];
  let equipoAhora = "";
  if (compartido) {
    const crudas = await filasParaElHistorialConEquipo(opts.projectId, opts.conversationId).catch(() => []);
    const enElProyecto = new Set(genteDelProyecto.map((p) => p.userId));
    const fuera = [
      ...new Set(
        crudas
          .filter((f) => f.tipo === "persona")
          .flatMap((f) => [f.autorId ?? "", ...(f.menciones ?? [])]),
      ),
    ].filter((id) => id && !enElProyecto.has(id));
    const nombres = await nombresDeUsuarios(fuera).catch(() => new Map<string, string>());
    const plegado = plegarEquipo(crudas, genteDelProyecto, opts.ownerId, (id) => nombres.get(id) ?? null);
    filas = plegado.filas;
    equipoAhora = plegado.ahora;
  } else {
    filas = await turnosParaElHistorial(opts.projectId, opts.conversationId).catch(() => []);
  }

  const lastEnded = lastModelCallEndedAt(filas);
  const coldMark =
    isColdReturn(lastEnded === null ? null : Date.now() - lastEnded) ? COLD_TRIM_MARK : null;
  const reader: HistoryReader = { speakerId: opts.speakerId, ownerId: opts.ownerId };

  const capturas = filas.some((f) => f.transcript)
    ? screenshotAddresses(historialDesdeLaBase(filas, undefined, new Map(), coldMark, reader))
    : [];
  const urls = [...picturesOldestFirst(filas, new Set(capturas)).reverse()];
  const lostBefore = new Set(filas.flatMap((f) => f.transcript?.lostPhotos ?? []));
  const fotos =
    urls.length > 0
      ? fotosQueCaben(
          urls,
          await conseguirFotos(urls, {
            origen: opts.reqUrl,
            signal: opts.signal,
            fromFolder: (path) => readProjectFileBytes(opts.projectId, path),
          }),
          undefined,
          lostBefore,
        )
      : new Map();

  const history = filas.some((f) => f.transcript)
    ? historialDesdeLaBase(filas, undefined, fotos, coldMark && filas.some((f) => f.transcript) ? coldMark : null, reader)
    : [];

  const [userMemory, esfuerzoDelUsuario, zonaGuardada, agenteDelAsistente] = await Promise.all([
    getUserMemoryBounded(opts.speakerId),
    getEsfuerzoGuardado(opts.ownerId),
    leerZona(opts.ownerId).catch(() => null),
    opts.assistant?.agentType
      ? loadAgentOf(opts.assistant.personId, opts.assistant.agentType).catch(() => null)
      : Promise.resolve(null),
  ]);

  const zona = zonaValida(opts.timeZone) ?? zonaGuardada ?? ZONA_SIN_DATO;
  const state = summarizeProjectState(
    {
      data: project.data,
      title: project.title,
      subdomain: project.subdomain,
      publishedAt: project.publishedAt,
      cambiosSinPublicar: await deps.cambiosSinPublicar(opts.projectId, opts.ownerId).catch(() => false),
      supabase: null,
      edgeFunctions: null,
      stripe: null,
      email: null,
      shopify: null,
    },
    opts.pageSlug,
  );

  const pideAhora = compartido ? quienPide(genteDelProyecto.find((p) => p.userId === opts.speakerId) ?? null) : "";
  const placeholderPrompt = `${equipoAhora}${pideAhora ? `${pideAhora}\n` : ""}${compartido ? neutralizarMarcas("?") : "?"}`;

  const built = buildAgentMessages({
    mode,
    ...(opts.assistant ? { assistant: true as const } : {}),
    app: appDelTurno,
    tool: toolDelTurno,
    game: gameDelTurno,
    ...(themeDelTurno ? { theme: true as const } : {}),
    ...(espacioDelTurno && !opts.assistant ? { space: true as const } : {}),
    realTerminal,
    zona,
    timeContext: timeContext({
      turn: filas.length + 1,
      now: new Date(),
      zone: zona === ZONA_SIN_DATO ? null : zona,
      sinceLast: null,
    }),
    ...(opts.locale ? { idioma: opts.locale } : {}),
    writingLanguage: null,
    design: null,
    state,
    memoryMessage: null,
    skillCatalogMessage: null,
    personalSkills: null,
    connectors: null,
    userMemory,
    cambios: [],
    gitStatus: gitEnabled() ? null : null,
    artifactIndex: null,
    degradaciones: project.data?.degradations ?? [],
    prompt: placeholderPrompt,
    equipo: compartido,
    history,
    todoRestore: null,
    toolCardStatus: null,
    attachedImages: [],
    seleccion: null,
    maxPromptTokens: 900_000,
  });

  const prefix: Message[] = built.messages.slice(0, -1);
  if (opts.assistant && prefix[0]?.role === "system") {
    prefix[0] = {
      ...prefix[0],
      content: assistantSystemPrompt(built.systemPrompt, {
        name: opts.assistant.name,
        slug: opts.assistant.slug,
        tone: opts.assistant.tone,
        instructions: agenteDelAsistente?.body ?? null,
      }),
    };
  }

  const planActive = opts.assistant ? false : planModeFromRows(filas);
  const preferred = preferredProviderFrom(filas.at(-1)?.transcript, Date.now());
  const defaultProvider = resolveRoleProviders(mode === "dynamis" ? "odyssey" : "agent", process.env)[0]?.id ?? "deepinfra";

  return {
    messages: prefix,
    brain: {
      tools,
      requestId: opts.projectId,
      esfuerzoDelTurno: opts.effortPin,
      esfuerzoDelUsuario,
      mode,
    },
    planActive,
    provider: preferred ?? defaultProvider,
    turnInProgress: false,
  };
}

// Only the workspace's browser session: the phone has no side questions.
export async function POST(req: Request): Promise<Response> {
  if (process.env.OPENLEN_AGENT === "0") {
    return jsonError(503, "agent disabled", "disabled");
  }
  const speakerId = (await auth())?.user?.id;
  if (!speakerId) return jsonError(401, "unauthorized", "unauthorized");

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "invalid request body", "invalid_body");
  const body = parsed.data;

  // Access check: side questions aren't available when viewing read-only.
  const acceso = await accesoAlProyecto(body.projectId, speakerId);
  if (!acceso) return jsonError(404, "project not found", "not_found");
  if (!puede(acceso.rol, "editar")) {
    return jsonError(403, "side questions are not available in read-only mode", "solo_lectura");
  }

  const isMember = acceso.rol !== "dueno";
  const ownerId = isMember ? acceso.duenoId : speakerId;
  if (isMember && !(await cabeEnElTope(body.projectId, 1))) {
    return jsonError(402, "the project's monthly limit for members is used up", "tope_de_miembros");
  }

  let assistant: AssistantRow | null = null;
  if (body.assistantId) {
    if (!assistantsEnabled()) return jsonError(404, "assistants are off", "assistants_off");
    const found = await assistantById(body.assistantId).catch(() => null);
    if (!found || found.personId !== speakerId || found.homeProjectId !== body.projectId) {
      return jsonError(404, "assistant not found", "not_found");
    }
    assistant = found;
  }

  const chatRow = await resolveChat(
    { projectId: body.projectId, assistantId: assistant?.id ?? null },
    body.conversationId,
    speakerId,
  ).catch(() => null);
  if (!chatRow) return jsonError(404, "chat not found", "chat_not_found");

  const free = body.mode === "free" && !assistant;
  if (free) {
    const standing = await freeStanding(speakerId);
    const why = !standing ? "free_off" : standing.needsEmail ? "free_email" : standing.spent;
    if (why) return jsonError(402, "the free Len can't answer now", why);
  }
  const creditState = await getCreditState(ownerId);
  if (!free && creditState.balance < 1) {
    return jsonError(402, noCreditsMessage(creditState, "existing"), "no_credits");
  }

  if (!claimSideQuestionSlot(chatRow.id)) {
    return jsonError(429, "a side question is already running in this chat", "side_question_busy");
  }

  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      releaseSideQuestionSlot(chatRow.id);
    }
  };

  try {
    const effortRaw = body.esfuerzo?.trim().toLowerCase() ?? "";
    const effortPin = ESFUERZOS.find((e) => e === effortRaw) ?? null;

    const cached = getSideQuestionPrefix(chatRow.id, body.projectId, speakerId);
    const resolved =
      cached ??
      (await buildFallbackPrefix({
        projectId: body.projectId,
        conversationId: chatRow.id,
        ownerId,
        speakerId,
        isMember,
        assistant,
        pageSlug: body.page ?? null,
        effortPin,
        requestedMode: body.mode,
        locale: body.idioma,
        timeZone: body.zonaHoraria,
        reqUrl: req.url,
        signal: req.signal,
      }));

    if (resolved instanceof Response) {
      release();
      return resolved;
    }

    const roleName = resolved.brain.mode === "dynamis" ? "odyssey" : "agent";
    const missingKey =
      resolveRoleProviders(roleName, process.env).length > 0
        ? null
        : faltaCredencial(credencialDelTurno());
    if (missingKey) {
      release();
      return jsonError(500, missingKey, "missing_credentials");
    }

    const fullMessages = buildSideQuestionMessages({
      prefix: resolved.messages,
      ...(body.history ? { history: body.history } : {}),
      question: body.question,
    });
    const wireMessages = planInHistoryEnabled()
      ? fullMessages
      : withPlanSection(fullMessages, resolved.planActive);

    const abort = new AbortController();
    const onReqAbort = () => abort.abort();
    if (req.signal.aborted) abort.abort();
    else req.signal.addEventListener("abort", onReqAbort, { once: true });

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const brain = createAgentBrain({
          ...resolved.brain,
          signal: abort.signal,
          preferredProvider: resolved.provider,
        });
        let rawText = "";
        let inputTokens = 0;
        let outputTokens = 0;
        let cachedTokens = 0;
        let thinkingTokens = 0;
        // Charged ONCE, however the answer ends: finished, ended by a model error, or cut off by the client.
        // What the provider already spent is paid either way, or closing the panel mid-answer would be free.
        let settled: Promise<number> | null = null;
        const settle = (outcome: "ok" | "error" | "cancelled"): Promise<number> => {
          settled ??= (async () => {
          let chargedCentis = 0;
          // Providers report usage only at the end of the stream: an answer cut off after its text started
          // has none. Then the read prefix is estimated as cached input (it is the cached prefix by design)
          // and what was streamed as output — the low side of what the provider billed, never more.
          if (inputTokens === 0 && outputTokens === 0 && rawText.length > 0) {
            const prefix = estimateTokens(wireMessages);
            inputTokens = prefix;
            cachedTokens = prefix;
            outputTokens = Math.ceil(rawText.length / CHARS_PER_TOKEN);
          }
          if (inputTokens > 0 || outputTokens > 0) {
            const rate = brain.creditRate();
            const billed = billedUsage(
              { inputTokens, outputTokens, cachedTokens, thinkingTokens },
              brain.billingAdjustment(),
            );
            chargedCentis = creditsForTurnMode(resolved.brain.mode ?? "len", billed, rate, servedByOf(brain));
            const listCentis = creditsForUsage(inputTokens, outputTokens, rate, cachedTokens);
            const ran = brain.providersUsed();
            const at = new Date();
            const uses: LedgerUse[] =
              ran.length > 0
                ? ran.map((r) => ({
                    provider: r.provider,
                    model: r.model,
                    inputTokens: r.inputTokens,
                    cachedTokens: r.cachedTokens,
                    outputTokens: r.outputTokens,
                    reasoningTokens: r.thinkingTokens,
                    at,
                  }))
                : [
                    {
                      provider: brain.lastProvider(),
                      model: brain.modelId,
                      inputTokens,
                      cachedTokens,
                      outputTokens,
                      reasoningTokens: thinkingTokens,
                      at,
                    },
                  ];
            const entry: LedgerEntry = {
              surface: "side_question",
              outcome,
              projectId: body.projectId,
              actorId: isMember ? speakerId : null,
              refId: chatRow.id,
              listCenticredits: listCentis,
              uses,
            };
            if (free) {
              await chargeFree(speakerId, chargedCentis, entry);
              chargedCentis = 0;
              return 0;
            }
            await chargeCredits(ownerId, chargedCentis, entry).catch((err: unknown) => {
              console.warn("[side-question] charge failed", err);
            });
            if (isMember && chargedCentis > 0) {
              await sumarGasto(body.projectId, speakerId, chargedCentis).catch(() => {});
            }
          }
          return chargedCentis;
          })();
          return settled;
        };

        try {
          controller.enqueue(encodeSse("started", { conversationId: chatRow.id }));
          for await (const ev of streamWithRetry(() => brain.closeOut(wireMessages), { signal: abort.signal })) {
            if (ev.type === "text_delta" && ev.text) {
              rawText += ev.text;
              controller.enqueue(encodeSse("text", { delta: ev.text }));
            } else if (ev.type === "usage") {
              inputTokens += ev.inputTokens;
              outputTokens += ev.outputTokens;
              cachedTokens += ev.cachedTokens ?? 0;
              thinkingTokens += ev.thinkingTokens ?? 0;
            } else if (ev.type === "done" && ev.stopReason.kind === "error") {
              controller.enqueue(
                encodeSse("error", {
                  message: ev.stopReason.error,
                  code: ev.stopReason.code ?? "model_error",
                }),
              );
              await settle("error");
              controller.close();
              return;
            }
          }

          const finalized = finalizeSideQuestionAnswer(rawText);
          if (finalized.appendedNotice && rawText.trim()) {
            const suffix = finalized.response.slice(rawText.trim().length);
            if (suffix) controller.enqueue(encodeSse("text", { delta: suffix }));
          }

          const chargedCentis = await settle("ok");

          controller.enqueue(
            encodeSse("done", {
              response: finalized.response,
              conversationId: chatRow.id,
              centicredits: chargedCentis,
            }),
          );
          controller.close();
        } catch (err) {
          if (!abort.signal.aborted) {
            const message = err instanceof Error ? err.message : "Side question failed";
            try {
              controller.enqueue(encodeSse("error", { message, code: "internal_error" }));
              controller.close();
            } catch {
              /* stream already closed */
            }
          } else {
            try {
              controller.close();
            } catch {
              /* stream already closed */
            }
          }
        } finally {
          await settle(abort.signal.aborted ? "cancelled" : "error");
          req.signal.removeEventListener("abort", onReqAbort);
          release();
        }
      },
      cancel() {
        abort.abort();
        release();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
      },
    });
  } catch (err) {
    release();
    throw err;
  }
}
