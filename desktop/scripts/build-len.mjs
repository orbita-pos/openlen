// `len.mjs`, in one file: `desktop/agent` and what it takes from the web. What only the server has (the box where the model's
// code runs, and the message each turn of the web begins with) is left out, and nothing of the database may come in.
import { join } from "node:path";

const LEFT_OUT = /[\\/]lib[\\/]agent[\\/](context|code-mode[\\/]runtime)\.ts$/;

export async function buildLen({ build, desktop, outfile, version = "0.1.0" }) {
  const { metafile } = await build({
    entryPoints: [join(desktop, "agent", "main.ts")],
    outfile,
    absWorkingDir: join(desktop, ".."),
    tsconfig: join(desktop, "agent", "tsconfig.json"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    metafile: true,
    legalComments: "eof",
    logLevel: "warning",
    define: { LEN_VERSION: JSON.stringify(version) },
    banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
    plugins: [{
      name: "only-here",
      setup(b) {
        b.onLoad({ filter: LEFT_OUT }, () => ({ contents: "module.exports = new Proxy({}, { get: (_, name) => () => { throw new Error(`${String(name)} isn't here`); } });", loader: "js" }));
      },
    }],
  });
  const files = Object.keys(metafile.inputs);
  const wrong = files.filter((f) => /^lib\/(db|credits|auth)|^app\/|\.node$/.test(f));
  if (wrong.length > 0) throw new Error(`This is only the server's, and it got into Len's: ${wrong.join(", ")}`);
  const packages = new Set(files.map((f) => /^(node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1]).filter(Boolean));
  const imports = new Set(Object.values(metafile.outputs).flatMap((o) => o.imports.filter((i) => i.external).map((i) => i.path)));
  return { files, packages: [...packages].sort(), imports: [...imports].sort(), bytes: Object.values(metafile.outputs)[0].bytes };
}

if (process.argv[1]?.endsWith("build-len.mjs")) {
  const { createRequire } = await import("node:module");
  const desktop = join(import.meta.dirname, "..");
  const { build } = createRequire(join(desktop, "..", "package.json"))("esbuild");
  const { files, ...made } = await buildLen({ build, desktop, outfile: process.argv[2] });
  console.log(files.length, "files", JSON.stringify(made));
  if (process.argv.includes("--files")) console.log(files.join("\n"));
}
