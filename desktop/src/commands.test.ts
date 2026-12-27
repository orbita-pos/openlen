import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(join(__dirname, "../src-tauri", path), "utf8");

// The other tests of the page answer for Rust: a command the window may not call would only be missed in the app itself.
it("🔴 the window may call every command there is, and no other", () => {
  const there = [...read("src/main.rs").split("generate_handler![")[1]!.split("]")[0]!.matchAll(/commands::(\w+)/g)].map((m) => m[1]!).sort();
  const built = [...read("build.rs").split(".commands(&[")[1]!.split("]")[0]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!).sort();
  const { permissions } = JSON.parse(read("capabilities/main.json")) as { permissions: string[] };
  const allowed = permissions.flatMap((p) => /^allow-(.+)$/.exec(p)?.[1]!.replaceAll("-", "_") ?? []).sort();
  expect(there.length).toBeGreaterThan(70);
  expect(built).toEqual(there);
  expect(allowed).toEqual(there);
});
