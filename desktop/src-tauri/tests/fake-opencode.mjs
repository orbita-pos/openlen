// An OpenCode for the tests. Where it is started it keeps how, in `calls`, and what it heard, in `heard`. What a turn does
// is in the prompt. Who is signed in is in `account`, which the tests write too. It listens only on this computer.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";

const own = /^(OPENCODE_|XDG_)/;
const vars = Object.fromEntries(Object.entries(process.env).filter(([k]) => own.test(k.toUpperCase())));
const config = JSON.parse(vars.OPENCODE_CONFIG_CONTENT ?? "null");
delete vars.OPENCODE_CONFIG_CONTENT;
delete vars.OPENCODE_PASSWORD;
// The test's own folder: its things are in `home/own/data`.
const place = join(process.env.XDG_DATA_HOME, "../../..");
const heard = join(place, "heard");
const serving = process.argv.includes("serve");
appendFileSync(join(place, serving ? "served" : "calls"), JSON.stringify({ args: process.argv.slice(2), vars, config }) + "\n");

const sessionId = "s1";
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const update = (u) => send({ method: "session/update", params: { sessionId, update: u } });
const price = (input, output) => [{ input, output, cache: { read: 0, write: 0 } }];
const all = [["opencode", "gpt", "GPT", price(1, 8)], ["opencode", "big-pickle", "Big Pickle", price(0, 0)], ["opencode-go", "glm", "GLM", price(1, 2)], ["opencode", "claude", "Claude", price(3, 15)], ["anthropic", "claude", "Claude", price(3, 15)]];
const models = all.map(([of, id, name]) => ({ value: `${of}/${id}`, name: `${of} / ${name}` }));
if (serving) serve();

function serve() {
  const file = join(place, "account");
  const read = () => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return { connections: [{ type: "credential", id: "crd_1", label: "Default" }] }; } };
  let asked = 0;
  const paths = {
    // As the real one: at first its parts aren't there yet.
    "GET /api/plugin": () => (asked++ ? [{ id: "x" }] : []),
    "GET /api/integration/opencode": () => ({ id: "opencode", connections: read().connections }),
    "GET /api/model": () => all.filter(([of]) => !read().without?.includes(of)).map(([providerID, id, name, cost]) => ({ providerID, id, name, cost, enabled: true })),
    "POST /api/integration/opencode/connect/oauth": () => ({ attemptID: "con_1", url: read().url ?? "https://opencode.ai/console/device?user_code=ABCD-1234&client_id=opencode-cli", instructions: "Enter code: ABCD-1234", mode: "auto" }),
    "GET /api/integration/opencode/connect/oauth/con_1": () => {
      const now = read(), status = now.signs ?? "pending";
      if (status === "complete") writeFileSync(file, JSON.stringify({ ...now, connections: [...now.connections, { type: "credential", id: "crd_new", label: "Default" }], signs: "done" }));
      return { status };
    },
    "DELETE /api/integration/opencode/connect/oauth/con_1": () => null,
  };
  const server = createServer((request, answer) => {
    const what = `${request.method} ${request.url}`;
    if (request.headers.authorization !== `Basic ${Buffer.from(`opencode:${process.env.OPENCODE_PASSWORD}`).toString("base64")}`) return answer.writeHead(401).end();
    if (request.url !== "/api/plugin") appendFileSync(heard, `${what}\n`);
    const gone = /^DELETE \/api\/credential\/(\w+)$/.exec(what)?.[1];
    if (gone) writeFileSync(file, JSON.stringify({ ...read(), connections: read().connections.filter((c) => c.id !== gone) }));
    if (!gone && !paths[what]) return answer.writeHead(404).end();
    const data = gone ? null : paths[what]();
    if (data === null) return answer.writeHead(204).end();
    answer.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ location: {}, data }));
  });
  server.listen(0, "127.0.0.1", () => process.stdout.write(`${JSON.stringify({ url: `http://127.0.0.1:${server.address().port}` })}\n`));
  process.stdin.on("end", () => process.exit());
}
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
  spent() { send({ id: prompt, error: { code: -32003, message: "Usage limit reached" } }); prompt = null; },
  leave() { mode = "build"; update({ sessionUpdate: "current_mode_update", currentModeId: mode }); end(); },
};
if (!serving) createInterface({ input: process.stdin }).on("line", (line) => {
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
