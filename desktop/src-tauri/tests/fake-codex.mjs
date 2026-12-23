// A Codex for the tests, as far as it says whose it is. What it answers is in its folder. No account, no network.
import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const home = process.env.CODEX_HOME;
const read = (name) => (home && existsSync(join(home, name)) ? readFileSync(join(home, name), "utf8") : "");
const sandbox = /^sandbox = "(\w+)"/m.exec(read("config.toml"))?.[1];
// An older one doesn't know every kind.
if (sandbox && read("unknown") === sandbox) process.exit(1);
if (process.argv[2] === "logout") {
  if (existsSync(join(home, "stuck"))) process.exit(1);
  rmSync(join(home, "auth.json"), { force: true });
  process.exit(0);
}
if (home) appendFileSync(join(home, "asked"), "x");
const who = home ? (existsSync(join(home, "auth.json")) ? JSON.parse(read("auth.json")) : null) : { type: "chatgpt", email: "usual@example.com" };
const answers = {
  initialize: {},
  "account/read": { account: who, requiresOpenaiAuth: true },
  "config/read": { config: {} },
  "model/list": { data: [] },
  "windowsSandbox/readiness": { status: home ? read("status") || (sandbox && !read("cant").includes(sandbox) ? "ready" : "notConfigured") : "ready" },
  "account/rateLimits/read": { rateLimits: { limitId: "codex", planType: who?.email, primary: { windowDurationMins: 300, usedPercent: 7 } } },
};
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method } = JSON.parse(line);
  // Slow enough for two to be asked at once.
  if (id) setTimeout(() => process.stdout.write(JSON.stringify(method.startsWith("windows") && read("old") ? { id, error: { code: -32601, message: "no" } } : { id, result: answers[method] }) + "\n"), 20);
});
