// lib/agent/len-mini.test.ts — who gets Len mini: nobody unless the deployment switches it on or lists them.
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { AGENT_MODES } from "./dynamis";
import { MINI_EFFORT, miniAvailable } from "./len-mini";

describe("Len mini: who has it", () => {
  it("is a third agent mode and thinks at low effort", () => {
    expect(AGENT_MODES).toEqual(["len", "dynamis", "mini"]);
    expect(MINI_EFFORT).toBe("low");
  });

  it("is on for everyone with OPENLEN_LEN_MINI=1", () => {
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "1" })).toBe(true);
    expect(miniAvailable({ userId: null }, { OPENLEN_LEN_MINI: "1" })).toBe(true);
    expect(miniAvailable({}, { OPENLEN_LEN_MINI: "1" })).toBe(true);
  });

  it("is off by default", () => {
    expect(miniAvailable({ userId: "u1" }, {})).toBe(false);
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "" })).toBe(false);
  });

  it("OPENLEN_LEN_MINI=0 is off, whatever else says", () => {
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "0" })).toBe(false);
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "0", OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
  });

  it("only the literal 1 switches it on for everyone", () => {
    for (const raro of ["true", "yes", " 2", "on"]) {
      expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: raro })).toBe(false);
    }
  });

  it("a listed account has it without the global switch (comma list, trimmed, exact)", () => {
    expect(miniAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI_ONLY_USERS: " u0 , u1 " })).toBe(true);
    expect(miniAvailable({ userId: "u2" }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
    expect(miniAvailable({ userId: "u" }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
  });

  it("an anonymous or empty user id is never on the list", () => {
    expect(miniAvailable({ userId: null }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
    expect(miniAvailable({ userId: "" }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1,," })).toBe(false);
    expect(miniAvailable({}, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
  });
});
