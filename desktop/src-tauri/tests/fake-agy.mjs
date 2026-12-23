// An Antigravity for the tests, as far as it says whose it is. Its folder holds what it answers. No account, no network.
// Like the real one: a folder without the order to keep the sign-in in a file still answers for the usual account.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const file = process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === "1";
appendFileSync("calls", JSON.stringify({ args, file, key: process.env.GEMINI_API_KEY ?? null }) + "\n");
const at = args.findIndex((a) => a === "--gemini_dir");
// The real one only takes the other spelling after `acp`.
if (args.includes("--gemini-dir")) process.exit(2);
const home = at < 0 ? null : args.splice(at, 2)[1];
const kept = home && join(home, "antigravity-cli", "antigravity-oauth-token-unified");
const own = file && home && !existsSync("ignores");
const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
const who = own ? read(kept) : read("nobody") === null ? "usual@example.com" : null;
const how = read("how") ?? "Google OAuth";
const [what, more] = args;
if (what === "login" && more === "--status") {
  if (existsSync("fails") || who === null) {
    console.error(existsSync("fails") ? "Error: network" : "Error: not signed in; run 'agy.exe login' to sign in");
    process.exit(1);
  }
  console.log(`Signed in as ${who} (${how}).`);
} else if (what === "login") {
  if (own) {
    mkdirSync(join(home, "antigravity-cli"), { recursive: true });
    writeFileSync(kept, "new@example.com");
  }
} else if (what === "usage") {
  if (existsSync("fails") || who === null) process.exit(1);
  const buckets = [{ window: "5h", remaining_fraction: Number(/\d+/.exec(who)?.[0] ?? 100) / 100, reset_time: null }];
  console.log(JSON.stringify({ command: { data: { groups: [{ name: "Gemini Models", buckets }] } } }));
} else if (what === "acp") {
  const say = (id, rest) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...rest }) + "\n");
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, method } = JSON.parse(line);
    if (method === "session/new" && who === null) say(id, { error: { code: -32000, message: "Authentication required" } });
    else if (id) say(id, { result: method === "session/new" ? { sessionId: "s", configOptions: [{ id: "model", currentValue: who, options: [] }] } : { protocolVersion: 1 } });
  });
} else process.exit(2);
