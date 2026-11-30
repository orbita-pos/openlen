import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values?.name ? `${key}:${String(values.name)}` : key,
}));

import { formatQuotedText } from "@/lib/agent/side-question";
import { ChatComposer } from "./chat-composer";
import { UserMessage } from "./chat-turn";
import { SelectionToolbar } from "./selection-toolbar";
import { SideQuestionPanel } from "./side-question-panel";
import { resetSideQuestionStoreForTests, useSideQuestion, type SideQuoteItem } from "./use-side-question";
import type { DesignTurn } from "./use-agent-chat";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const originalFetch = globalThis.fetch;

beforeEach(() => {
  resetSideQuestionStoreForTests();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  window.getSelection()?.removeAllRanges();
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

function mount(ui: React.ReactElement): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(ui));
  return host;
}

function sseResponse(events: readonly { event: string; data: unknown }[]): Response {
  const payload = events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join("");
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

describe("SelectionToolbar + Quote chips + UserMessage blockquotes", () => {
  it("shows Quote and Side question over a chat selection and attaches a quote chip", async () => {
    const onQuote = vi.fn();
    const onSideQuestion = vi.fn();

    function SelectionHarness() {
      const panelRef = useRef<HTMLDivElement | null>(null);
      const scrollRef = useRef<HTMLDivElement | null>(null);
      return (
        <div ref={panelRef} style={{ position: "relative", width: 400, height: 400 }}>
          <div ref={scrollRef}>
            <p id="msg">La cabecera usa un degradado suave.</p>
          </div>
          <SelectionToolbar
            panelRef={panelRef}
            scrollRef={scrollRef}
            quoteLabel="Citar"
            sideQuestionLabel="Pregunta aparte"
            onQuote={onQuote}
            onSideQuestion={onSideQuestion}
          />
        </div>
      );
    }

    const host = mount(<SelectionHarness />);
    const rectOf = (x: number, y: number, width: number, height: number): DOMRect =>
      ({
        x,
        y,
        left: x,
        top: y,
        width,
        height,
        right: x + width,
        bottom: y + height,
        toJSON: () => ({}),
      }) as DOMRect;
    const panelEl = host.firstElementChild as HTMLElement;
    const scrollEl = panelEl.firstElementChild as HTMLElement;
    vi.spyOn(panelEl, "getBoundingClientRect").mockReturnValue(rectOf(0, 0, 400, 400));
    vi.spyOn(scrollEl, "getBoundingClientRect").mockReturnValue(rectOf(0, 0, 400, 320));

    const p = host.querySelector("#msg")!;
    const range = document.createRange();
    range.selectNodeContents(p);
    range.getBoundingClientRect = () => rectOf(40, 80, 180, 20);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    await act(async () => {
      document.dispatchEvent(new Event("selectionchange"));
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
    });

    const quoteBtn = host.querySelector<HTMLButtonElement>("[data-selection-quote]");
    const sideBtn = host.querySelector<HTMLButtonElement>("[data-selection-side-question]");
    expect(quoteBtn?.textContent).toContain("Citar");
    expect(sideBtn?.textContent).toContain("Pregunta aparte");

    act(() => quoteBtn!.click());
    expect(onQuote).toHaveBeenCalledWith("La cabecera usa un degradado suave.");
  });

  it("renders quote chips in ChatComposer, suppresses Steer for /btw while busy, and renders blockquotes in UserMessage", () => {
    function ComposerHarness({ busy, initial }: { busy: boolean; initial: string }) {
      const [val, setVal] = useState(initial);
      const [quotes, setQuotes] = useState<SideQuoteItem[]>([{ id: 1, text: "Texto citado" }]);
      const taRef = useRef<HTMLTextAreaElement | null>(null);
      return (
        <ChatComposer
          value={val}
          onChange={setVal}
          onSubmit={() => {}}
          onStop={() => {}}
          busy={busy}
          textareaRef={taRef}
          comments={[]}
          onRemoveComment={() => {}}
          scopedSelection={null}
          sectionSelectMode={false}
          attachedImage={null}
          onAttachImage={() => {}}
          onClearAttachedImage={() => {}}
          effort="auto"
          effortLevels={["low", "medium", "high"]}
          effortResolvesTo="medium"
          onEffortChange={() => {}}
          mode="len"
          quotes={quotes}
          onRemoveQuote={(id) => setQuotes((prev) => prev.filter((q) => q.id !== id))}
        />
      );
    }

    const host = mount(<ComposerHarness busy={true} initial="/btw ¿qué hace esto?" />);
    expect(host.querySelector("[data-quote-chip]")?.textContent).toBe("Texto citado");
    // When typing /btw while Len is busy, the send button asks a side question instead of steering Len.
    expect(host.querySelector('[aria-label="sideQuestion.ask"]')).not.toBeNull();
    expect(host.textContent).not.toContain("composer.steer");

    act(() => host.querySelector<HTMLButtonElement>('[aria-label="composer.removeQuote"]')!.click());
    expect(host.querySelector("[data-quote-chip]")).toBeNull();

    // UserMessage renders leading `> ` quotes as styled blockquotes above the message body.
    const turn: DesignTurn = {
      id: "t-1",
      userText: formatQuotedText(["Cita original"], "Hazlo un poco más grande"),
      assistantReasoning: "",
      status: "applied",
      preEditHtml: "",
      page: null,
    };
    const turnHost = mount(<UserMessage turn={turn} initial="J" />);
    const bq = turnHost.querySelector("[data-user-quote]");
    expect(bq?.textContent).toBe("Cita original");
    expect(turnHost.textContent).toContain("Hazlo un poco más grande");
  });
});

describe("SideQuestionPanel + useSideQuestion", () => {
  it("streams side questions, preserves unsent draft on close, isolates Escape, and forks into a new chat", async () => {
    const openedForks: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/agent/side-question") {
        return sseResponse([
          { event: "started", data: { conversationId: "chat-main", turnInProgress: true } },
          { event: "text", data: { delta: "Es el borde fuerte del tema." } },
          { event: "done", data: { response: "Es el borde fuerte del tema." } },
        ]);
      }
      if (url === "/api/chats/fork") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          projectId?: string;
          sourceConversationId?: string;
          exchanges?: { question: string; response: string }[];
        };
        expect(body.projectId).toBe("proj-1");
        expect(body.sourceConversationId).toBe("chat-main");
        expect(body.exchanges).toHaveLength(1);
        return new Response(JSON.stringify({ id: "chat-fork-99" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const parentKeyDown = vi.fn();

    function PanelHarness() {
      const sq = useSideQuestion({
        projectId: "proj-1",
        conversationId: "chat-main",
        page: null,
        effort: "auto",
        mode: "len",
        onOpenForkedChat: async (id) => {
          openedForks.push(id);
        },
      });
      return (
        <div onKeyDown={parentKeyDown}>
          <button type="button" id="open-sq" onClick={() => sq.openPanel(["bd-strong"])}>
            Open
          </button>
          <SideQuestionPanel
            state={sq.state}
            mainBusy={true}
            speakerName="Len"
            onChangeDraft={sq.setDraft}
            onRemoveQuote={sq.removeQuote}
            onAsk={() => void sq.ask()}
            onStop={sq.stop}
            onClearHistory={sq.clearHistory}
            onFork={() => void sq.forkToChat()}
            onClose={sq.closePanel}
          />
        </div>
      );
    }

    const host = mount(<PanelHarness />);
    act(() => host.querySelector<HTMLButtonElement>("#open-sq")!.click());

    const panel = host.querySelector("[data-side-question-panel]")!;
    expect(panel.textContent).toContain("sideQuestion.doesNotInterrupt:Len");
    expect(panel.textContent).toContain("bd-strong");

    // Type an unsent draft, press Escape -> closes panel, stops propagation, and preserves draft on reopen!
    const ta = panel.querySelector("textarea")!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(ta, "¿Qué significa esta clase?");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(host.querySelector("[data-side-question-panel]")).toBeNull();
    expect(parentKeyDown).not.toHaveBeenCalled();

    // Reopen without new quotes -> unsent draft + quote chip are still there!
    act(() => {
      // Click open again (we can check draft preserved)
      host.querySelector<HTMLButtonElement>("#open-sq")!.click();
    });
    const reopenedTa = host.querySelector<HTMLTextAreaElement>("[data-side-question-panel] textarea")!;
    expect(reopenedTa.value).toBe("¿Qué significa esta clase?");

    // Submit the side question -> streams SSE answer and shows the Fork button.
    await act(async () => {
      reopenedTa.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(host.textContent).toContain("Es el borde fuerte del tema.");
    const forkBtn = host.querySelector<HTMLButtonElement>("[data-side-question-fork]");
    expect(forkBtn).not.toBeNull();

    // Click Fork -> calls POST /api/chats/fork, closes panel, and switches to chat-fork-99!
    await act(async () => {
      forkBtn!.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(openedForks).toEqual(["chat-fork-99"]);
    expect(host.querySelector("[data-side-question-panel]")).toBeNull();
  });
});
