// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { subagentsLive } from "./subagents-live";
import { useSubagentWake, WAKE_ASKS_MS } from "./use-subagent-wake";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refresh = vi.fn();
let root: Root;
function Probe() {
  useSubagentWake("p1", refresh);
  return null;
}
beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  subagentsLive.forget();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});
const all = () => vi.advanceTimersByTime(WAKE_ASKS_MS[WAKE_ASKS_MS.length - 1]);

it("a child that ends while the chat is open asks for the history again", () => {
  act(() => root.render(<Probe />));
  subagentsLive.event("p1", { id: "a", status: "running" });
  all();
  expect(refresh).not.toHaveBeenCalled();
  subagentsLive.event("p1", { id: "a", status: "completed" });
  all();
  expect(refresh).toHaveBeenCalledTimes(WAKE_ASKS_MS.length);
});

it("one that had already ended, or of another project, asks nothing", () => {
  subagentsLive.event("p1", { id: "a", status: "completed" });
  act(() => root.render(<Probe />));
  subagentsLive.event("p2", { id: "b", status: "running" });
  subagentsLive.event("p2", { id: "b", status: "completed" });
  all();
  expect(refresh).not.toHaveBeenCalled();
});

it("closing the chat drops what it was going to ask", () => {
  act(() => root.render(<Probe />));
  subagentsLive.event("p1", { id: "a", status: "running" });
  subagentsLive.event("p1", { id: "a", status: "completed" });
  act(() => root.render(null));
  all();
  expect(refresh).not.toHaveBeenCalled();
});
