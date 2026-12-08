// The pages Len looked at: from the stream to the turn the chat shows and saves, cleaned on the way.
import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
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

it("a search's sources reach the saved turn, without what isn't a web page", async () => {
  const sources = [{ url: "https://es.wikipedia.org/wiki/Pan", title: "Pan" }];
  const saved: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url) === "/api/agent" && init?.method === "POST") {
        const events: [string, unknown][] = [
          ["turno", { turnoId: "t1" }],
          ["action", { tool: "web_search", status: "running", summary: "pan" }],
          ["action", { tool: "web_search", status: "done", summary: "pan", sources: [...sources, { url: "javascript:1", title: "x" }] }],
          ["text", { text: "Listo." }],
          ["done", { turns: 1, toolCalls: 1 }],
        ];
        return new Response(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      if (typeof init?.body === "string") saved.push(init.body);
      return new Response("{}", { status: 200 });
    }),
  );
  function Chat() {
    useAgentChat({
      projectId: "p1",
      projectHtml: "",
      onLocalUpdate: () => {},
      pendingDraft: "Busca pan",
      pendingDraftAutoSend: true,
      onPendingDraftConsumed: () => {},
    } as Parameters<typeof useAgentChat>[0]);
    return null;
  }
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Chat />));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 100));
  });
  const turn = saved.map((b) => JSON.parse(b)).find((b) => JSON.stringify(b).includes("web_search"));
  expect(JSON.stringify(turn)).toContain(`"sources":${JSON.stringify(sources)}`);
  expect(JSON.stringify(turn)).not.toContain("javascript:");
});
