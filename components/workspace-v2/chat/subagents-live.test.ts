import { afterEach, describe, expect, it } from "vitest";

import { subagentsLive } from "./subagents-live";

afterEach(() => subagentsLive.forget());

const started = { type: "subagent", id: "r1", preset: "Explore", description: "Find the menu", status: "running" };

describe("the chat's view of the subagents", () => {
  it("an event starts a run, its steps replace the running one of the same tool, and its end settles it", () => {
    subagentsLive.event("p1", started);
    subagentsLive.event("p1", { ...started, step: { tool: "Read", status: "running", summary: "/menu/index.html" } });
    expect(subagentsLive.snapshot().get("r1")!.actions).toEqual([{ tool: "Read", status: "running", summary: "/menu/index.html" }]);
    subagentsLive.event("p1", { ...started, step: { tool: "Read", status: "done", summary: "/menu/index.html" } });
    expect(subagentsLive.snapshot().get("r1")).toMatchObject({ status: "running", toolUses: 1, actions: [{ tool: "Read", status: "done" }] });
    expect(subagentsLive.runningCount("p1")).toBe(1);
    subagentsLive.event("p1", { ...started, status: "completed" });
    expect(subagentsLive.snapshot().get("r1")!.status).toBe("completed");
    expect(subagentsLive.runningCount("p1")).toBe(0);
  });

  it("the server's rows replace what the stream said; only another project's are not counted", () => {
    subagentsLive.fromServer("p1", [
      { id: "r1", preset: "Explore", description: "Find", status: "completed", actions: [{ tool: "Read", status: "done", summary: "a" }], finalText: "In /a.", toolUses: 1, durationMs: 900 },
      { id: "r2", preset: "general-purpose", description: "Fix", status: "running", actions: [], finalText: null, toolUses: 0, durationMs: null },
    ]);
    subagentsLive.fromServer("p2", [{ id: "r3", preset: "Plan", description: "Plan", status: "running", actions: [], finalText: null, toolUses: 0, durationMs: null }]);
    expect(subagentsLive.snapshot().get("r1")).toMatchObject({ status: "completed", finalText: "In /a.", durationMs: 900 });
    expect(subagentsLive.runningCount("p1")).toBe(1);
  });

  it("while running, the stream's longer step list is kept over the server's last save", () => {
    subagentsLive.event("p1", { ...started, step: { tool: "Read", status: "done", summary: "a" } });
    subagentsLive.event("p1", { ...started, step: { tool: "Grep", status: "done", summary: "b" } });
    subagentsLive.fromServer("p1", [{ id: "r1", preset: "Explore", description: "Find the menu", status: "running", actions: [{ tool: "Read", status: "done", summary: "a" }], finalText: null, toolUses: 1, durationMs: null }]);
    expect(subagentsLive.snapshot().get("r1")!.actions).toHaveLength(2);
  });

  it("a step keeps the pages it looked at, cleaned", () => {
    const sources = [{ url: "https://es.wikipedia.org/wiki/Pan", title: "Pan" }];
    subagentsLive.event("p1", { ...started, step: { tool: "web_search", status: "done", summary: "pan", sources: [...sources, { url: "javascript:1" }] } });
    expect(subagentsLive.snapshot().get("r1")!.actions).toEqual([{ tool: "web_search", status: "done", summary: "pan", sources }]);
  });

  it("garbage changes nothing", () => {
    const before = subagentsLive.snapshot();
    subagentsLive.event("p1", { type: "subagent", id: "r1", status: "nope" });
    subagentsLive.event("p1", null);
    subagentsLive.fromServer("p1", "x");
    expect(subagentsLive.snapshot()).toBe(before);
  });
});

it("a turn-limited run stops the live count and accepts its closing result, including on reload", () => {
  const row = { id: "r1", preset: "reviewer", description: "Review", status: "turn_limit", actions: [], finalText: "Checked two pages.", toolUses: 2, durationMs: 100 };
  subagentsLive.event("p1", started);
  subagentsLive.event("p1", { ...started, status: "turn_limit" });
  expect(subagentsLive.runningCount("p1")).toBe(0);
  subagentsLive.fromServer("p1", [row]);
  expect(subagentsLive.snapshot().get("r1")).toMatchObject({ status: "turn_limit", finalText: "Checked two pages." });
  subagentsLive.forget();
  subagentsLive.fromServer("p1", [row]);
  expect(subagentsLive.snapshot().get("r1")).toMatchObject({ status: "turn_limit", finalText: "Checked two pages." });
});

it("keeps the full custom type name from stream events and server rows", () => {
  const preset = "reviewer-" + "a".repeat(55);
  subagentsLive.event("p1", { ...started, preset });
  expect(subagentsLive.snapshot().get("r1")!.preset).toBe(preset);
  subagentsLive.fromServer("p1", [{ ...started, preset, actions: [], finalText: null, toolUses: 0, durationMs: null }]);
  expect(subagentsLive.snapshot().get("r1")!.preset).toBe(preset);
});
