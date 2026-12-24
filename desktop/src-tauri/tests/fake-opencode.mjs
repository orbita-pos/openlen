// An OpenCode for the tests. Where it is started it keeps how, in `calls`, and what it heard, in `heard`. What a turn does
// is in the prompt. No network.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const own = /^(OPENCODE_|XDG_)/;
const vars = Object.fromEntries(Object.entries(process.env).filter(([k]) => own.test(k.toUpperCase())));
const config = JSON.parse(vars.OPENCODE_CONFIG_CONTENT ?? "null");
delete vars.OPENCODE_CONFIG_CONTENT;
const heard = `${process.env.FAKE_PLACE}/heard`;
appendFileSync(`${process.env.FAKE_PLACE}/calls`, JSON.stringify({ args: process.argv.slice(2), vars, config }) + "\n");

const sessionId = "s1";
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const update = (u) => send({ method: "session/update", params: { sessionId, update: u } });
const names = ["big-pickle", "nemotron-3.5-lightning-free", "hy4-flash-free", "deepseek-v4.1-flash-free"];
const models = names.map((n) => ({ value: `opencode/${n}`, name: `OpenCode / ${n}` })).concat({ value: "anthropic/claude", name: "Claude" });
const options = [{ optionId: "once", name: "Allow once", kind: "allow_once" }, { optionId: "always", name: "Always allow", kind: "allow_always" }, { optionId: "reject", name: "Reject", kind: "reject_once" }];
let prompt = null, allowed = () => {}, mode = "build";
const end = (stopReason = "end_turn") => { send({ id: prompt, result: { stopReason } }); prompt = null; };
const say = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
const ask = (toolCall, then) => { allowed = then; send({ id: "p", method: "session/request_permission", params: { sessionId, options, toolCall: { status: "pending", ...toolCall } } }); };
const turns = {
  hello() { say("Hello"); end(); },
  // As the real one: only what it asks with carries the change of a new file.
  write(path) {
    const step = { toolCallId: "w", name: "write", kind: "edit" };
    update({ sessionUpdate: "tool_call", ...step, title: "write", status: "pending", locations: [], rawInput: {} });
    update({ sessionUpdate: "tool_call_update", ...step, title: "write", status: "in_progress", locations: [{ path }], rawInput: { path, content: "hola" } });
    ask({ ...step, title: path, locations: [{ path }], rawInput: { path, content: "hola" }, content: [{ type: "diff", path, newText: "hola" }] }, () => {
      update({ sessionUpdate: "tool_call_update", toolCallId: "w", status: "completed", content: [{ type: "content", content: { type: "text", text: "Wrote it" } }] });
      end();
    });
  },
  run(command) { ask({ toolCallId: "r", name: "shell", kind: "execute", title: command, rawInput: { command } }, () => end()); },
  retry() {
    const said = (it) => update({ sessionUpdate: "session_info_update", _meta: { "opencode/retry": it } });
    said({ attempt: 1, nextRetryAt: "2026-10-02T12:00:05.000Z" }); said({ attempt: 2, nextRetryAt: "soon" }); said(null);
    update({ sessionUpdate: "session_info_update", title: "x" });
    end();
  },
  // As the real one: its list is one more step, and what ends it says nothing of it.
  tasks() {
    const step = { toolCallId: "t", kind: "other", locations: [] }, todos = [{ content: "Read", status: "in_progress" }];
    update({ sessionUpdate: "tool_call", ...step, name: "todowrite", title: "todowrite", status: "pending", rawInput: {} });
    update({ sessionUpdate: "tool_call_update", ...step, title: "todowrite", status: "in_progress", rawInput: { todos } });
    update({ sessionUpdate: "tool_call_update", toolCallId: "t", status: "completed", locations: [], content: [], rawOutput: { metadata: { todos } } });
    end();
  },
  spent() { send({ id: prompt, error: { code: -32603, message: "Free usage exceeded" } }); prompt = null; },
  leave() { mode = "build"; update({ sessionUpdate: "current_mode_update", currentModeId: mode }); end(); },
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params, result } = JSON.parse(line);
  const said = params?.configId ? `=${params.value}` : params?.modeId ? `=${params.modeId}` : "";
  if (method) appendFileSync(heard, `${method}${said}\n`);
  if (id === "p") return result.outcome.optionId === "once" ? allowed() : end("cancelled");
  if (method === "initialize") return send({ id, result: { protocolVersion: 1 } });
  if (method === "session/new") return send({ id, result: { sessionId, configOptions: [{ id: "model", currentValue: "opencode/big-pickle", options: models }, { id: "mode", currentValue: "build" }] } });
  if (method === "session/set_config_option" && !models.some((m) => m.value === params.value)) return send({ id, error: { code: -32602, message: "model not found" } });
  if (method === "session/prompt") { prompt = id; const [what, ...rest] = params.prompt[0].text.split(" "); return turns[what](rest.join(" ")); }
  if (method === "session/cancel") return prompt !== null && end("cancelled");
  if (id) send({ id, result: {} });
});
