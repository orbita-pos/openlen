#!/usr/bin/env node
// Deterministic content hash for OpenLen's native N-API Rust crates.
//
// Normalizes CRLF -> LF across Cargo manifests and crate sources so Windows
// (`deploy.ps1`) and Linux (`.github/workflows/rust-prebuild.yml`) always
// derive the exact same release tag (`crates-<16 hex>`).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const NATIVE_CRATES = ["html-engine", "images", "rate-limit", "bundler"];

// Where the Linux binaries are built, folded into the tag: a .node links against
// the runner's glibc, so the same sources built on another image are another
// release. It must be the production box's Ubuntu (24.04, glibc 2.39) and match
// `runs-on` of the Linux build in rust-prebuild.yml. On 2026-12-03 ubuntu-latest
// built against glibc 2.43 and the box refused every binary (deploy step 6.5).
export const LINUX_BUILD_IMAGE = "ubuntu-24.04";

const TEXT_EXT = /\.(?:toml|lock|rs|json|sql|md)$/i;

function walkFiles(dir, baseDir, out) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === "node_modules" ||
      entry.name === "target" ||
      entry.name === ".napi-rs" ||
      entry.name.endsWith(".node") ||
      entry.name === "index.js" ||
      entry.name === "index.d.ts" ||
      entry.name === "package-lock.json"
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, baseDir, out);
    } else if (entry.isFile()) {
      out.push(path.relative(baseDir, full).replace(/\\/g, "/"));
    }
  }
}

export function collectTrackedCrateInputs(repoRoot = process.cwd()) {
  const relPaths = ["Cargo.toml", "Cargo.lock"];
  for (const crate of NATIVE_CRATES) {
    const crateDir = path.join(repoRoot, "crates", crate);
    for (const fixed of ["Cargo.toml", "build.rs", "package.json"]) {
      const candidate = path.join(crateDir, fixed);
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        relPaths.push(`crates/${crate}/${fixed}`);
      }
    }
    walkFiles(path.join(crateDir, "src"), repoRoot, relPaths);
  }
  return [...new Set(relPaths)].sort((a, b) => a.localeCompare(b));
}

export function computeCratesTreeHash(repoRoot = process.cwd()) {
  const files = collectTrackedCrateInputs(repoRoot);
  const hash = createHash("sha256");
  hash.update(`linux-build-image:${LINUX_BUILD_IMAGE}\0`);
  for (const rel of files) {
    const abs = path.join(repoRoot, rel);
    const raw = readFileSync(abs);
    hash.update(`file:${rel}\0`);
    if (TEXT_EXT.test(rel)) {
      const normalized = raw.toString("utf8").replace(/\r\n/g, "\n");
      hash.update(Buffer.from(normalized, "utf8"));
    } else {
      hash.update(raw);
    }
    hash.update("\0");
  }
  const hex = hash.digest("hex");
  return {
    fullHash: hex,
    shortHash: hex.slice(0, 16),
    tag: `crates-${hex.slice(0, 16)}`,
    filesCount: files.length,
  };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const info = computeCratesTreeHash(process.cwd());
  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify(info, null, 2) + "\n");
  } else {
    process.stdout.write(`${info.tag}\n`);
  }
}
