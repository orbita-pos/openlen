#!/usr/bin/env node
// Downloads, SHA-256 verifies, and materializes prebuilt Linux N-API binaries
// (`x86_64-unknown-linux-gnu`) for all OpenLen native crates into `.next/standalone`
// BEFORE `deploy.ps1` creates `openlen-deploy.tar.gz`.
//
// Result: zero `rustc` / `cargo build` CPU or RAM spikes on the production Hetzner box.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { computeCratesTreeHash, NATIVE_CRATES } from "./crates-tree-hash.mjs";

const DEFAULT_REPO = process.env.OPENLEN_GH_REPO || "orbita-pos/openlen";
const TRIPLE = "linux-x64-gnu";

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export function parseSha256Sums(text) {
  const map = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([0-9a-f]{64})\s+\*?([^\s]+)$/i.exec(line);
    if (!m) continue;
    map.set(path.posix.basename(m[2].replace(/\\/g, "/")), m[1].toLowerCase());
  }
  return map;
}

export function verifyCachedRelease(cacheDir, crates = NATIVE_CRATES) {
  const sumsPath = path.join(cacheDir, "SHA256SUMS.txt");
  if (!existsSync(sumsPath)) return { ok: false, reason: "missing SHA256SUMS.txt" };
  const sums = parseSha256Sums(readFileSync(sumsPath, "utf8"));
  for (const crate of crates) {
    const archive = `openlen-${crate}.${TRIPLE}.tar.gz`;
    const archivePath = path.join(cacheDir, archive);
    if (!existsSync(archivePath)) return { ok: false, reason: `missing ${archive}` };
    const expected = sums.get(archive);
    if (!expected) return { ok: false, reason: `${archive} missing from SHA256SUMS.txt` };
    const actual = sha256File(archivePath);
    if (actual !== expected) {
      return {
        ok: false,
        reason: `SHA-256 mismatch for ${archive}: expected ${expected}, got ${actual}`,
      };
    }
  }
  return { ok: true };
}

function resolveTarBinary() {
  if (process.platform === "win32") {
    const winRoot = process.env.SystemRoot || process.env.windir || "C:\\Windows";
    const bsdTar = path.join(winRoot, "System32", "tar.exe");
    if (existsSync(bsdTar)) return bsdTar;
  }
  return "tar";
}

export function fetchAndMaterializePrebuilds({
  repoRoot = process.cwd(),
  standaloneDir = path.join(repoRoot, ".next", "standalone"),
  repo = DEFAULT_REPO,
  tagOverride = process.env.OPENLEN_CRATES_RELEASE_TAG || "",
} = {}) {
  const hashInfo = computeCratesTreeHash(repoRoot);
  const tag = tagOverride.trim() || hashInfo.tag;
  const cacheDir = path.join(repoRoot, ".cache", "native-prebuilds", tag);

  let check = verifyCachedRelease(cacheDir);
  if (!check.ok) {
    rmSync(cacheDir, { recursive: true, force: true });
    mkdirSync(cacheDir, { recursive: true });

    const patterns = [
      "--pattern",
      "SHA256SUMS.txt",
      ...NATIVE_CRATES.flatMap((c) => ["--pattern", `openlen-${c}.${TRIPLE}.tar.gz`]),
    ];

    try {
      execFileSync(
        "gh",
        ["release", "download", tag, "--repo", repo, "--dir", cacheDir, ...patterns],
        { stdio: "inherit" },
      );
    } catch (err) {
      rmSync(cacheDir, { recursive: true, force: true });
      throw new Error(
        `No prebuilt native crates found on GitHub Releases for tag "${tag}" (${repo}).\n` +
          `  1. Push your crates/ changes to master (or trigger .github/workflows/rust-prebuild.yml) and wait for the release "${tag}", OR\n` +
          `  2. Set $env:OPENLEN_BUILD_CRATES_ON_BOX = "1" to use the emergency on-box Cargo fallback.\n` +
          `Underlying error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    check = verifyCachedRelease(cacheDir);
    if (!check.ok) {
      rmSync(cacheDir, { recursive: true, force: true });
      throw new Error(`Downloaded prebuild verification failed for ${tag}: ${check.reason}`);
    }
  }

  const tarBin = resolveTarBinary();
  for (const crate of NATIVE_CRATES) {
    const archivePath = path.join(cacheDir, `openlen-${crate}.${TRIPLE}.tar.gz`);
    const destDir = path.join(standaloneDir, "node_modules", "@openlen", crate);
    mkdirSync(destDir, { recursive: true });
    execFileSync(tarBin, ["-xzf", archivePath, "-C", destDir], { stdio: "inherit" });

    // Local package.json stays authoritative if identical, while .node + index.js + index.d.ts come from the verified archive.
    const localPkg = path.join(repoRoot, "crates", crate, "package.json");
    if (existsSync(localPkg) && !existsSync(path.join(destDir, "package.json"))) {
      copyFileSync(localPkg, path.join(destDir, "package.json"));
    }

    for (const required of [
      `openlen-${crate}.${TRIPLE}.node`,
      "index.js",
      "index.d.ts",
      "package.json",
    ]) {
      if (!existsSync(path.join(destDir, required))) {
        throw new Error(`Prebuild archive for ${crate} did not materialize ${required}`);
      }
    }
  }

  return { tag, cacheDir, crates: NATIVE_CRATES };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const args = process.argv.slice(2);
  const targetIdx = args.indexOf("--standalone-dir");
  const standaloneDir =
    targetIdx >= 0 && args[targetIdx + 1]
      ? path.resolve(args[targetIdx + 1])
      : path.join(process.cwd(), ".next", "standalone");

  const res = fetchAndMaterializePrebuilds({ standaloneDir });
  process.stdout.write(
    `Materialized verified Linux native prebuilds (${res.tag}): ${res.crates.join(", ")}\n`,
  );
}
