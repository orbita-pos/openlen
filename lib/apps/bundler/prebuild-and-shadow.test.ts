// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  computeCratesTreeHash,
  NATIVE_CRATES,
} from "../../../scripts/crates-tree-hash.mjs";
import {
  parseSha256Sums,
  verifyCachedRelease,
} from "../../../scripts/fetch-native-prebuilds.mjs";
import {
  runBundlerWithShadow,
  setBundlerShadowLogger,
  type BundlerShadowDivergence,
} from "./async-shadow";

describe("crates-tree-hash & fetch-native-prebuilds verification", () => {
  it("computes a deterministic crates-<16 hex> tag across all 4 native crates", () => {
    const a = computeCratesTreeHash(process.cwd());
    const b = computeCratesTreeHash(process.cwd());
    expect(NATIVE_CRATES).toEqual([
      "html-engine",
      "images",
      "rate-limit",
      "bundler",
    ]);
    expect(a.tag).toMatch(/^crates-[0-9a-f]{16}$/);
    expect(a.fullHash).toBe(b.fullHash);
    expect(a.filesCount).toBeGreaterThan(20);
  });

  it("verifies SHA256SUMS.txt and rejects tampered or missing prebuild archives", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "openlen-prebuild-test-"));
    try {
      const sumsLines: string[] = [];
      for (const c of NATIVE_CRATES) {
        const name = `openlen-${c}.linux-x64-gnu.tar.gz`;
        const content = Buffer.from(`archive-${c}-bytes`);
        writeFileSync(path.join(dir, name), content);
        const sha = createHash("sha256").update(content).digest("hex");
        sumsLines.push(`${sha}  ${name}`);
      }
      writeFileSync(path.join(dir, "SHA256SUMS.txt"), sumsLines.join("\n") + "\n");

      expect(parseSha256Sums(sumsLines.join("\n")).size).toBe(4);
      expect(verifyCachedRelease(dir)).toEqual({ ok: true });

      // Tamper one byte in openlen-bundler archive -> must fail verification.
      writeFileSync(
        path.join(dir, "openlen-bundler.linux-x64-gnu.tar.gz"),
        Buffer.from("tampered"),
      );
      const bad = verifyCachedRelease(dir);
      expect(bad.ok).toBe(false);
      expect(bad.reason).toContain("SHA-256 mismatch");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("async-shadow bundler harness", () => {
  const prev = process.env.OPENLEN_BUNDLER_ENGINE;
  afterEach(() => {
    if (prev === undefined) delete process.env.OPENLEN_BUNDLER_ENGINE;
    else process.env.OPENLEN_BUNDLER_ENGINE = prev;
    setBundlerShadowLogger(null);
  });

  it("runs only Rust in rust mode and only WASM in wasm mode", async () => {
    let wasmCalls = 0;
    let rustCalls = 0;
    const sample = { outputs: { "main.js": "1" }, errors: [] };

    process.env.OPENLEN_BUNDLER_ENGINE = "rust";
    await runBundlerWithShadow({
      surface: "app",
      summary: "/src/main.tsx",
      runWasm: async () => {
        wasmCalls++;
        return sample;
      },
      runRust: async () => {
        rustCalls++;
        return sample;
      },
    });
    expect({ wasmCalls, rustCalls }).toEqual({ wasmCalls: 0, rustCalls: 1 });

    process.env.OPENLEN_BUNDLER_ENGINE = "wasm";
    await runBundlerWithShadow({
      surface: "app",
      summary: "/src/main.tsx",
      runWasm: async () => {
        wasmCalls++;
        return sample;
      },
      runRust: async () => {
        rustCalls++;
        return sample;
      },
    });
    expect({ wasmCalls, rustCalls }).toEqual({ wasmCalls: 1, rustCalls: 1 });
  });

  it("logs divergences in shadow-prefer-wasm and falls back cleanly in shadow-prefer-rust", async () => {
    const logged: BundlerShadowDivergence[] = [];
    setBundlerShadowLogger((r) => logged.push(r));

    process.env.OPENLEN_BUNDLER_ENGINE = "shadow-prefer-wasm";
    const resWasm = await runBundlerWithShadow<{
      outputs: Record<string, string>;
      errors: { text: string }[];
    }>({
      surface: "app",
      summary: "/src/main.tsx",
      runWasm: async () => ({ outputs: { "main.js": "wasm" }, errors: [] }),
      runRust: async () => ({
        outputs: {},
        errors: [{ text: "boom" }],
      }),
    });
    expect(resWasm?.outputs["main.js"]).toBe("wasm");
    expect(logged).toHaveLength(1);
    expect(logged[0]!.reason).toContain("status_mismatch");

    process.env.OPENLEN_BUNDLER_ENGINE = "shadow-prefer-rust";
    const fallback = await runBundlerWithShadow({
      surface: "app",
      summary: "/src/main.tsx",
      runWasm: async () => ({ outputs: { "main.js": "wasm-fallback" }, errors: [] }),
      runRust: async () => null,
    });
    expect(fallback?.outputs["main.js"]).toBe("wasm-fallback");
    expect(logged).toHaveLength(2);
  });

  it("in rust mode answers with WASM when Rust cannot run, and does not re-run WASM after a Rust timeout", async () => {
    process.env.OPENLEN_BUNDLER_ENGINE = "rust";
    let wasmRuns = 0;
    const runWasm = async () => {
      wasmRuns++;
      return { outputs: { "main.js": "wasm" }, errors: [] };
    };
    const unavailable = await runBundlerWithShadow({
      surface: "app",
      summary: "/src/main.tsx",
      runWasm,
      runRust: async () => {
        throw new Error("binding not loaded");
      },
    });
    expect(unavailable?.outputs["main.js"]).toBe("wasm");
    const timedOut = await runBundlerWithShadow({ surface: "app", summary: "/src/main.tsx", runWasm, runRust: async () => null });
    expect(timedOut).toBeNull();
    expect(wasmRuns).toBe(1);
  });
});
