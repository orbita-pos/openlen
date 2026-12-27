// What the installer brings besides the app: the ACP adapters, one file each, and the Node that runs them, so that the
// person needs none. Claude Code and Codex themselves are theirs, and never travel.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLen } from "./build-len.mjs";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(desktop, "src-tauri", "agent");
const repo = join(desktop, "..");
const adapter = join(desktop, "node_modules", "@agentclientprotocol", "claude-agent-acp");
// The repository's own esbuild.
const { build } = createRequire(join(desktop, "..", "package.json"))("esbuild");

if (process.platform !== "win32") throw new Error("The installer is built on Windows: it carries this computer's node.exe.");
if (Number(process.versions.node.split(".")[0]) < 22) throw new Error(`The adapter needs Node 22 or later; this is ${process.version}.`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const { metafile } = await build({
  entryPoints: [join(adapter, "dist", "index.js")],
  outfile: join(out, "agent.mjs"),
  absWorkingDir: desktop,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  metafile: true,
  legalComments: "eof",
  logLevel: "warning",
  // Some of its packages are CommonJS and ask for Node's own modules with `require`.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
});
copyFileSync(process.execPath, join(out, "node.exe"));
// Codex's comes already in one file.
copyFileSync(join(desktop, "node_modules", "@agentclientprotocol", "codex-acp", "dist", "index.js"), join(out, "codex.mjs"));

// Len itself, in this computer: the web's own loop, without what only the server has.
const { version } = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8"));
const len = await buildLen({ build, desktop, outfile: join(out, "len.mjs"), version });
const pdfjs = join(repo, "node_modules", "pdfjs-dist");
for (const file of ["pdf", "pdf.worker"]) copyFileSync(join(pdfjs, "legacy", "build", `${file}.min.mjs`), join(out, `${file}.min.mjs`));

// The licence of everything that ended up inside, from each package's own files.
const packages = new Set(
  Object.keys(metafile.inputs).map((file) => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file.replaceAll("\\", "/"))?.[1]).filter(Boolean),
);
// What that file has inside is what its package asks for, and what those ask for.
const inside = (name) => {
  const dir = `node_modules/${name}`;
  if (name === "@openai/codex" || packages.has(dir)) return;
  packages.add(dir);
  Object.keys(JSON.parse(readFileSync(join(desktop, dir, "package.json"), "utf8")).dependencies ?? {}).forEach(inside);
};
inside("@agentclientprotocol/codex-acp");
// The terminal's, that the page carries.
for (const name of ["xterm", "addon-fit"]) packages.add(`node_modules/@xterm/${name}`);
const notices = [...packages].sort().map((dir) => {
  const at = join(desktop, dir);
  const { name, version, license } = JSON.parse(readFileSync(join(at, "package.json"), "utf8"));
  const text = ["LICENSE", "LICENSE.md", "LICENSE.txt", "license"].map((f) => { try { return readFileSync(join(at, f), "utf8"); } catch { return null; } }).find(Boolean);
  return `${name} ${version} (${license})\n\n${text ?? "(the package brings no licence file)"}`;
});
let node = "";
try { node = readFileSync(join(dirname(process.execPath), "LICENSE"), "utf8"); } catch { /* said below */ }
notices.push(`Node.js ${process.version} (MIT and others)\n\n${node || "https://github.com/nodejs/node/blob/main/LICENSE"}`);
const own = (file) => readFileSync(join(repo, file), "utf8");
notices.push(`pdfjs-dist ${JSON.parse(own("node_modules/pdfjs-dist/package.json")).version} (Apache-2.0)\n\n${own("node_modules/pdfjs-dist/LICENSE")}`);
// Len's loop has parts of DeepSeek's harness.
notices.push(own("LICENSES/deepseek-harness.MIT.txt"));
for (const dir of len.packages) {
  const { name, version, license } = JSON.parse(own(`${dir}/package.json`));
  const text = ["LICENSE", "LICENSE.md", "LICENSE.txt", "license"].map((f) => { try { return own(`${dir}/${f}`); } catch { return null; } }).find(Boolean);
  notices.push(`${name} ${version} (${license})\n\n${text ?? "(the package brings no licence file)"}`);
}
// The themes' drawings, inside the page.
notices.push(["lib/themes/bundled/NOTICE.md", "LICENSES/theme-examples.Apache-2.0.txt"].map((f) => readFileSync(join(desktop, "..", f), "utf8")).join("\n\n"));
writeFileSync(join(out, "LICENSES.txt"), notices.join(`\n\n${"=".repeat(80)}\n\n`));

const versions = ["agent.mjs", "codex.mjs", "len.mjs"].map((file) => execFileSync(join(out, "node.exe"), [join(out, file), "--version"]).toString().trim());
for (const file of ["agent.mjs", "codex.mjs", "len.mjs", "pdf.min.mjs", "pdf.worker.min.mjs", "node.exe", "LICENSES.txt"]) {
  const bytes = readFileSync(join(out, file));
  console.log(file, `${(bytes.length / 1e6).toFixed(1)} MB`, createHash("sha256").update(bytes).digest("hex"));
}
console.log(`adapters ${versions.join(" and ")}, node ${process.version}, ${packages.size} packages`);
