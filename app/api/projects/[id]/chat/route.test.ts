import { describe, it, expect, vi, beforeEach } from "vitest";

// Lo que esta prueba sujeta es el ESQUEMA: qué campos de la tarjeta sobreviven
// la validación y llegan a `appendChatMessage`. La base, la sesión y la
// comprobación de propiedad se simulan; el guardado se espía.
// Compartir el proyecto: aquí quien pide es el dueño (ver acceso-de-prueba.ts).
vi.mock("@/lib/projects/acceso", () => import("@/lib/projects/acceso-de-prueba"));
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("drizzle-orm", () => ({ and: vi.fn(), eq: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: "p1" }] }) }) }),
  },
  schema: { projects: { id: "id", userId: "userId" } },
}));
vi.mock("@/lib/projects/chat", () => ({
  appendChatMessage: vi.fn(),
  updateChatMessageStatus: vi.fn(),
  getChatMessages: vi.fn(),
  CHAT_LIMIT: 50,
}));
// The person's own assistant (spec local 2026-11-06-asistente-propio): «load earlier» in its place.
const asistentes = vi.hoisted(() => ({ assistantById: vi.fn(async (_id: string): Promise<unknown> => null) }));
vi.mock("@/lib/assistants/store", () => asistentes);
// THE CHATS (spec local 2026-11-28-varios-chats-como-claude-code): Len's fallback «c-len»; «c-other» another Len chat
// of p1; «hers» Lucía's, a1's, a chat the agent's own fallback finds.
vi.mock("@/lib/agent-chats/store", () => ({
  findFallbackChat: async (o: { assistantId: string | null }) => ({ id: o.assistantId ? "hers" : "c-len" }),
  fallbackChat: async () => ({ id: "c-len" }),
  resolveChat: async (_o: unknown, id: string) => (id === "c-other" ? { id } : null),
}));
vi.mock("@/lib/agent-chats/access", () => ({
  chatForRequest: async (_p: string, id: string) => (id === "c-other" ? { id, projectId: "p1", assistantId: null } : null),
}));

import { GET, POST } from "./route";
import { appendChatMessage, getChatMessages } from "@/lib/projects/chat";
import { auth } from "@/auth";

const turno = (actions: unknown[]) => ({
  id: "t1",
  userText: "cambia el titular",
  assistantReasoning: "Hecho.",
  status: "applied",
  actions,
});

const guardar = (body: unknown) =>
  POST(
    new Request("http://x/api/projects/p1/chat", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "p1" }) },
  );

/** La primera tarjeta tal y como se le pasó a `appendChatMessage`. */
const guardada = () => vi.mocked(appendChatMessage).mock.calls[0]![2].actions![0]!;

describe("POST /api/projects/[id]/chat — lo que la tarjeta conserva al guardarse", () => {
  beforeEach(() => {
    vi.mocked(appendChatMessage).mockReset();
    vi.mocked(auth).mockResolvedValue({ user: { id: "u1" } } as never);
  });

  // Spec local 2026-11-28-varios-chats-como-claude-code: an old tab names no chat.
  it("POST /api/projects/[id]/chat without conversationId writes into the fallback chat; with one, into it", async () => {
    expect((await guardar(turno([]))).status).toBe(200);
    expect(vi.mocked(appendChatMessage).mock.calls[0]!.slice(0, 2)).toEqual(["p1", "c-len"]);
    expect((await guardar({ ...turno([]), conversationId: "c-other" })).status).toBe(200);
    expect(vi.mocked(appendChatMessage).mock.calls[1]!.slice(0, 2)).toEqual(["p1", "c-other"]);
    expect((await guardar({ ...turno([]), conversationId: "nope" })).status).toBe(404);
  });

  it("🔴 la observación y el recuento de páginas LLEGAN a guardarse", async () => {
    const res = await guardar(
      turno([
        {
          tool: "verificar_diseno",
          status: "done",
          summary: "ok",
          observacion: "Inicio: el formulario sólo muestra placeholders.",
          paginasMiradas: 1,
          paginasTocadas: 2,
        },
      ]),
    );
    expect(res.status).toBe(200);
    expect(guardada()).toMatchObject({
      observacion: "Inicio: el formulario sólo muestra placeholders.",
      paginasMiradas: 1,
      paginasTocadas: 2,
    });
  });

  it("🔴 pieza 3: las preguntas con sus opciones y la respuesta del dueño LLEGAN a guardarse, recortadas", async () => {
    const preguntas = [{ id: "plazo", question: "¿Cuánto tarda?", options: [{ label: "48 horas (Recommended)", description: "Lo de tu ficha." }], multiSelect: false }];
    const res = await guardar(
      turno([{ tool: "ask_user_question", status: "done", summary: "", pregunta: "¿Cuánto tarda?", preguntas, respuesta: "x".repeat(500) }]),
    );
    expect(res.status).toBe(200);
    expect(guardada()).toMatchObject({ preguntas });
    expect(guardada().respuesta).toHaveLength(200);
  });

  it("ALINEAR · la marca de «cancelada» llega a guardarse", async () => {
    const res = await guardar(turno([{ tool: "exit_plan_mode", status: "done", summary: "", preguntas: [{ id: "plan-review", question: "?" }], dismissed: true }]));
    expect(res.status).toBe(200);
    expect(guardada()).toMatchObject({ dismissed: true });
  });

  it("🔴 pieza 7: la intención de la pregunta (la revisión del plan) llega a guardarse; una que no vale se cae", async () => {
    const revision = { id: "plan-review", question: "Approve this plan and leave plan mode?", intent: { kind: "plan-review", plan: "# Reseñas" } };
    const res = await guardar(
      turno([
        { tool: "exit_plan_mode", status: "done", summary: "", preguntas: [revision], respuesta: "Approve" },
        { tool: "enter_plan_mode", status: "done", summary: "", preguntas: [{ id: "plan-mode", question: "¿Planear?", intent: { kind: "otra" } }] },
      ]),
    );
    expect(res.status).toBe(200);
    const acciones = vi.mocked(appendChatMessage).mock.calls[0]![2].actions!;
    expect(acciones[0]!.preguntas![0]).toMatchObject({ intent: { kind: "plan-review", plan: "# Reseñas" } });
    // `undefined`: el JSON de la fila no la lleva.
    expect(acciones[1]!.preguntas![0]!.intent).toBeUndefined();
  });

  it("🔴 EDGE FUNCTIONS: la intención de los secretos llega a guardarse (la tarjeta se pinta igual al recargar), SIN campos de más", async () => {
    const pide = {
      id: "secrets",
      question: "Enter the secret values for: STRIPE_SECRET_KEY.",
      intent: { kind: "secrets", secrets: [{ name: "STRIPE_SECRET_KEY", description: "Para cobrar", url: "https://dashboard.stripe.com/test/apikeys", value: "sk_test_NO" }] },
    };
    const res = await guardar(turno([{ tool: "request_secrets", status: "done", summary: "", preguntas: [pide], respuesta: "STRIPE_SECRET_KEY saved in: draft" }]));
    expect(res.status).toBe(200);
    const acciones = vi.mocked(appendChatMessage).mock.calls[0]![2].actions!;
    expect(acciones[0]!.preguntas![0]!.intent).toEqual({
      kind: "secrets",
      secrets: [{ name: "STRIPE_SECRET_KEY", description: "Para cobrar", url: "https://dashboard.stripe.com/test/apikeys" }],
    });
    expect(JSON.stringify(acciones)).not.toContain("sk_test_NO");
  });

  it("🔴 la lista de todo_write LLEGA a guardarse, recortada y sin tirar el turno", async () => {
    const res = await guardar(
      turno([
        {
          tool: "todo_write",
          status: "done",
          summary: "",
          todos: [{ content: "Inicio", status: "completed" }, { content: "x".repeat(900), status: "pending" }, { content: 3 }],
        },
      ]),
    );
    expect(res.status).toBe(200);
    expect(guardada().todos).toEqual([
      { content: "Inicio", status: "completed" },
      { content: "x".repeat(200), status: "pending" },
    ]);
  });

  it("present: los ficheros entregados LLEGAN a guardarse, y uno mal formado se cae sin 400", async () => {
    const delivered = [{ name: "inventario.xlsx", url: "/api/projects/p1/deliveries/t1/ab12cd34-inventario.xlsx", size: 5 }];
    const res = await guardar(turno([{ tool: "present", status: "done", summary: "", delivered: [...delivered, { name: "x", url: "javascript:1", size: 1 }] }]));
    expect(res.status).toBe(200);
    expect(guardada().delivered).toEqual(delivered);
  });

  it("lo que vio Len: las capturas del paso LLEGAN a guardarse, y una que no es nuestra se cae sin 400", async () => {
    const screenshots = [
      "https://uploads.openlen.com/uploads/p1/screenshot-0123456789abcdef0123456789abcdef.jpg",
      "/uploads/uploads/p1/screenshot-fedcba9876543210fedcba9876543210.jpg",
    ];
    const res = await guardar(turno([{ tool: "view_page", status: "done", summary: "", screenshots: [...screenshots, "javascript:1", "https://evil.test/x.jpg"] }]));
    expect(res.status).toBe(200);
    expect(guardada().screenshots).toEqual(screenshots);
  });

  it("the pages Len looked at reach the row, and a malformed one drops without a 400", async () => {
    const sources = [{ url: "https://es.wikipedia.org/wiki/Pan", title: "Pan" }];
    const res = await guardar(turno([{ tool: "web_search", status: "done", summary: "pan", sources: [...sources, { url: "javascript:1", title: "x" }, 3] }]));
    expect(res.status).toBe(200);
    expect(guardada().sources).toEqual(sources);
  });

  it("the places map reaches the row, and a malformed place drops without a 400", async () => {
    const place = { id: "1", name: "Panadería", lat: 1.5, lng: 2, mapsUrl: "https://maps.google.com/?cid=1" };
    const raw = { query: "pan", places: [{ ...place, website: "javascript:1" }, { ...place, mapsUrl: "javascript:1" }, 3] };
    const res = await guardar(turno([{ tool: "search_places", status: "done", summary: "pan", placesMap: raw }]));
    expect(res.status).toBe(200);
    expect(guardada().placesMap).toEqual({ query: "pan", places: [place] });
  });

  it("a subagent's launch: its run reaches the row, and a malformed one drops without a 400", async () => {
    const res = await guardar(turno([
      { tool: "subagent", status: "done", summary: "Find", subagent: { id: "r1", preset: "Explore" } },
      { tool: "subagent", status: "done", summary: "Bad", subagent: { id: "../x", preset: "Explore" } },
    ]));
    expect(res.status).toBe(200);
    const guardadas = vi.mocked(appendChatMessage).mock.calls[0]![2].actions!;
    expect(guardadas[0]!.subagent).toEqual({ id: "r1", preset: "Explore" });
    expect(guardadas[1]!.subagent).toBeUndefined();
  });

  it("LOS VISUALES: el visual de show_widget y su punto del texto LLEGAN a guardarse", async () => {
    const widget = { title: "visits_week", loadingMessages: ["Contando"], code: "<p>a</p>" };
    const res = await guardar(turno([{ tool: "show_widget", status: "done", summary: "", widget, textOffset: 5 }]));
    expect(res.status).toBe(200);
    expect(guardada().widget).toEqual(widget);
    expect(guardada().textOffset).toBe(5);
  });

  it("LOS VISUALES: un visual demasiado largo se guarda SIN visual, y el turno no da 400", async () => {
    const res = await guardar(
      turno([{ tool: "show_widget", status: "done", summary: "", widget: { title: "x", loadingMessages: [], code: "a".repeat(60_001) }, textOffset: -3 }]),
    );
    expect(res.status).toBe(200);
    expect(guardada().widget).toBeUndefined();
    expect(guardada().textOffset).toBeUndefined();
  });

  it("una observación larga se RECORTA y el turno se guarda igual", async () => {
    const res = await guardar(
      turno([{ tool: "verificar_diseno", status: "done", summary: "ok", observacion: "x".repeat(5000) }]),
    );
    expect(res.status).toBe(200);
    expect(guardada().observacion).toHaveLength(1000);
  });

  it("un recuento suelto se descarta, sin tirar el turno", async () => {
    const res = await guardar(
      turno([{ tool: "verificar_diseno", status: "done", summary: "ok", paginasMiradas: 1 }]),
    );
    expect(res.status).toBe(200);
    expect(guardada()).not.toHaveProperty("paginasMiradas");
    expect(guardada()).not.toHaveProperty("paginasTocadas");
  });

  // 🔴 El turno de la comprobación en el navegador (2026-09-22) tuvo 14
  // tarjetas y este guardado respondió 400 «Array must contain at most 12
  // element(s)»: el navegador no guardó nada. En producción, 2 de los 22 turnos
  // con tarjetas de los 14 días anteriores pasaban de 12.
  const tarjetas = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ tool: "editar_texto", status: "done", summary: `paso ${i + 1}` }));

  it("🔴 un turno de 14 tarjetas se guarda entero", async () => {
    const res = await guardar(turno(tarjetas(14)));
    expect(res.status).toBe(200);
    expect(vi.mocked(appendChatMessage).mock.calls[0]![2].actions).toHaveLength(14);
  });

  // 🔴 El turno de producción del 2026-09-28 (Len 2.0, sin tope de pasos) hizo
  // 93 llamadas; se guardaron 40 y, al recargar, la lista acababa en la tarjeta
  // roja de la llamada 40 aunque el turno terminó bien.
  it("🔴 un turno de 93 tarjetas se guarda entero, la última incluida", async () => {
    const res = await guardar(turno(tarjetas(93)));
    expect(res.status).toBe(200);
    const guardadas = vi.mocked(appendChatMessage).mock.calls[0]![2].actions!;
    expect(guardadas).toHaveLength(93);
    expect(guardadas.at(-1)!.summary).toBe("paso 93");
  });

  it("uno de más de 200 tarjetas ya no tira el turno con un 400", async () => {
    const res = await guardar(turno(tarjetas(250)));
    expect(res.status).toBe(200);
    expect(vi.mocked(appendChatMessage).mock.calls[0]![2].actions).toHaveLength(250);
  });

  it("uno desmesurado se RECORTA a 1000 en vez de tirar el turno", async () => {
    const res = await guardar(turno(tarjetas(1005)));
    expect(res.status).toBe(200);
    const guardadas = vi.mocked(appendChatMessage).mock.calls[0]![2].actions!;
    expect(guardadas).toHaveLength(1000);
    expect(guardadas[0]!.summary).toBe("paso 1");
  });

  // N41: la roja guarda el motivo del DUEÑO (código + datos), o al recargar
  // volvería a decir «falló» a secas.
  it("🔴 el motivo del dueño de una roja LLEGA a guardarse", async () => {
    const res = await guardar(
      turno([{ tool: "publish", status: "error", summary: "x", ownerReason: { code: "address_invalid", address: "mi negocio" } }]),
    );
    expect(res.status).toBe(200);
    expect(guardada().ownerReason).toEqual({ code: "address_invalid", address: "mi negocio" });
  });

  it("un motivo del dueño con un código desconocido se QUITA, sin tirar el turno", async () => {
    const res = await guardar(turno([{ tool: "publish", status: "error", summary: "x", ownerReason: { code: "inventado" } }]));
    expect(res.status).toBe(200);
    expect(guardada().ownerReason).toBeUndefined();
  });

  it("BRAZO DE CONTROL: una tarjeta sin los campos nuevos se guarda como antes, sin claves añadidas", async () => {
    const res = await guardar(turno([{ tool: "editar_pagina", status: "done", summary: "titular", edits: 1 }]));
    expect(res.status).toBe(200);
    expect(guardada()).toEqual({ tool: "editar_pagina", status: "done", summary: "titular", edits: 1 });
  });
});

// A11: el chat enseña la conversación entera; lo de antes de las 50 que trae el
// proyecto se pide al subir, de 50 en 50.
describe("GET /api/projects/[id]/chat?before= — lo de antes, por páginas", () => {
  const turnoEn = (i: number) => ({ id: `t${i}`, userText: "x", assistantReasoning: "", status: "applied" as const, appliedAt: i });
  const pedir = (query: string) => GET(new Request(`http://x/api/projects/p1/chat${query}`), { params: Promise.resolve({ id: "p1" }) });
  beforeEach(() => {
    vi.mocked(getChatMessages).mockReset();
    vi.mocked(auth).mockResolvedValue({ user: { id: "u1" } } as never);
  });

  it("🔴 pide una de más para saber si queda algo y devuelve las 50 de antes de `before`", async () => {
    vi.mocked(getChatMessages).mockResolvedValue(Array.from({ length: 51 }, (_, k) => turnoEn(k)));
    const res = await pedir("?before=t51");
    expect(res.status).toBe(200);
    expect(vi.mocked(getChatMessages).mock.calls[0]).toEqual(["p1", { conversationId: "c-len", before: "t51", limit: 51 }]);
    const body = (await res.json()) as { turns: { id: string }[]; hasMore: boolean };
    expect(body.hasMore).toBe(true);
    expect(body.turns.map((t) => t.id)).toEqual(Array.from({ length: 50 }, (_, k) => `t${k + 1}`));
  });

  it("🔴 al llegar a la primera, hasMore es falso", async () => {
    vi.mocked(getChatMessages).mockResolvedValue([turnoEn(1), turnoEn(2)]);
    const body = (await (await pedir("?before=t3&limit=10")).json()) as { turns: unknown[]; hasMore: boolean };
    expect(vi.mocked(getChatMessages).mock.calls[0]![1]).toEqual({ conversationId: "c-len", before: "t3", limit: 11 });
    expect(body).toEqual({ turns: [turnoEn(1), turnoEn(2)], hasMore: false });
  });

  it("sin `before` (o uno de más de 100 caracteres) es un 400; sin sesión, 401", async () => {
    expect((await pedir("")).status).toBe(400);
    expect((await pedir(`?before=${"x".repeat(101)}`)).status).toBe(400);
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await pedir("?before=t3")).status).toBe(401);
    expect(getChatMessages).not.toHaveBeenCalled();
  });

  it("the person's own assistant: its conversation, only for its person and its project", async () => {
    vi.mocked(getChatMessages).mockResolvedValue([turnoEn(1)]);
    asistentes.assistantById.mockImplementation(async (id: string) =>
      id === "a1" ? { id: "a1", personId: "u1", homeProjectId: "p1" } : id === "a2" ? { id: "a2", personId: "u2", homeProjectId: "p1" } : { id, personId: "u1", homeProjectId: "p9" },
    );
    expect((await pedir("?before=t3&conversation=assistant%3Aa1")).status).toBe(200);
    expect(vi.mocked(getChatMessages).mock.calls.at(-1)).toEqual(["p1", { conversationId: "hers", before: "t3", limit: 51 }]);
    vi.mocked(getChatMessages).mockClear();
    expect((await pedir("?before=t3&conversation=assistant%3Aa2")).status).toBe(404);
    expect((await pedir("?before=t3&conversation=assistant%3Aa3")).status).toBe(404);
    // Another id: a chat the caller may use (c-other), or 404.
    expect((await pedir("?before=t3&conversation=c_archivada")).status).toBe(404);
    expect(getChatMessages).not.toHaveBeenCalled();
  });
});
