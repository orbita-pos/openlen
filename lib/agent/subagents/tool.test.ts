import { describe, expect, it } from "vitest";

import type { AgentDeps, AgentSession } from "@/lib/agent/tools";
import { isConcurrencySafe } from "@/lib/agent/tool-concurrency";

import {
  INTERRUPT_AGENT_DECLARATION,
  interruptRequestedLine,
  LIST_AGENTS_DECLARATION,
  listAgentsText,
  messageDeliveredLine,
  belongsToAnotherParentError,
  parentGoneError,
  SEND_MESSAGE_DECLARATION,
  SUBAGENT_DECLARATION,
  SUBAGENT_FORK_DECLARATION,
  SUBAGENT_GUIDANCE,
  toolInterruptAgent,
  toolListAgents,
  toolSendMessage,
  toolSubagent,
  toolSubagentFork,
  unavailableError,
} from "./tool";

const session = { projectId: "p1", userId: "u1", page: null, ownerEmail: null, imageEditsThisTurn: 0, photoSearchesThisTurn: 0, busquedasVaciasSeguidas: 0 } as AgentSession;

function launching() {
  const launched: unknown[] = [];
  const deps = {
    subagents: {
      launch: async (o: unknown) => {
        launched.push(o);
        return { ok: true as const, id: "r1" };
      },
    },
  } as unknown as AgentDeps;
  return { deps, launched };
}

describe("the subagent tool (DeepSeek's)", () => {
  it("starts one and answers with its id at once", async () => {
    const { deps, launched } = launching();
    const out = await toolSubagent(session, deps, { description: "Find the menu", prompt: "Where is the menu defined? Report paths." });
    expect(out.response).toEqual({ ok: true, tool_result: "started subagent r1" });
    expect(out.action).toMatchObject({ tool: "subagent", ok: true, summary: "Find the menu" });
    // Its card names the run, so the chat finds it again after a reload.
    expect(out.subagent).toEqual({ id: "r1", preset: "general-purpose" });
    expect(launched).toEqual([{ description: "Find the menu", prompt: "Where is the menu defined? Report paths.", preset: "general-purpose" }]);
  });

  it("takes a type", async () => {
    const { deps, launched } = launching();
    expect((await toolSubagent(session, deps, { description: "x", prompt: "y", agent_preset: "Explore" })).response.ok).toBe(true);
    expect(launched).toEqual([{ description: "x", prompt: "y", preset: "Explore" }]);
  });

  it("refuses a call without a description or a prompt, or with a type that doesn't exist", async () => {
    const { deps, launched } = launching();
    expect((await toolSubagent(session, deps, { description: "", prompt: "y" })).response).toMatchObject({ ok: false, error: "invalid_arguments" });
    expect((await toolSubagent(session, deps, { description: "x", prompt: "  " })).response).toMatchObject({ ok: false, error: "invalid_arguments" });
    expect((await toolSubagent(session, deps, { description: "x", prompt: "y", agent_preset: "Hacker" })).response).toMatchObject({ ok: false, error: "invalid_arguments" });
    expect(launched).toEqual([]);
  });

  it("says when there is no launcher", async () => {
    expect((await toolSubagent(session, {} as AgentDeps, { description: "x", prompt: "y" })).response).toMatchObject({ ok: false, error: "subagents_disabled" });
  });

  it("passes on the launcher's refusal", async () => {
    const refusing = {
      subagents: { launch: async () => ({ ok: false as const, code: "too_many_subagents" as const, message: "8 subagents are already running in this project; wait for one to finish." }) },
    } as unknown as AgentDeps;
    expect((await toolSubagent(session, refusing, { description: "x", prompt: "y" })).response).toEqual({
      ok: false,
      error: "too_many_subagents",
      message: "8 subagents are already running in this project; wait for one to finish.",
    });
  });

  it("its description is DeepSeek's (a continuable child), then the types, then our two sentences", () => {
    const d = String(SUBAGENT_DECLARATION.description);
    expect(d).toMatch(/^Delegate a self-contained task to a subagent \(a separate agent that works in its own context\)/);
    expect(d).toContain(
      "This tool starts an independently managed subagent and immediately returns its id. The runtime notifies you when it finishes. The child reports results with `send_message`; use `send_message` to steer it while running or continue its conversation after it finishes.",
    );
    expect(d).not.toContain("This backend does not accept follow-up messages.");
    expect(d).toContain("Its final message is not shown to the user: tell them what matters.");
    expect(d).toContain("Never report or guess a subagent's result before its notice arrives.");
    for (const p of ["general-purpose", "Explore", "Plan"]) expect(d).toContain(p);
  });

  it("several in one message run at once", () => {
    expect(isConcurrencySafe("subagent", { description: "x", prompt: "y" })).toBe(true);
  });
});

describe("the control tools' declarations and answers (DeepSeek's words)", () => {
  const params = (d: Record<string, unknown>) => (d.parameters as { properties: Record<string, { description?: string; enum?: string[] }>; required?: string[] });

  it("the guidance names both delegation tools", () => {
    expect(SUBAGENT_GUIDANCE).toBe(
      "Start independent delegations with `subagent` or `subagent_fork` together in one assistant message and continue useful work while they run. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn.",
    );
  });

  it("subagent_fork: a child that inherits the completed turns", () => {
    expect(SUBAGENT_FORK_DECLARATION.name).toBe("subagent_fork");
    expect(String(SUBAGENT_FORK_DECLARATION.description)).toBe(
      "Delegate a task to a subagent that inherits this conversation: a child agent seeded with all completed turns so far (it does not see the current in-flight turn). Use this when the subtask builds on this conversation's context — a follow-up analysis, a review, a continuation — without consuming this conversation's context for the work itself. You receive its result, not its intermediate steps. This tool starts an independently managed subagent and immediately returns its id. The runtime notifies you when it finishes. The child reports results with `send_message`; use `send_message` to steer it while running or continue its conversation after it finishes. Its final message is not shown to the user: tell them what matters. Never report or guess a subagent's result before its notice arrives.",
    );
    const p = params(SUBAGENT_FORK_DECLARATION);
    expect(p.properties.prompt!.description).toBe("The task for the subagent. It already sees this conversation's completed turns, so build on them freely and state only what is new.");
    expect(p.properties.description!.description).toBe("A short (3-5 word) description of the delegated task, for display.");
    expect(p.properties).not.toHaveProperty("agent_preset");
    expect(p.required).toEqual(["description", "prompt"]);
  });

  it("send_message", () => {
    expect(SEND_MESSAGE_DECLARATION.name).toBe("send_message");
    expect(SEND_MESSAGE_DECLARATION.description).toBe(
      "Send a message to an agent. A working agent receives it at its next step; an idle agent starts a new turn with it. Returns delivery confirmation, not the agent's answer.",
    );
    const p = params(SEND_MESSAGE_DECLARATION);
    expect(p.properties.agent_id!.description).toBe("The agent id of your direct continuable child, or your direct parent when you are a resident continuable child.");
    expect(p.properties.message!.description).toBe("The message to deliver to the agent.");
    expect(p.required).toEqual(["agent_id", "message"]);
    expect(messageDeliveredLine("abc")).toBe("message delivered to agent abc");
  });

  it("interrupt_agent", () => {
    expect(INTERRUPT_AGENT_DECLARATION.name).toBe("interrupt_agent");
    expect(INTERRUPT_AGENT_DECLARATION.description).toBe(
      "Ask a subagent to stop its current work. This call returns without waiting for it to stop. You can continue a local direct child's conversation later with send_message. External executions stop permanently and cannot receive follow-ups. Subagents it started will keep running.",
    );
    const p = params(INTERRUPT_AGENT_DECLARATION);
    expect(p.properties.agent_id!.description).toBe("The id of an agent created under you: your direct child or a deeper descendant.");
    expect(p.required).toEqual(["agent_id"]);
    expect(interruptRequestedLine("abc")).toBe("interrupt requested for agent abc");
  });

  it("list_agents, and its rows for both scopes", () => {
    expect(LIST_AGENTS_DECLARATION.name).toBe("list_agents");
    expect(LIST_AGENTS_DECLARATION.description).toBe(
      "List subagents you started, with their ids, labels, and status. running means it is working; inactive means it is not currently working. You will be notified when a subagent finishes; there is no need to keep checking its status. Use send_message to continue the conversation.",
    );
    const p = params(LIST_AGENTS_DECLARATION);
    expect(p.properties.scope!.enum).toEqual(["children", "descendants"]);
    expect(p.properties.scope!.description).toBe(
      "children (default) lists direct children, which accept send_message in any status. descendants lists the whole tree below you with each entry's parent session id and depth; entries deeper than 1 accept only interrupt_agent.",
    );
    const rows = [
      { id: "a1", label: "Find the menu", status: "running" as const },
      { id: "b2", label: "Fix the footer", status: "inactive" as const },
    ];
    expect(listAgentsText(rows, "children")).toBe("a1 [running] — Find the menu\nb2 [inactive] — Fix the footer");
    expect(listAgentsText(rows, "descendants")).toBe("a1 [running] parent=len depth=1 — Find the menu\nb2 [inactive] parent=len depth=1 — Fix the footer");
    expect(listAgentsText([], "children")).toBe("(no subagents)");
  });

  it("the errors", () => {
    expect(unavailableError("abc")).toBe('subagent "abc" is unavailable');
    expect(belongsToAnotherParentError("xyz")).toBe('subagent "xyz" belongs to another parent session');
    expect(parentGoneError()).toBe("direct parent is not live; the message was not delivered");
  });
});

describe("the control tools (phase 2)", () => {
  function control(over: Record<string, unknown> = {}) {
    const calls: { name: string; arg: unknown }[] = [];
    const subagents = {
      launch: async () => ({ ok: true as const, id: "r1" }),
      fork: async (o: unknown) => {
        calls.push({ name: "fork", arg: o });
        return { ok: true as const, id: "f1" };
      },
      send: async (o: unknown) => {
        calls.push({ name: "send", arg: o });
        return { ok: true as const, resumed: true, preset: "Explore", description: "Find the menu" };
      },
      interrupt: async (id: string) => {
        calls.push({ name: "interrupt", arg: id });
        return true;
      },
      list: async () => [
        { id: "r1", label: "Find the menu", status: "running" as const },
        { id: "r2", label: "Fix the footer", status: "inactive" as const },
      ],
      ...over,
    };
    return { deps: { subagents } as unknown as AgentDeps, calls };
  }

  it("subagent_fork starts a fork and answers with its id; its card names the run", async () => {
    const { deps, calls } = control();
    const out = await toolSubagentFork(session, deps, { description: "Review", prompt: "Review it." });
    expect(out.response).toEqual({ ok: true, tool_result: "started subagent f1" });
    expect(out.action).toMatchObject({ tool: "subagent_fork", ok: true, summary: "Review" });
    expect(out.subagent).toEqual({ id: "f1", preset: "general-purpose" });
    expect(calls).toEqual([{ name: "fork", arg: { description: "Review", prompt: "Review it." } }]);
    expect((await toolSubagentFork(session, deps, { description: "", prompt: "x" })).response).toMatchObject({ ok: false, error: "invalid_arguments" });
  });

  it("a fork passes isolation on, and a bad one is refused", async () => {
    const { deps, calls } = control();
    expect((await toolSubagentFork(session, deps, { description: "Review", prompt: "Review it.", isolation: "worktree" })).response.ok).toBe(true);
    expect(calls).toEqual([{ name: "fork", arg: { description: "Review", prompt: "Review it.", isolation: "worktree" } }]);
    expect((await toolSubagentFork(session, deps, { description: "Review", prompt: "Review it.", isolation: "remote" })).response).toEqual({ ok: false, error: "invalid_arguments", message: "isolation must be worktree." });
    expect(calls).toHaveLength(1);
  });

  it("send_message delivers, and a child it woke gets its card", async () => {
    const { deps, calls } = control();
    const out = await toolSendMessage(session, deps, { agent_id: "r1", message: "Also the footer." });
    expect(out.response).toEqual({ ok: true, tool_result: "message delivered to agent r1" });
    expect(out.action).toMatchObject({ tool: "send_message", ok: true, summary: "Find the menu" });
    expect(out.subagent).toEqual({ id: "r1", preset: "Explore" });
    expect(calls).toEqual([{ name: "send", arg: { id: "r1", message: "Also the footer." } }]);
  });

  it("send_message to a running child: delivered, no new card", async () => {
    const { deps } = control({ send: async () => ({ ok: true as const, resumed: false, preset: "Explore", description: "Find the menu" }) });
    const out = await toolSendMessage(session, deps, { agent_id: "r1", message: "Hurry." });
    expect(out.response).toEqual({ ok: true, tool_result: "message delivered to agent r1" });
    expect(out.subagent).toBeUndefined();
  });

  it("send_message passes on DeepSeek's unavailable, and refuses an empty call", async () => {
    const { deps } = control({ send: async () => ({ ok: false as const, code: "unavailable" as const, message: 'subagent "zz" is unavailable' }) });
    expect((await toolSendMessage(session, deps, { agent_id: "zz", message: "x" })).response).toEqual({ ok: false, error: "unavailable", message: 'subagent "zz" is unavailable' });
    expect((await toolSendMessage(session, deps, { agent_id: "r1", message: " " })).response).toMatchObject({ ok: false, error: "invalid_arguments" });
    expect((await toolSendMessage(session, deps, { message: "x" })).response).toMatchObject({ ok: false, error: "invalid_arguments" });
  });

  it("interrupt_agent asks and answers at once, as DeepSeek's", async () => {
    const { deps, calls } = control({ interrupt: async () => false });
    expect((await toolInterruptAgent(session, deps, { agent_id: "r1" })).response).toEqual({ ok: true, tool_result: "interrupt requested for agent r1" });
    expect(calls).toEqual([]);
    const live = control();
    await toolInterruptAgent(session, live.deps, { agent_id: "r1" });
    expect(live.calls).toEqual([{ name: "interrupt", arg: "r1" }]);
  });

  it("list_agents renders DeepSeek's rows, children by default", async () => {
    const { deps } = control();
    expect((await toolListAgents(session, deps, {})).response).toEqual({ ok: true, tool_result: "r1 [running] — Find the menu\nr2 [inactive] — Fix the footer" });
    expect((await toolListAgents(session, deps, { scope: "descendants" })).response).toMatchObject({ tool_result: "r1 [running] parent=len depth=1 — Find the menu\nr2 [inactive] parent=len depth=1 — Fix the footer" });
    expect((await toolListAgents(session, deps, { scope: "siblings" })).response).toMatchObject({ ok: false, error: "invalid_arguments" });
    const none = control({ list: async () => [] });
    expect((await toolListAgents(session, none.deps, {})).response).toEqual({ ok: true, tool_result: "(no subagents)" });
  });

  it("with subagents off, each one says so", async () => {
    const off = {} as AgentDeps;
    for (const out of [
      await toolSubagentFork(session, off, { description: "a", prompt: "b" }),
      await toolSendMessage(session, off, { agent_id: "r1", message: "x" }),
      await toolInterruptAgent(session, off, { agent_id: "r1" }),
      await toolListAgents(session, off, {}),
    ]) {
      expect(out.response).toMatchObject({ ok: false, error: "subagents_disabled" });
    }
  });
});

describe("isolation (phase 4)", () => {
  it("isolation is offered only when asked", async () => {
    const { subagentDeclaration, subagentForkDeclaration } = await import("./tool");
    const props = (d: Record<string, unknown>) => (d.parameters as { properties: Record<string, Record<string, unknown>> }).properties;
    expect(props(subagentDeclaration()).isolation).toBeUndefined();
    expect(props(subagentForkDeclaration()).isolation).toBeUndefined();
    expect(subagentForkDeclaration()).toEqual(SUBAGENT_FORK_DECLARATION);
    for (const d of [subagentDeclaration({ isolation: true }), subagentForkDeclaration({ isolation: true })]) {
      const p = props(d).isolation!;
      expect(p).toMatchObject({ type: "STRING", enum: ["worktree"] });
      expect(String(p.description)).toContain("its own copy of the project, on its own git branch");
      expect(String(p.description)).toContain("/tmp");
    }
  });

  it("a launch passes isolation on", async () => {
    const { deps, launched } = launching();
    expect((await toolSubagent(session, deps, { description: "x", prompt: "y", isolation: "worktree" })).response.ok).toBe(true);
    expect(launched).toEqual([{ description: "x", prompt: "y", preset: "general-purpose", isolation: "worktree" }]);
  });

  it("a bad isolation is refused", async () => {
    const { deps, launched } = launching();
    expect((await toolSubagent(session, deps, { description: "x", prompt: "y", isolation: "remote" })).response).toEqual({ ok: false, error: "invalid_arguments", message: "isolation must be worktree." });
    expect(launched).toEqual([]);
  });
});

// As in Claude Code: the declaration never names a custom type (they come in appended messages,
// ./agent-listing.ts), so it is one declaration whatever types exist, and its `agent_preset` takes any name.
describe("custom types in the subagent tool", () => {
  it("one declaration, with no enum to leave a custom type out of", async () => {
    const { subagentDeclaration } = await import("./tool");
    expect(subagentDeclaration()).toEqual(SUBAGENT_DECLARATION);
    expect((SUBAGENT_DECLARATION.parameters as any).properties.agent_preset).toEqual({ type: "STRING", description: "The type of subagent; general-purpose when omitted." });
    expect(SUBAGENT_DECLARATION.description).toContain(" Custom types are listed in <system-reminder> messages in the conversation. Its final message is not shown");
  });
  it("OpenLen's types are in the description", () => {
    expect(SUBAGENT_DECLARATION.description).toContain("OpenLen's types: len-design: Designs or redesigns");
    expect(SUBAGENT_DECLARATION.description).toContain("len-office: Makes or edits");
    expect(SUBAGENT_DECLARATION.description).toContain("len-review: Read-only code and integrity reviewer");
    expect(SUBAGENT_DECLARATION.description).not.toContain("Custom types:");
  });
  it("accepts the turn's custom type and refuses an unknown name with the available choices", async () => {
    const { deps, launched } = launching();
    Object.assign(deps.subagents!, { typeNames: () => ["general-purpose", "Explore", "Plan", "reviewer"] });
    expect((await toolSubagent(session, deps, { description: "Review", prompt: "Check it.", agent_preset: "reviewer" })).response.ok).toBe(true);
    expect(launched).toEqual([{ description: "Review", prompt: "Check it.", preset: "reviewer" }]);
    expect((await toolSubagent(session, deps, { description: "Review", prompt: "Check it.", agent_preset: "missing" })).response).toMatchObject({ ok: false, message: "agent_preset must be one of: general-purpose, Explore, Plan, reviewer" });
  });
});

it("refreshes types before validating a newly created type", async () => {
  const { deps, launched } = launching();
  const names = ["general-purpose"];
  Object.assign(deps.subagents!, { typeNames: () => names, refreshTypes: async () => { names.push("reviewer"); } });
  const result = await toolSubagent(session, deps, { description: "Review", prompt: "Check.", agent_preset: "reviewer" });
  expect(result.response.ok).toBe(true);
  expect(launched).toMatchObject([{ preset: "reviewer" }]);
});

describe("model: a subagent in Len Spark", () => {
  const withSpark = (answer: Record<string, unknown> = {}) => {
    const { deps, launched } = launching();
    const launch = deps.subagents!.launch;
    (deps.subagents as { launch: unknown }).launch = async (o: never) => ({ ...(await launch(o)), ...answer });
    (deps.subagents as { sparkAvailable?: boolean }).sparkAvailable = true;
    return { deps, launched };
  };

  it("passes the model on, and its card says which one it runs", async () => {
    const { deps, launched } = withSpark({ model: "len-spark" });
    const out = await toolSubagent(session, deps, { description: "x", prompt: "y", model: "len-spark" });
    expect(launched).toEqual([{ description: "x", prompt: "y", preset: "general-purpose", model: "len-spark" }]);
    expect(out.subagent).toEqual({ id: "r1", preset: "general-purpose", model: "len-spark" });
  });

  it("the card follows the launcher: a type whose file fixes the model shows it with nothing asked", async () => {
    const { deps, launched } = withSpark({ model: "len-spark" });
    expect((await toolSubagent(session, deps, { description: "x", prompt: "y" })).subagent).toMatchObject({ model: "len-spark" });
    expect(launched[0]).not.toHaveProperty("model");
  });

  it("refuses another model where the parameter is offered", async () => {
    const { deps, launched } = withSpark();
    expect((await toolSubagent(session, deps, { description: "x", prompt: "y", model: "haiku" })).response).toEqual({ ok: false, error: "invalid_arguments", message: "model must be len-spark; omit it to use your own model." });
    expect(launched).toEqual([]);
  });

  it("where it is not offered, another model is ignored as before and len-spark is refused, never run at Len's price in silence", async () => {
    const { deps, launched } = launching();
    expect((await toolSubagent(session, deps, { description: "x", prompt: "y", model: "haiku" })).response.ok).toBe(true);
    expect(launched).toEqual([{ description: "x", prompt: "y", preset: "general-purpose" }]);
    expect((await toolSubagent(session, deps, { description: "x", prompt: "y", model: "len-spark" })).response).toEqual({ ok: false, error: "invalid_arguments", message: "len-spark is not available here; omit model to use your own." });
    expect(launched).toHaveLength(1);
  });

  it("a child woken by send_message keeps its label", async () => {
    const deps = { subagents: { send: async () => ({ ok: true, resumed: true, preset: "Explore", description: "Find", model: "len-spark" }) } } as unknown as AgentDeps;
    expect((await toolSendMessage(session, deps, { agent_id: "r1", message: "go on" })).subagent).toEqual({ id: "r1", preset: "Explore", model: "len-spark" });
  });
});
