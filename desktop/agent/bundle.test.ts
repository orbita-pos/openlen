// The file that travels, started as the app starts it.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { connect, type Host } from "./rpc";

const desktop = join(import.meta.dirname, "..");
const repo = join(desktop, "..");
let root = "";
let made: { imports: string[]; packages: string[]; files: string[] };
beforeAll(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "len-bundle-")));
  const { build } = createRequire(join(repo, "package.json"))("esbuild");
  const { buildLen } = (await import("../scripts/build-len.mjs" as string)) as { buildLen(o: object): Promise<typeof made> };
  made = await buildLen({ build, desktop, outfile: join(root, "len.mjs"), version: "9.9.9" });
  for (const f of ["pdf", "pdf.worker"]) copyFileSync(join(repo, "node_modules", "pdfjs-dist", "legacy", "build", `${f}.min.mjs`), join(root, `${f}.min.mjs`));
}, 60_000);
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));

it("is small, and only asks for Node's own", () => {
  expect(statSync(join(root, "len.mjs")).size).toBeLessThan(600_000);
  expect(made.imports.filter((i) => !i.startsWith("node:"))).toEqual([]);
  expect(made.files.filter((f) => /^lib\/(db|credits|auth|projects|publish)/.test(f))).toEqual([]);
});

it("says its version, works in a folder, searches in a thread of its own, reads a PDF, and ends with the app", async () => {
  const cwd = join(root, "proj");
  mkdirSync(cwd);
  writeFileSync(join(cwd, "a.txt"), "needle\n");
  writeFileSync(join(cwd, "bad.txt"), `${"a".repeat(60)}!\n`);
  writeFileSync(join(cwd, "a.pdf"), "%PDF-1.4\nnothing");
  const version = spawn(process.execPath, [join(root, "len.mjs"), "--version"]);
  expect(await new Promise((r) => version.stdout.once("data", (d) => r(String(d).trim())))).toBe("9.9.9");

  const child = spawn(process.execPath, [join(root, "len.mjs"), "--home", join(root, "home")], { stdio: ["pipe", "pipe", "ignore"] });
  const over = new Promise((r) => child.once("exit", r));
  const done = { type: "done", stopReason: { kind: "end_turn" } };
  const script = [
    [{ type: "function_call", name: "Grep", args: { pattern: "needle" } }, { type: "function_call", name: "Read", args: { file_path: "a.pdf" } }, done],
    [{ type: "text_delta", text: "ok" }, done],
  ];
  const bodies: { messages: { functionResponses?: { response: Record<string, unknown> }[] }[] }[] = [];
  const host: Host = connect(child.stdout!, child.stdin!, (method, params) => {
    if (method === "_openlen/offer") return { status: 200, body: { v: 1, modes: [{ id: "len", name: "Len", compaction: { thresholdTokens: 9e5, retainTokens: 1e3 } }], balance: 1, allotment: 1 } };
    if (method !== "_openlen/call") return null;
    bodies.push(params.body as never);
    for (const line of script.shift()!) host.notify("_openlen/line", { id: params.id, line });
    return { status: 200 };
  }, () => {});
  await host.request("initialize", { protocolVersion: 1 });
  const { sessionId } = await host.request<{ sessionId: string }>("session/new", { cwd, mcpServers: [] });
  expect(await host.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "go" }] })).toEqual({ stopReason: "end_turn" });
  const said = bodies[1]!.messages.at(-1)!.functionResponses!.map((r) => String(r.response.tool_result));
  expect(said[0]).toContain("a.txt");
  // pdf.js was found and read it: it says that this one is broken.
  expect(said[1]).toContain("damaged");
  child.stdin!.end();
  expect(await over).toBe(0);
}, 60_000);
