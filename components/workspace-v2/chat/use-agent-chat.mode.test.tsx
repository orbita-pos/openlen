// THE MODE THE CHAT OFFERS AND SENDS (spec local 2026-12-18-len-mini): `GET /api/agent/esfuerzo` says which of
// Len mini and Len Odyssey this person has; the hook lists them after Len, sends the chosen one with the turn
// (Len sends none, as it always did), and drops a Len mini that the server does not offer. Same harness as
// use-agent-chat.assistant.test.tsx.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({
  useTranslations: () => (clave: string) => clave,
  useLocale: () => "es",
}));

import { useAgentChat } from "./use-agent-chat";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const enc = new TextEncoder();
const TURNO = `event: turno\ndata: ${JSON.stringify({ turnoId: "t1" })}\n\n`;
const DONE = `event: done\ndata: ${JSON.stringify({ text: "Hecho." })}\n\n`;

type Free = { left: number; resetsAt: string | null; needsEmail: boolean };
type Esfuerzo = { dynamis?: boolean; dynamisLocked?: boolean; mini?: boolean; free?: Free };
const BASE = { esfuerzo: "auto", niveles: ["low", "medium", "high"], resuelveA: "medium" };

/** `GET /api/agent/esfuerzo` answers `esfuerzo` — at once, or when `answer(...)` is called (`deferred`). */
function stub(esfuerzo: Esfuerzo, { deferred = false }: { deferred?: boolean } = {}) {
  const calls: { url: string; body: Record<string, unknown> | null }[] = [];
  let release: ((e: Esfuerzo) => void) | null = null;
  const pending = new Promise<Esfuerzo>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null });
      if (String(url) === "/api/agent/esfuerzo") {
        const answer = deferred ? await pending : esfuerzo;
        return new Response(JSON.stringify({ ...BASE, ...answer }), { status: 200 });
      }
      if (String(url) === "/api/agent" && init?.method === "POST") {
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            for (const e of [TURNO, DONE]) c.enqueue(enc.encode(e));
            c.close();
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      return new Response(JSON.stringify({ turns: [] }), { status: 200 });
    }),
  );
  return { calls, answer: (e: Esfuerzo) => release?.(e) };
}

async function render(props: Record<string, unknown>, capture: (c: ReturnType<typeof useAgentChat>) => void) {
  function Chat() {
    capture(useAgentChat({ projectId: "p1", projectHtml: "", onLocalUpdate: () => {}, ...props } as Parameters<typeof useAgentChat>[0]));
    return null;
  }
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Chat />));
}
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 50))));

const agentBody = (calls: { url: string; body: Record<string, unknown> | null }[]) => calls.find((c) => c.url === "/api/agent")!.body!;

describe("the modes the chat offers", () => {
  it("lists Len and Len mini when the server has mini on, and offers the picker", async () => {
    stub({ mini: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    await tick();
    expect(chat!.modeOffered).toBe(true);
    expect(chat!.modesOffered).toEqual(["len", "mini"]);
  });

  it("lists Len, Len mini and Len Odyssey in that order, Odyssey where it is today", async () => {
    stub({ mini: true, dynamis: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    await tick();
    expect(chat!.modesOffered).toEqual(["len", "mini", "dynamis"]);
  });

  it("with only Odyssey it lists Len and Odyssey (as before), with its upgrade link when locked", async () => {
    stub({ dynamis: true, dynamisLocked: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    await tick();
    expect(chat!.modeOffered).toBe(true);
    expect(chat!.modesOffered).toEqual(["len", "dynamis"]);
    expect(chat!.dynamisUpgradeHref).toBe("/api/billing/checkout?plan=max&locale=es");
  });

  it("control arm: with neither, there is no picker and Len is the only mode", async () => {
    stub({});
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    await tick();
    expect(chat!.modeOffered).toBe(false);
    expect(chat!.modesOffered).toEqual(["len"]);
  });

  it("a mini that is `true` only as a string is not mini (the server answers a boolean)", async () => {
    stub({ mini: "true" as unknown as boolean });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    await tick();
    expect(chat!.modeOffered).toBe(false);
  });

  it("🔴 what is left of the free Len is read again when asked, without a turn in between", async () => {
    const answer = { free: { left: 75, resetsAt: null, needsEmail: false } };
    stub(answer);
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    await tick();
    expect(chat!.freeLeft?.left).toBe(75);
    answer.free = { left: 0, resetsAt: null, needsEmail: false };
    act(() => chat!.refreshFree());
    await tick();
    expect(chat!.freeLeft?.left).toBe(0);
  });

  it("the person's own assistant gets none of it, mini included", async () => {
    stub({ mini: true, dynamis: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({ assistantId: "a1" }, (c) => (chat = c));
    await tick();
    expect(chat!.modeOffered).toBe(false);
  });

  it("🔴 the person's own assistant answers with Len Spark: no effort to choose; Len's chat keeps its own", async () => {
    stub({ mini: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({ assistantId: "a1" }, (c) => (chat = c));
    await tick();
    expect(chat!.effortOffered).toBe(false);
    act(() => root!.unmount());
    root = null;
    await render({}, (c) => (chat = c));
    await tick();
    expect(chat!.effortOffered).toBe(true);
  });
});

describe("the mode a turn carries", () => {
  it("a Len mini turn's body says mode: mini", async () => {
    const { calls } = stub({ mini: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    await tick();
    act(() => chat!.setMode("mini"));
    expect(chat!.mode).toBe("mini");
    await act(async () => void chat!.send("cambia el título"));
    await tick();
    expect(agentBody(calls)).toMatchObject({ projectId: "p1", prompt: "cambia el título", mode: "mini" });
  });

  it("a Len turn's body has NO mode key, as today", async () => {
    const { calls } = stub({ mini: true, dynamis: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    await tick();
    await act(async () => void chat!.send("hola"));
    await tick();
    expect(agentBody(calls)).not.toHaveProperty("mode");
  });

  it("an Odyssey turn still says mode: dynamis", async () => {
    const { calls } = stub({ dynamis: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    await tick();
    act(() => chat!.setMode("dynamis"));
    await act(async () => void chat!.send("un sitio enorme"));
    await tick();
    expect(agentBody(calls)).toMatchObject({ mode: "dynamis" });
  });
});

describe("a mini the server does not offer", () => {
  it("falls back to Len when the answer says mini is off while Len mini is the mode", async () => {
    const { answer } = stub({}, { deferred: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    act(() => chat!.setMode("mini"));
    expect(chat!.mode).toBe("mini");
    await act(async () => {
      answer({ mini: false });
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(chat!.mode).toBe("len");
    expect(chat!.modeOffered).toBe(false);
  });

  it("control arm: when the answer says mini is on, the mode stays mini", async () => {
    const { answer } = stub({}, { deferred: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    act(() => chat!.setMode("mini"));
    await act(async () => {
      answer({ mini: true });
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(chat!.mode).toBe("mini");
    expect(chat!.modesOffered).toEqual(["len", "mini"]);
  });

  it("an Odyssey that turns out locked still goes back to Len, mini or not", async () => {
    const { answer } = stub({}, { deferred: true });
    let chat: ReturnType<typeof useAgentChat> | null = null;
    await render({}, (c) => (chat = c));
    act(() => chat!.setMode("dynamis"));
    await act(async () => {
      answer({ dynamis: true, dynamisLocked: true, mini: true });
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(chat!.mode).toBe("len");
  });
});

describe("the person's team (Len Desktop)", () => {
  it("goes with the message only where the host has one, and never to their assistant", async () => {
    const sent: Record<string, unknown>[] = [];
    const team = { deviceId: "d", agents: ["gemini"] };
    for (const props of [{}, { teamBody: () => ({ team }) }, { teamBody: () => ({ team }), assistantId: "a1" }]) {
      const { calls } = stub({});
      let chat: ReturnType<typeof useAgentChat> | null = null;
      await render(props, (c) => (chat = c));
      await tick();
      await act(async () => void chat!.send("hola"));
      await tick();
      sent.push(agentBody(calls));
      act(() => root!.unmount());
      root = null;
    }
    expect(sent.map((b) => b.team)).toEqual([undefined, team, undefined]);
    expect(Object.keys(sent[0]!)).not.toContain("team");
  });
});
