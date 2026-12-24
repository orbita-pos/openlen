import { describe, expect, it } from "vitest";

import { buildFunctionDeclarations } from "@/lib/agent/catalog";

import { sparkSubagentsAvailable } from "./spark";

const params = (env: Record<string, string>, caps: { sparkSubagents?: boolean }, mode: "len" | "mini" | "dynamis" = "len", name = "subagent") =>
  (buildFunctionDeclarations(env, caps, mode).find((d) => d.name === name)!.parameters as { properties: Record<string, unknown> }).properties;

describe("who can start a subagent in Len Spark", () => {
  it("only the accounts that have Len Spark, and OPENLEN_SUBAGENT_SPARK=0 turns it off for them too", () => {
    expect(sparkSubagentsAvailable({ userId: "u1" }, {})).toBe(false);
    expect(sparkSubagentsAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "1" })).toBe(true);
    expect(sparkSubagentsAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(true);
    expect(sparkSubagentsAvailable({ userId: "u2" }, { OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
    expect(sparkSubagentsAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "1", OPENLEN_SUBAGENT_SPARK: "0" })).toBe(false);
    expect(sparkSubagentsAvailable({ userId: "u1" }, { OPENLEN_LEN_MINI: "0", OPENLEN_LEN_MINI_ONLY_USERS: "u1" })).toBe(false);
  });

  it("🔴 without it every declaration is byte for byte the one of before; with it only `subagent` changes", () => {
    const off = buildFunctionDeclarations({}, {});
    expect(JSON.stringify(buildFunctionDeclarations({}, { sparkSubagents: false }))).toBe(JSON.stringify(off));
    expect(params({}, {})).not.toHaveProperty("model");
    const on = buildFunctionDeclarations({}, { sparkSubagents: true });
    expect(on.filter((d, i) => JSON.stringify(d) !== JSON.stringify(off[i])).map((d) => d.name)).toEqual(["subagent"]);
    expect(params({}, { sparkSubagents: true }).model).toMatchObject({ type: "STRING", enum: ["len-spark"] });
    expect(params({}, { sparkSubagents: true }, "len", "subagent_fork")).not.toHaveProperty("model");
  });

  it("🔴 Len and Len Spark declare the same tools: changing mode in a chat keeps the cached prefix", () => {
    const of = (mode: "len" | "mini") => JSON.stringify(buildFunctionDeclarations({}, { sparkSubagents: true }, mode));
    expect(of("mini")).toBe(of("len"));
  });
});
