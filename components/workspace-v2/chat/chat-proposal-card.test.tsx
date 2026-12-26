// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string, v?: { title?: string }) => (v?.title ? `${k} ${v.title}` : k), useLocale: () => "es" }));

import { ChatProposalCards } from "./chat-proposal-card";
import { chatProposalsLive } from "./use-chat-proposals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CARD = { id: "p1", chatId: "a", chatRowId: "row", title: "Envíos", message: "Escribe /envios", model: "len-spark", state: "proposed", openedChatId: null };
let root: Root;
let host: HTMLElement;
const onOpenChat = vi.fn();
beforeEach(() => {
  chatProposalsLive.forget();
  onOpenChat.mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() => root.render(<ChatProposalCards rowId="row" onOpenChat={onOpenChat} />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const show = (o: object = {}) => act(() => chatProposalsLive.event({ ...CARD, ...o }));
const card = () => host.querySelector<HTMLElement>("[data-chat-proposal]")!;
const press = async (label: string) =>
  act(async () => {
    [...host.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
    await new Promise((r) => setTimeout(r, 0));
  });
const answers = (status: number, body: object) => {
  const f = vi.fn(async (_u: string, _i?: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", f);
  return f;
};

describe("the card of a chat Len proposes", () => {
  it("shows under its answer, only there, with what it will do and where it runs", () => {
    show({ id: "elsewhere", chatRowId: "other", title: "Otra" });
    expect(card()).toBeNull();
    show();
    expect(card().textContent).toContain("Envíos");
    expect(card().textContent).toContain("Escribe /envios");
    expect(card().querySelector("[data-chat-proposal-spark]")).not.toBeNull();
  });

  it("opening it leaves the way to it, without leaving this chat by itself", async () => {
    show();
    const f = answers(200, { proposal: { ...CARD, state: "opened", openedChatId: "n1" } });
    await press("chatProposal.open");
    expect(JSON.parse(String(f.mock.calls[0]![1]!.body))).toEqual({ verb: "open", locale: "es" });
    expect(card().dataset.chatProposal).toBe("opened");
    expect(onOpenChat).not.toHaveBeenCalled();
    act(() => (card() as HTMLButtonElement).click());
    expect(onOpenChat).toHaveBeenCalledWith("n1");
  });

  it("with no room it says so and can be pressed again", async () => {
    show();
    answers(409, { error: "too_many_working", proposal: CARD });
    await press("chatProposal.open");
    expect(card().textContent).toContain("chatProposal.tooManyWorking");
    expect([...host.querySelectorAll("button")].every((b) => !b.disabled)).toBe(true);
  });

  it("settled in another way, it is one line without buttons", async () => {
    show();
    answers(200, { proposal: { ...CARD, state: "dismissed" } });
    await press("chatProposal.notNow");
    for (const state of ["dismissed", "withdrawn", "expired"]) {
      show({ state });
      expect(card().textContent).toBe(`chatProposal.${state} Envíos`);
      expect(host.querySelector("button")).toBeNull();
    }
  });
});
