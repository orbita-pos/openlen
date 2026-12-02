import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { bundleAppNative } = require("../index.js");

test("bundleAppNative bundles an in-memory ESM graph with sourcemaps", async () => {
  const res = await bundleAppNative({
    entries: ["/src/main.tsx"],
    modules: {
      "/src/App.tsx": "export function App() { return 'Hola Rust'; }\n",
      "/src/main.tsx": "import { App } from '/src/App.tsx';\nconsole.log(App());\n",
    },
    virtualModules: {},
    mocked: [],
    empty: [],
    catalogFiles: {},
    vendorRoots: {},
    minify: false,
    nodeEnv: "development",
    sourcemap: true,
    timeoutMs: 10_000,
  });

  assert.equal(res.errors.length, 0);
  assert.ok(res.outputs["main.js"]?.includes("Hola Rust"));
  assert.ok(res.outputs["main.js.map"]?.includes('"app:/src/App.tsx"'));
});
