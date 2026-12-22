import { expect, it, vi } from "vitest";
import { consumeTurn } from "./turn";
import { createWebRuntime } from "./web";

it("sends one stop when the web id arrives, and asks again on a later press", () => {
  const stop = vi.fn();
  const web = createWebRuntime(stop);
  web.cancel();
  web.cancel();
  expect(stop).not.toHaveBeenCalled();
  web.identify("one");
  expect(stop.mock.calls).toEqual([["one"]]);
  web.cancel();
  expect(stop.mock.calls).toEqual([["one"], ["one"]]);
});

it("ignores stale events and detects truncated local runs", async () => {
  const emit = vi.fn();
  const events = async function* () { yield { kind: "delta", text: "late" } as const; };
  expect(await consumeTurn(events(), () => false, emit)).toBeUndefined();
  expect(emit).not.toHaveBeenCalled();
  expect(await consumeTurn(events(), () => true, emit)).toMatchObject({ reason: "failed" });
});
