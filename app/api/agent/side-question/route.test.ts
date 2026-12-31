import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  accesoAlProyecto: vi.fn(),
  puede: vi.fn(),
  resolveChat: vi.fn(),
  getCreditState: vi.fn(),
  chargeCredits: vi.fn(),
  sumarGasto: vi.fn(),
  resolveRoleProviders: vi.fn(),
  credencialDelTurno: vi.fn(),
  createAgentBrain: vi.fn(),
  streamWithRetry: vi.fn(),
}));

const freeLen = vi.hoisted(() => ({ freeStanding: vi.fn(async (_p: string): Promise<unknown> => null), chargeFree: vi.fn(async () => {}) }));
vi.mock("@/lib/agent/free-len/turn", () => freeLen);
vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/projects/acceso", () => ({
  accesoAlProyecto: mocks.accesoAlProyecto,
  puede: mocks.puede,
}));
vi.mock("@/lib/agent-chats/store", () => ({ resolveChat: mocks.resolveChat }));
vi.mock("@/lib/credits", () => ({
  getCreditState: mocks.getCreditState,
  chargeCredits: mocks.chargeCredits,
  creditsForUsage: (inp: number, out: number) => Math.max(1, Math.round((inp + out) / 100)),
  creditsForTurnMode: (mode: string, u: { inputTokens: number; outputTokens: number }) => (mode === "mini" ? 3 : Math.max(1, Math.round((u.inputTokens + u.outputTokens) / 100))),
  noCreditsMessage: () => "Sin créditos",
}));
vi.mock("@/lib/projects/miembros", () => ({
  cabeEnElTope: async () => true,
  sumarGasto: mocks.sumarGasto,
}));
vi.mock("@/lib/ai/providers", () => ({ resolveRoleProviders: mocks.resolveRoleProviders }));
vi.mock("@/lib/ai/turn-credentials", () => ({
  credencialDelTurno: mocks.credencialDelTurno,
  faltaCredencial: () => "missing key",
}));
vi.mock("@/lib/agent/brain", () => ({ createAgentBrain: mocks.createAgentBrain }));
vi.mock("@/lib/agent/retry", () => ({ streamWithRetry: mocks.streamWithRetry }));

import type { Message } from "@/lib/ai-gateway";
import {
  claimSideQuestionSlot,
  resetSideQuestionCacheForTests,
  setWarmSideQuestionSnapshot,
  type SideQuestionBrainSpec,
} from "@/lib/agent/side-question-cache";
import { SIDE_QUESTION_REMINDER } from "@/lib/agent/side-question";
import { POST } from "./route";

describe("POST /api/agent/side-question", () => {
  const prefixMessages: Message[] = [
    { role: "system", content: "Cached system prompt" },
    { role: "user", content: "Crea una tienda de café" },
    { role: "assistant", content: "He creado la portada con paleta cálida." },
  ];
  const closeOutCalls: Message[][] = [];
  const brainSpec: SideQuestionBrainSpec = {
    tools: [{ name: "Read", description: "read", parameters: {} }],
    requestId: "req-1",
    esfuerzoDelTurno: null,
    esfuerzoDelUsuario: "auto",
    mode: "len",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    closeOutCalls.length = 0;
    resetSideQuestionCacheForTests();

    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });
    mocks.accesoAlProyecto.mockResolvedValue({
      projectId: "proj-1",
      duenoId: "user-1",
      rol: "dueno",
    });
    mocks.puede.mockImplementation((rol: string) => rol === "dueno" || rol === "editor");
    mocks.resolveChat.mockResolvedValue({ id: "chat-1", projectId: "proj-1", assistantId: null });
    mocks.getCreditState.mockResolvedValue({
      balance: 100,
      centicredits: 10_000,
      plan: "pro",
      refillsAt: null,
    });
    mocks.chargeCredits.mockResolvedValue(undefined);
    mocks.sumarGasto.mockResolvedValue(undefined);
    mocks.resolveRoleProviders.mockReturnValue([{ id: "deepinfra" }]);
    mocks.credencialDelTurno.mockReturnValue("sk-test");
    mocks.createAgentBrain.mockImplementation(() => ({
      modelId: "deepseek-v3.2",
      closeOut: (messages: Message[]) => {
        closeOutCalls.push(messages);
        return (async function* () {
          yield { type: "text_delta" as const, text: "Usé una paleta " };
          yield { type: "text_delta" as const, text: "terracota y crema." };
          yield {
            type: "usage" as const,
            inputTokens: 1200,
            outputTokens: 18,
            cachedTokens: 1180,
            thinkingTokens: 0,
          };
        })();
      },
      creditRate: () => ({ inputPerMillion: 20, cachedInputPerMillion: 2, outputPerMillion: 80 }),
      billingAdjustment: () => ({ minus: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0 }, extraCached: 0 }),
      providersUsed: () => [
        {
          provider: "deepinfra" as const,
          model: "deepseek-v3.2",
          inputTokens: 1200,
          cachedTokens: 1180,
          outputTokens: 18,
          thinkingTokens: 0,
        },
      ],
      lastProvider: () => "deepinfra" as const,
    }));
    mocks.streamWithRetry.mockImplementation((factory: () => AsyncIterable<unknown>) => factory());
  });

  it("🔴 a question about a Len Spark answer is charged at cost, its list value kept", async () => {
    setWarmSideQuestionSnapshot("chat-1", { projectId: "proj-1", speakerId: "user-1", brain: { ...brainSpec, mode: "mini" }, messages: prefixMessages, planActive: false, provider: "deepinfra" });
    const res = await POST(new Request("http://localhost/api/agent/side-question", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: "proj-1", conversationId: "chat-1", question: "¿Qué colores?" }) }));
    await res.text();
    expect(mocks.chargeCredits).toHaveBeenCalledWith("user-1", 3, expect.objectContaining({ surface: "side_question", listCenticredits: 12 }));
  });

  it("🔴 on the free Len it takes no credits, and with its limit spent it is refused before the model", async () => {
    mocks.getCreditState.mockResolvedValue({ balance: 0, centicredits: 0, plan: "free", refillsAt: null });
    const ask = () => {
      setWarmSideQuestionSnapshot("chat-1", { projectId: "proj-1", speakerId: "user-1", brain: { ...brainSpec, mode: "mini" }, messages: prefixMessages, planActive: false, provider: "deepinfra" });
      return POST(new Request("http://localhost/api/agent/side-question", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: "proj-1", conversationId: "chat-1", question: "¿Qué colores?", mode: "free" }) }));
    };
    freeLen.freeStanding.mockResolvedValueOnce({ needsEmail: false, spent: null });
    await (await ask()).text();
    expect(freeLen.chargeFree).toHaveBeenCalledWith("user-1", 3, expect.objectContaining({ surface: "side_question" }));
    expect(mocks.chargeCredits).not.toHaveBeenCalled();

    mocks.createAgentBrain.mockClear();
    freeLen.freeStanding.mockResolvedValueOnce({ needsEmail: false, spent: "free_window" });
    const refused = await ask();
    expect(refused.status).toBe(402);
    expect(await refused.json()).toMatchObject({ code: "free_window" });
    expect(mocks.createAgentBrain).not.toHaveBeenCalled();
  });

  it("reuses the cached conversation prefix with brain.closeOut, streams SSE, and charges side_question", async () => {
    setWarmSideQuestionSnapshot("chat-1", {
      projectId: "proj-1",
      speakerId: "user-1",
      brain: brainSpec,
      messages: prefixMessages,
      planActive: false,
      provider: "deepinfra",
    });

    const req = new Request("http://localhost/api/agent/side-question", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: "proj-1",
        conversationId: "chat-1",
        question: "¿Qué colores elegiste?",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const sseText = await res.text();

    expect(sseText).toContain("event: started");
    expect(sseText).toContain('"conversationId":"chat-1"');
    expect(sseText).toContain("Usé una paleta ");
    expect(sseText).toContain("event: done");
    expect(sseText).toContain('"response":"Usé una paleta terracota y crema."');

    // Exact prefix preserved for KV cache hit, followed by the side question with <system-reminder>.
    expect(closeOutCalls).toHaveLength(1);
    const sent = closeOutCalls[0]!;
    expect(sent.slice(0, 3)).toEqual(prefixMessages);
    expect(sent[3]?.role).toBe("user");
    expect(sent[3]?.content).toContain("¿Qué colores elegiste?");
    expect(sent[3]?.content).toContain(SIDE_QUESTION_REMINDER);

    expect(mocks.chargeCredits).toHaveBeenCalledTimes(1);
    expect(mocks.chargeCredits.mock.calls[0]?.[0]).toBe("user-1");
    expect(mocks.chargeCredits.mock.calls[0]?.[2]).toMatchObject({
      surface: "side_question",
      projectId: "proj-1",
      refId: "chat-1",
    });
  });

  it("charges once what the provider spent when the answer ends in a model error before its usage", async () => {
    setWarmSideQuestionSnapshot("chat-1", {
      projectId: "proj-1",
      speakerId: "user-1",
      brain: brainSpec,
      messages: prefixMessages,
      planActive: false,
      provider: "deepinfra",
    });
    const base = mocks.createAgentBrain.getMockImplementation()!;
    mocks.createAgentBrain.mockImplementationOnce((...args: unknown[]) => ({
      ...(base as (...a: unknown[]) => Record<string, unknown>)(...args),
      closeOut: () =>
        (async function* () {
          yield { type: "text_delta" as const, text: "Usé una paleta " };
          yield { type: "done" as const, stopReason: { kind: "error" as const, error: "upstream reset" } };
        })(),
      providersUsed: () => [],
    }));

    const res = await POST(
      new Request("http://localhost/api/agent/side-question", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "proj-1", conversationId: "chat-1", question: "¿Qué colores elegiste?" }),
      }),
    );
    const sseText = await res.text();
    expect(sseText).toContain("event: error");
    expect(mocks.chargeCredits).toHaveBeenCalledTimes(1);
    expect(mocks.chargeCredits.mock.calls[0]?.[1]).toBeGreaterThan(0);
    expect(mocks.chargeCredits.mock.calls[0]?.[2]).toMatchObject({ surface: "side_question", outcome: "error" });
  });

  it("refuses read-only viewers with 403 solo_lectura", async () => {
    mocks.accesoAlProyecto.mockResolvedValueOnce({
      projectId: "proj-1",
      duenoId: "owner-9",
      rol: "lector",
    });

    const req = new Request("http://localhost/api/agent/side-question", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: "proj-1",
        question: "¿Qué hace esto?",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: "solo_lectura" });
  });

  it("returns 429 side_question_busy if another side question is already streaming on the same chat", async () => {
    expect(claimSideQuestionSlot("chat-1")).toBe(true);

    const req = new Request("http://localhost/api/agent/side-question", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: "proj-1",
        conversationId: "chat-1",
        question: "Otra pregunta a la vez",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(429);
    await expect(res.json()).resolves.toMatchObject({ code: "side_question_busy" });
  });
});
