// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type { TurnConnectors } from "@/lib/mcp-connectors/turn";

const at = vi.hoisted(() => ({ its: null as unknown, answer: {} as object, closed: 0, mounted: [] as string[], opts: null as unknown }));
vi.mock("@/lib/mcp-connectors/real", () => ({ realTurnDeps: () => ({}), realCallDeps: () => ({}), mountInBackground: (_p: string, names: string[]) => void at.mounted.push(...names) }));
vi.mock("@/lib/mcp-connectors/turn", () => ({
  connectorsForTurn: async () => at.its,
  TurnConnections: class {
    constructor(_p: string, _t: unknown, _d: unknown, opts: unknown) { at.opts = opts; }
    async call() { return at.answer; }
    async closeAll() { at.closed += 1; }
  },
}));
import { callConnector, connectorNames, declaredConnectors } from "./connectors";
import { localPrompt } from "./prompt";
import { localTools } from "./tools";

const SEND = "mcp__mail__send";
const decl = (name: string) => ({ name, description: "", parameters: {} });
const go = () => new AbortController().signal;
beforeEach(() => {
  vi.stubEnv("OPENLEN_MCP", "1");
  const its: Partial<TurnConnectors> = {
    declarations: [decl(SEND), decl("mcp__cal__authenticate"), decl("read_mcp_resource"), decl("suggest_connectors")],
    routes: new Map([[SEND, { server: "mail", rawName: "send" }], ["mcp__cal__authenticate", { server: "cal", rawName: "authenticate" }]]),
    needsAuth: new Map([["cal", {} as never]]),
    instructions: "## MCP server: mail\nBe brief.",
    toMount: ["old"],
  };
  Object.assign(at, { its, answer: { response: { content: [{ type: "text", text: "sent" }] } }, closed: 0, mounted: [], opts: null });
});

it("only the services' own tools: signing in and adding one are the web's", async () => {
  expect(await connectorNames("ana")).toEqual([SEND]);
  await vi.waitFor(() => expect(at.mounted).toEqual(["old"]));
  vi.stubEnv("OPENLEN_MCP", "0");
  expect(await connectorNames("ana")).toEqual([]);
});

it("🔴 declares only what the app knows how to ask for, and says which wait for the person", async () => {
  expect(await declaredConnectors("ana", undefined)).toBeNull();
  expect(await declaredConnectors("ana", ["mcp__mail__gone", "mcp__cal__authenticate"])).toMatchObject({ tools: [], waiting: ["cal"] });
  const its = (await declaredConnectors("ana", [SEND]))!;
  expect(localTools("bash", [], its).at(-1)).toEqual(decl(SEND));
  expect(localTools("bash", [decl(SEND)], its).filter((t) => t.name === SEND)).toHaveLength(1);
  const place = { cwd: "/c/x", platform: "Windows", instructions: null };
  const said = localPrompt({ place, shell: "bash", personal: null, connectors: its });
  expect(said).toContain("Be brief.");
  expect(said).toContain("Tools page of openlen.com: cal.");
  expect(localPrompt({ place, shell: "bash", personal: null })).not.toMatch(/connectors|# Skills/);
});

it("🔴 a call is read as text, closes what it opened, and never signs in", async () => {
  expect(await callConnector("ana", SEND, {}, go())).toEqual({ response: { ok: true, tool_result: "sent" } });
  at.answer = { response: { isError: true, content: [{ type: "text", text: "no such person" }] } };
  expect((await callConnector("ana", SEND, {}, go())).response).toMatchObject({ ok: false, tool_result: "no such person" });
  expect([at.closed, at.opts]).toEqual([2, { attended: false }]);
  for (const name of ["mcp__cal__authenticate", "mcp__mail__gone", "suggest_connectors"]) expect((await callConnector("ana", name, {}, go())).response.ok, name).toBe(false);
  expect(at.closed).toBe(2);
});
