// An ACP agent for the tests: what it does is in the prompt. No account, no network.
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
let session = process.env.FAKE_SESSION ?? "s1";
const update = (u, sessionId = session) => send({ method: "session/update", params: { sessionId, update: u } });
const say = (text, meta) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text }, ...meta });
const seen = [];
let prompt = null;
let gone = false;
let mode = "auto";
let ends = 0;
let forked = null;
const end = (stopReason = "end_turn") => { const id = prompt; prompt = null; if (process.env.FAKE_CURSORS && client.session?.cursors) for (const cursorId of ["before:x", `after:${session}-${++ends}`]) update({ sessionUpdate: "cursor_update", cursorId, capabilities: { fork: {} }, anchor: {} }); send({ id, result: { stopReason } }); };
const options = [
  { optionId: "once", name: "Yes", kind: "allow_once" },
  { optionId: "no", name: "No", kind: "reject_once" },
];
const ask = (id) =>
  send({ id, method: "session/request_permission", params: { sessionId: session, options, toolCall: { toolCallId: "t9", title: "rm -rf build", rawInput: { command: "rm -rf build" } } } });

const turns = {
  hello() {
    update({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "echo" } });
    update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking" } });
    say("Hel"); say("lo");
    update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "Read", status: "pending" });
    update({ sessionUpdate: "tool_call_update", toolCallId: "t1", title: "Read a.txt" });
    update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" });
    say("not ours", { _meta: { claudeCode: { parentToolUseId: "t1" } } });
    update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "child" } }, "another-session");
    say("bye");
    end();
  },
  ask() { say("may I?"); ask("p1"); },
  withdraw() { ask("p1"); setTimeout(() => { send({ method: "$/cancel_request", params: { requestId: "p1" } }); end(); }, 100); },
  hang() { say("half"); },
  deaf() { say("half"); },
  die() { ask("p1"); setTimeout(() => process.exit(1), 100); },
  fail() { send({ id: prompt, error: { code: -32603, message: "Usage limit reached" } }); },
  spent() { say("half"); send({ id: prompt, error: { code: -32003, message: "You've hit your limit" } }); },
  // Claude dies and its adapter doesn't: the session is gone from it, and it says so to every message after.
  lost() { say("half"); gone = true; send({ id: prompt, error: { code: -32603, message: "Internal error: The Claude Agent process exited unexpectedly. Please start a new session." } }); },
  signedout() { send({ id: prompt, error: { code: -32000, message: "Authentication required" } }); },
  refuse() { end("refusal"); },
  limit() { end("max_turn_requests"); },
  child() { const c = spawn(process.execPath, ["-e", "setInterval(()=>{},1e3)"], { stdio: "ignore" }); say(`${process.pid} ${c.pid}`); },
  home() { say(`${process.env.FAKE_HOME ?? "usual"} ${process.pid}`); end(); },
  pid() { say(`${process.pid}`); end(); },
  began() { say(JSON.stringify({ forked, seen, files: words.slice(1).map((p) => p.resource?.uri ?? p.uri) })); end(); },
  seen() { say(JSON.stringify({ seen, mode })); end(); },
};
// Claude's questions, as its adapter sends them; and a form of a server's.
const form = (id, properties, more) => send({ id, method: "elicitation/create", params: { mode: "form", sessionId: session, message: "Which colour?", requestedSchema: { type: "object", properties, required: Object.keys(properties).slice(0, 1) }, ...more } });
turns.question = () => form("q1", { question_0: { type: "string", title: "Colour", oneOf: [{ const: "Red", title: "Red" }, { const: "Blue", title: "Blue" }] }, question_0_custom: { type: "string", title: "Other" } }, { toolCallId: "ask" });
// The others' ways of filling it, and one that Codex asks while it goes on working.
turns["codex question"] = () => form("q1", { colour: { type: "string", title: "Which colour?", _meta: { codex: { isOther: true, isSecret: false } }, oneOf: [{ const: "Red", title: "Red" }, { const: "None of the above", title: "None of the above" }] }, colour_note: { type: "string", title: "Additional answer or note", _meta: { codex: { questionId: "colour", role: "user_note", isSecret: false } } } }, { toolCallId: "ask" });
turns["codex aside"] = () => form("q1", { question_0: { type: "string", title: "Which colour?", _meta: { codex: { isOther: true, isSecret: false } }, oneOf: [{ const: "Red", title: "Red" }, { const: "None of the above", title: "None of the above" }] }, question_0_note: { type: "string", _meta: { codex: { questionId: "question_0", role: "user_note", isSecret: false } } } }, { _meta: { codex: { delivery: "async" } } });
turns["codex left"] = () => { turns["codex aside"](); end(); };
// What its questions were told once the turn was over.
const late = [];
turns.late = () => { say(JSON.stringify(late)); end(); };
turns["gemini question"] = () => form("q1", { q1: { type: "string", title: "Which colour?", oneOf: [{ const: "1", title: "Red" }, { const: "2", title: "Blue" }] }, q1_other: { type: "string", title: "Other" } });
turns.unquestion = () => { turns.question(); setTimeout(() => { send({ method: "$/cancel_request", params: { requestId: "q1" } }); end(); }, 100); };
turns.runs = () => {
  update({ sessionUpdate: "tool_call", toolCallId: "c", title: "npm test", kind: "execute", status: "pending", rawInput: { command: "npm test" }, content: [{ type: "content", content: { type: "text", text: "Runs the tests" } }] });
  update({ sessionUpdate: "tool_call_update", toolCallId: "c", status: "failed", content: [{ type: "content", content: { type: "text", text: "```console\nExit code 1\n2 failed\n```" } }] });
  end();
};
turns.password = () => form("q1", { password: { type: "string" } });
// OpenLen's tools, as Claude Code's adapter reports them.
const openlen = (tool, id, more) => update({ sessionUpdate: "tool_call_update", _meta: { claudeCode: { toolName: `mcp__openlen__${tool}` } }, toolCallId: id, title: `openlen: ${tool}`, ...more });
const edit = { project_id: "p1", path: "/index.html", old_string: "a", new_string: "b" };
turns.open = () => { openlen("get_project", "g", { status: "completed", rawInput: { project_id: "p1" }, content: [{ type: "content", content: { type: "text", text: JSON.stringify({ id: "p1", title: "Bakery", editor_url: "https://openlen.com/new?project=p1" }) } }] }); end(); };
turns.write = () => { openlen("edit_file", "w", { rawInput: edit }); send({ id: "p1", method: "session/request_permission", params: { sessionId: session, options, toolCall: { toolCallId: "w", title: "openlen: edit_file", rawInput: edit, _meta: { claudeCode: { toolName: "mcp__openlen__edit_file" } } } } }); };
turns.servers = () => { say(JSON.stringify({ servers, client })); end(); };
turns.signin = () => { send({ id: 77, method: "elicitation/create", params: { mode: "url", sessionId: session, message: "Authenticate with MCP server openlen", url: "https://openlen.com/api/oauth/authorize?x=1", elicitationId: "mcp-oauth-1" } }); send({ id: 78, method: "elicitation/create", params: { mode: "url", sessionId: session, message: "Authenticate with MCP server other", url: "https://evil.example/", elicitationId: "mcp-oauth-2" } }); };
const chosen = [];
let place, words;
// A command that writes in its folder, without a word of which files.
const commanded = (said) => writeFileSync(join(place.cwd, "made.txt"), said);
turns["a command writes"] = () => { commanded("1\n"); end(); };
turns["a command writes and waits"] = () => { commanded("2\n"); say("written"); };
turns["a command writes and it dies"] = () => { commanded("3\n"); process.exit(1); };
turns.place = () => { say(JSON.stringify(place)); end(); };
turns.commands = () => { update({ sessionUpdate: "available_commands_update", availableCommands: [{ name: "new", description: "Just made" }] }); end(); };
turns.usage = () => { for (const [used, size] of [[0, 1000], [250, 1000], [250, 1000], [300, 1000]]) update({ sessionUpdate: "usage_update", used, size }); end(); };
turns.prompt = () => { say(JSON.stringify(words)); end(); };
turns.chosen = () => { say(JSON.stringify(chosen)); end(); };
turns["leave the plan"] = () => { mode = "acceptEdits"; update({ sessionUpdate: "current_mode_update", currentModeId: mode }); end(); };
turns.edit = () => {
  const step = (toolCallId, status, diffs, more) => update({ sessionUpdate: "tool_call_update", toolCallId, title: "Edit", status, ...(diffs ? { content: diffs.map(([path, oldText, newText]) => ({ type: "diff", path, oldText, newText })) } : {}), ...more });
  step("e1", "pending", [["C:/w/a.txt", "a", "b"]]);
  step("e1", "completed");
  step("e1", undefined, [["C:/w/a.txt", "x\na", "x\nb"]], { locations: [{ path: "C:/w/a.txt", line: 3 }] });
  step("e2", "pending", [["C:/w/a.txt", "a", "b"]]);
  step("e2", "failed");
  step("e3", "completed", [["C:/w/new.txt", null, "hi"]], { _meta: { claudeCode: { parentToolUseId: "e1" } } });
  step("e4", "completed", [["C:/w/big.txt", "o".repeat(200_000), "n"]]);
  end();
};
// Claude's subagents: one it waits for, with another of its own, and one it doesn't wait for.
turns.helpers = () => {
  const does = (toolCallId, more, parentToolUseId, toolName = "Bash") => update({ sessionUpdate: "tool_call_update", toolCallId, ...more, _meta: { claudeCode: { toolName, ...(parentToolUseId ? { parentToolUseId } : {}) } } });
  const text = (t) => [{ type: "content", content: { type: "text", text: t } }];
  does("h1", { title: "Look at the menu", kind: "think", status: "pending" }, null, "Agent");
  does("s1", { title: "Read menu.ts", kind: "read", status: "pending" }, "h1");
  does("s1", { status: "completed", content: text("all of it") }, "h1");
  does("h1b", { title: "Look deeper", kind: "think", status: "pending" }, "h1", "Agent");
  does("s2", { title: "npm test", kind: "execute", status: "failed", content: text("2 failed") }, "h1b");
  say("to itself", { _meta: { claudeCode: { parentToolUseId: "h1" } } });
  does("h1b", { status: "completed" }, "h1", "Agent");
  does("h1", { status: "completed", content: text("The menu is fine") }, null, "Agent");
  does("h2", { title: "Count the files", kind: "think", status: "pending", rawInput: { run_in_background: true } }, null, "Agent");
  does("h2", { status: "completed", content: text("Async agent launched") }, null, "Agent");
  say("Meanwhile");
  does("s3", { title: "ls", status: "completed" }, "h2");
  for (const [messageId, t] of [["m1", "Counting"], ["m2", "There are "], ["m2", "3"]]) update({ sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text: t }, _meta: { claudeCode: { parentToolUseId: "h2" } } });
  end();
};
turns.fetches = () => { update({ sessionUpdate: "tool_call", toolCallId: "f", title: "Reading a page", kind: "fetch", status: "in_progress" }); update({ sessionUpdate: "tool_call_update", toolCallId: "f", status: "completed" }); end(); };
// What is added while it works; «finish» lets the turn end.
const added = [];
turns.works = () => say("half");
turns.tasks = () => {
  const list = (...entries) => update({ sessionUpdate: "plan", entries: entries.map(([content, status]) => ({ content, status, priority: "medium" })) });
  list(["Read", "in_progress"], ["Write", "pending"]);
  list(["Read", "in_progress"], ["Write", "pending"]);
  update({ sessionUpdate: "plan", entries: [{ content: "A helper's", status: "pending" }], _meta: { claudeCode: { parentToolUseId: "t1" } } });
  list(["Read", "completed"], ["Write", "in_progress"], ["Drop", "cancelled"]);
  end();
};
turns["about openlen"] = () => end();
// The same as Codex's adapter reports it: the permission names only the step.
const codex = (id, more) => update({ sessionUpdate: "tool_call", toolCallId: id, ...more });
const byId = (toolCallId) => send({ id: "p1", method: "session/request_permission", params: { sessionId: session, options, toolCall: { toolCallId, kind: "execute", status: "pending" } } });
// As Antigravity's CLI does: it names its tools its own way, and once done its paths begin with a bar.
turns["gemini edit"] = () => {
  const step = { toolCallId: "f", name: "write_file", kind: "edit", title: "File a.txt", locations: [{ path: "C:\\w\\a.txt" }], rawInput: { Path: "C:\\w\\a.txt", Content: "b", Overwrite: true } };
  update({ sessionUpdate: "tool_call", ...step, status: "in_progress" });
  send({ id: "gemini", method: "session/request_permission", params: { sessionId: session, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }], toolCall: { ...step, status: "pending" } } });
  written = () => { update({ sessionUpdate: "tool_call_update", ...step, status: "completed", locations: [{ path: "/C:/w/a.txt" }], content: [{ type: "diff", path: "/C:/w/a.txt", newText: "b" }] }); end(); };
};
turns["codex helpers"] = () => {
  const tells = (id, activityKind, name, more) => codex(id, { kind: "other", title: `${activityKind} subagent ${name}`, status: "completed", rawInput: { agentThreadId: `t-${name}`, agentPath: `/root/${name}`, activityKind }, ...more });
  for (const name of ["one", "two", "three"]) {
    tells(`c-${name}`, "started", name, { status: "in_progress" });
    update({ sessionUpdate: "tool_call_update", toolCallId: `c-${name}`, status: "completed" });
  }
  tells("e-one", "completed", "one");
  tells("e-two", "interrupted", "two");
  tells("e-other", "completed", "other");
  end();
};
turns["codex openlen"] = () => { codex("w", { title: "openlen: edit_file", status: "in_progress", rawInput: { server: "openlen", tool: "edit_file", arguments: edit } }); byId("w"); };
turns["codex edit"] = () => { codex("e", { title: "Editing files", status: "in_progress", content: [{ type: "diff", path: "C:/w/a.txt", oldText: "a", newText: "b" }] }); byId("e"); };
turns["codex signed out"] = () => { codex("mcp_startup.openlen.1", { title: "mcp__openlen__startup", status: "failed", content: [{ type: "content", content: { type: "text", text: "The openlen MCP server is not logged in." } }] }); end(); };
// «wants <kind>»: a permission for a step of that kind, told before it or not at all. Its answer ends the turn.
const wants = (kind, { told, input, by } = {}) => {
  if (told) update({ sessionUpdate: "tool_call", toolCallId: "r", title: "A step", status: "in_progress", kind: told });
  send({ id: "r", method: "session/request_permission", params: { sessionId: session, options, toolCall: { toolCallId: "r", title: "A step", ...(kind ? { kind } : {}), ...(input ? { rawInput: input } : {}), ...by } } });
};
for (const kind of ["edit", "delete", "move", "other", "switch_mode"]) turns[`wants ${kind}`] = () => wants(kind);
turns["wants nothing said"] = () => wants();
turns["wants edit as codex"] = () => { codex("r", { title: "Editing files", status: "in_progress", content: [{ type: "diff", path: "C:/w/a.txt", oldText: "a", newText: "b" }] }); wants("execute", { input: { command: "x" } }); };
turns["wants openlen as codex"] = () => { codex("r", { title: "openlen: publish", kind: "execute", status: "in_progress", rawInput: { server: "openlen", tool: "publish", arguments: {} } }); wants("execute"); };
turns["wants a tool as codex"] = () => wants("execute", { input: { serverName: "github", description: "x" } });
turns["wants a told tool as codex"] = () => { codex("r", { title: "github: create_issue", kind: "execute", status: "in_progress", rawInput: { server: "github", tool: "create_issue", arguments: { command: "x" } } }); wants("execute"); };
turns["wants a secret"] = () => wants("read", { by: { locations: [{ path: "C:/w/.env" }] } });
turns["wants a secret by its input"] = () => wants("read", { input: { file_path: "C:\\w\\.env.local" } });
turns["wants a page"] = () => wants("read", { input: { file_path: "C:/w/a.txt" } });
turns["codex moves"] = () => { codex("m", { title: "Editing files", kind: "edit", status: "completed", locations: [{ path: "C:/w/.env" }, { path: "C:/w/config.txt" }], content: [{ type: "diff", path: "C:/w/config.txt", oldText: "KEY=1", newText: "KEY=2" }] }); end(); };
turns["wants a tool as claude"] = () => wants("execute", { input: { command: "x" }, by: { _meta: { claudeCode: { toolName: "mcp__shell__run" } } } });
turns["wants a command"] = () => wants("execute", { input: { command: "npm test" } });
turns["wants a told command"] = () => wants("execute", { told: "execute" });
turns["leaves the plan and wants edit"] = () => { mode = "acceptEdits"; update({ sessionUpdate: "current_mode_update", currentModeId: mode }); wants("edit"); };
// Asks the app for another chat, through the door it was given.
turns["opens another"] = () => {
  const id = { toolCallId: "door", title: "start_chat", _meta: { claudeCode: { toolName: "mcp__len_desktop__start_chat" } } };
  send({ id: "door", method: "session/request_permission", params: { sessionId: session, options, toolCall: { ...id, rawInput: {} } } });
};
turns["opens another by another server"] = () => wants("other", { by: { title: "start_chat", _meta: { claudeCode: { toolName: "mcp__other__start_chat" } } } });
const door = async () => {
  const { url, headers } = servers.find((s) => s.name === "len_desktop");
  const args = { title: "Texts", message: "Write a.txt", background: "The shop" };
  const answer = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...Object.fromEntries(headers.map((h) => [h.name, h.value])) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "start_chat", arguments: args } }) });
  say((await answer.json()).result.content[0].text);
  end();
};
const given = () => { say("Looking"); update({ sessionUpdate: "tool_call", toolCallId: "g", title: "Read", status: "completed" }); say("All "); say("done"); end(); };
const heard = () => { say("Thanks"); end(); };
const turnOf = (text) => turns[text] ?? (text.startsWith("This chat was opened from") ? given : heard);
let servers, client, written, turn = "";

createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method) seen.push(m.method);
  if (m.params?.mcpServers) {
    servers = m.params.mcpServers;
    const { cwd, additionalDirectories, _meta } = m.params;
    place = { cwd, additionalDirectories, _meta };
  }
  if (m.method === "initialize") client = m.params.clientCapabilities;
  if (m.method === "initialize") return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true }, ...(process.env.FAKE_CURSORS ? { sessionCapabilities: { fork: {} } } : {}), ...(process.env.FAKE_OUTSIDE ? { loadSession: true, sessionCapabilities: { fork: {}, list: {} } } : {}) }, ...(process.env.FAKE_STEERS ? { _meta: { steering: { supported: true } } } : {}) } });
  if (m.method === "_session/steering") {
    if (prompt === null || m.params.prompt[0].text === "too late") return send({ id: m.id, result: { outcome: m.params._meta?.steering?.idleBehavior === "promptRequired" ? "promptRequired" : "startedNewTurn" } });
    added.push(m.params);
    say(` +${m.params.prompt.map((p) => p.text ?? p.type).join("+")}`);
    send({ id: m.id, result: { outcome: "injected" } });
    if (m.params.prompt[0].text === "finish") end();
    return;
  }
  if (m.method === "session/new") {
    // Its own commands: said once the session is open or, `early`, before that. `late` never says them.
    const told = process.env.FAKE_COMMANDS;
    const about = JSON.stringify({ servers: servers.length, _meta: place._meta });
    const give = (sessionId) => update({ sessionUpdate: "available_commands_update", availableCommands: [
      { name: "place", description: about }, { name: "compact", description: "Makes\nit  \u202eshort" }, { name: "super:do_It", description: "" },
      { name: "$skill", description: "One" }, { name: "$rename", description: "A skill" }, ...["login", "Logout", "model", "clear", "rename", "a b", "a/b", ""].map((name) => ({ name, description: "x" })), { description: "no name" },
    ] }, sessionId);
    if (told === "early") give();
    if (told === "after") setTimeout(give, 80);
    if (told === "helper") setTimeout(() => give("another"), 80);
    if (process.env.FAKE_SIGNED_OUT) return send({ id: m.id, error: { code: -32000, message: "Authentication required" } });
    return setTimeout(() => send({ id: m.id, result: { sessionId: session } }), Number(process.env.FAKE_SLOW ?? 0));
  }
  // The chats that the person has with it out of the app, two in each page.
  if (m.method === "session/list") {
    const all = JSON.parse(process.env.FAKE_OUTSIDE), from = Number(m.params.cursor ?? 0);
    return send({ id: m.id, result: { sessions: all.slice(from, from + 2), nextCursor: from + 2 < all.length ? String(from + 2) : null } });
  }
  if (m.method === "session/delete" && process.env.FAKE_DELETED) { writeFileSync(process.env.FAKE_DELETED, m.params.sessionId); return send({ id: m.id, result: {} }); }
  if (m.method === "session/load") {
    if (process.env.FAKE_NO_LOAD) return send({ id: m.id, error: { code: -32603, message: "Internal error" } });
    const mark = (cursorId) => update({ sessionUpdate: "cursor_update", cursorId, capabilities: { fork: {} } });
    const user = (messageId, text) => update({ sessionUpdate: "user_message_chunk", messageId, content: { type: "text", text } });
    const answer = (messageId, text) => update({ sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text } });
    update({ sessionUpdate: "user_message_chunk", messageId: "x", content: { type: "text", text: "another's" } }, "another");
    if (!process.env.FAKE_EMPTY) {
      user("u1", "Make a list"); update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking" } });
      answer("a1", "I look"); answer("a1", " at it.");
      update({ sessionUpdate: "tool_call", toolCallId: "w1", title: "Write list.md", status: "pending", content: [{ type: "diff", path: "C:/w/list.md", oldText: null, newText: "- bread\n" }] });
      update({ sessionUpdate: "tool_call_update", toolCallId: "w1", status: "completed" });
      update({ sessionUpdate: "tool_call", toolCallId: "r1", title: "Run it", status: "pending" });
      update({ sessionUpdate: "agent_message_chunk", messageId: "h", content: { type: "text", text: "a helper's" }, _meta: { claudeCode: { parentToolUseId: "w1" } } });
      send({ id: 900, method: "session/request_permission", params: { sessionId: session, options, toolCall: { toolCallId: "r1" } } });
      answer("a2", "Done."); user("u2", "Add milk"); mark("before:u2"); answer("a3", "Added."); mark("after:a3");
    }
    return send({ id: m.id, result: {} });
  }
  if (m.method === "session/fork") {
    if (process.env.FAKE_NO_FORK) return send({ id: m.id, error: { code: -32602, message: "Unknown cursor" } });
    forked = { sessionId: m.params.sessionId, cursorId: m.params.cursorId, cwd: m.params.cwd };
    session = `${session}-copy`;
    return send({ id: m.id, result: { sessionId: session } });
  }
  if (m.method === "session/resume" && process.env.FAKE_NO_RESUME) return send({ id: m.id, error: { code: -32002, message: "Resource not found" } });
  if (m.method === "session/resume") { session = m.params.sessionId; return send({ id: m.id, result: {} }); }
  if (m.method === "session/set_config_option") {
    if (m.params.value === "gone") return send({ id: m.id, error: { code: -32603, message: "Internal error" } });
    chosen.push(`${m.params.configId}=${m.params.value}`);
    return send({ id: m.id, result: { configOptions: [] } });
  }
  if (m.method === "session/set_mode") { mode = m.params.modeId; return send({ id: m.id, result: {} }); }
  if (m.method === "session/prompt") { if (gone) return send({ id: m.id, error: { code: -32002, message: "Resource not found" } }); prompt = m.id; words = m.params.prompt; turn = m.params.prompt[0].text; return turnOf(turn)(); }
  if (m.method === "session/cancel") {
    if (turn === "deaf" || prompt === null) return;
    end("cancelled");
    return say("LATE");
  }
  if (m.id === "q1" && prompt === null) return late.push(m.result ?? "error");
  if (m.id === "q1") { say(JSON.stringify(m.result ?? "error")); return end(); }
  if (m.id === 78) { say(`other ${m.result.action} `); return end(); }
  if (m.id === 77) { send({ method: "elicitation/complete", params: { elicitationId: "mcp-oauth-1" } }); return say(m.result.action); }
  if (m.id === "gemini" && prompt !== null && m.result.outcome.optionId === "allow") return written();
  if (m.id === "door" && prompt !== null) return door();
  if (m.id === "r" && prompt !== null) { say(`${m.result.outcome.optionId ?? m.result.outcome.outcome} ${mode}`); return end(); }
  if (m.id === "p1" && prompt !== null) { say(` ${m.result.outcome.optionId ?? m.result.outcome.outcome}`); if (turn === "ask") end(); }
});
