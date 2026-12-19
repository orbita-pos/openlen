import { describe, expect, it } from "vitest";

import { SANDBOX_TEMPLATE, realTerminalFor, sandboxConfig } from "./config";

describe("sandboxConfig", () => {
  it("is off with OPENLEN_SANDBOX=0, without a key, or with the terminal off", () => {
    expect(sandboxConfig({ OPENLEN_SANDBOX: "0", E2B_API_KEY: "k" })).toBeNull();
    expect(sandboxConfig({})).toBeNull();
    expect(sandboxConfig({ E2B_API_KEY: "  " })).toBeNull();
    expect(sandboxConfig({ E2B_API_KEY: "k", OPENLEN_TERMINAL: "0" })).toBeNull();
  });

  it("is on with a key; the daily cap defaults to 5, and the Free plan's own to 2", () => {
    expect(sandboxConfig({ E2B_API_KEY: "k" })).toEqual({ apiKey: "k", template: SANDBOX_TEMPLATE, dailyUsd: 5, freeDailyUsd: 2 });
  });

  it("an unreadable cap falls back to 5; 0 means no sandbox today", () => {
    expect(sandboxConfig({ E2B_API_KEY: "k", OPENLEN_SANDBOX_DAILY_USD: "x" })?.dailyUsd).toBe(5);
    expect(sandboxConfig({ E2B_API_KEY: "k", OPENLEN_SANDBOX_DAILY_USD: "-1" })?.dailyUsd).toBe(5);
    expect(sandboxConfig({ E2B_API_KEY: "k", OPENLEN_SANDBOX_DAILY_USD: "0" })?.dailyUsd).toBe(0);
    expect(sandboxConfig({ E2B_API_KEY: "k", OPENLEN_SANDBOX_DAILY_USD: "12.5" })?.dailyUsd).toBe(12.5);
  });

  it("the Free plan's cap reads like the other: unreadable falls back to 2, 0 means no box for Free today", () => {
    expect(sandboxConfig({ E2B_API_KEY: "k", OPENLEN_SANDBOX_FREE_DAILY_USD: "x" })?.freeDailyUsd).toBe(2);
    expect(sandboxConfig({ E2B_API_KEY: "k", OPENLEN_SANDBOX_FREE_DAILY_USD: "0" })?.freeDailyUsd).toBe(0);
    expect(sandboxConfig({ E2B_API_KEY: "k", OPENLEN_SANDBOX_FREE_DAILY_USD: "3.5" })?.freeDailyUsd).toBe(3.5);
  });
});

// What Len is told about its terminal follows the same decision as terminalForTurn. Jesús, 18/12/2026
// («dejemos E2B para todos»): every owner's turns get the box, on every plan, charged to their credits. From
// 05/11 until then only a paid plan or OPENLEN_SANDBOX_ONLY_USERS did, and a Free owner got today's terminal.
describe("🔴 realTerminalFor: whose turns get the box", () => {
  const BOX = { E2B_API_KEY: "k" };

  it("every person's turns, on any plan", () => {
    expect(realTerminalFor("u3", BOX)).toBe(true);
  });

  it("without a person, nobody; with the box off, nobody", () => {
    expect(realTerminalFor(null, BOX)).toBe(false);
    expect(realTerminalFor("u1", { ...BOX, OPENLEN_SANDBOX: "0" })).toBe(false);
    expect(realTerminalFor("u1", {})).toBe(false);
  });
});
