// @vitest-environment jsdom
//
// WHAT THE LIVE BAR SAYS TO A SCREEN READER. Between steps it keeps the last thing Len did, so «Writing» isn't read after
// every tool; what another moment said (a turn that ended, a question already answered) never stays (seen in production,
// 2026-12-25: followed after a resize, a turn was still working and the region said «Done»).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => "es" }));
vi.mock("@/components/llamada/cara-de-len", () => ({ CaraDeLen: () => null }));

import { LiveBar } from "./live-bar";
import type { LiveStatus } from "./live-status";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
});

/** What the region says after each status, in order. */
function heard(...statuses: object[]): string[] {
  const host = document.createElement("div");
  const root = createRoot(host);
  roots.push(root);
  return statuses.map((s) => {
    act(() => root.render(<LiveBar status={{ face: "calma", ...s } as unknown as LiveStatus} onStop={() => {}} />));
    return host.querySelector("[role=status]")!.textContent!;
  });
}
const done = { kind: "done" };
const writing = { kind: "working", activity: null, startedAt: 0, onServer: true };
const reading = { ...writing, activity: "readingFile", onServer: false };

describe("what the live bar announces", () => {
  it("a turn that starts by writing is heard as writing, not as the last one's «done»", () => {
    const [before, now] = heard(done, writing);
    expect(before).toContain("live.done");
    expect(now).toContain("live.writing");
    expect(now).not.toContain("live.done");
  });

  it("a question already answered, a retry or a stop don't stay either", () => {
    for (const before of [
      { kind: "waiting", reason: "question", question: "¿Azul?" },
      { kind: "retrying", attempt: 2, maxAttempts: 5, retryAt: 0, until: 0 },
      { kind: "stopped" },
      { kind: "failed", message: "x" },
    ])
      expect(heard(before, writing)[1], before.kind).toMatch(/^newChat\.live\.writing/);
  });

  it("between two steps it keeps the last thing he did", () => {
    const said = heard(reading, { ...writing, onServer: false }, { ...reading, activity: "editingFile" });
    expect(said[0]).toContain("activity.readingFile");
    expect(said[1]).toBe(said[0]);
    expect(said[2]).toContain("activity.editingFile");
  });
});
