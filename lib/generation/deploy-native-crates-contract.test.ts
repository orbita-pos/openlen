import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { LINUX_BUILD_IMAGE, NATIVE_CRATES } from "../../scripts/crates-tree-hash.mjs";

describe("production deploy native crate packaging", () => {
  it("materializes every native package wrapper and fetches Linux prebuilds before creating the standalone tarball", () => {
    const script = readFileSync(
      join(process.cwd(), "infra", "scripts", "deploy.ps1"),
      "utf8",
    );
    const composeStart = script.indexOf("# --- 3. Compose standalone");
    const tarStart = script.indexOf("# --- 4. Tar locally");
    const compose = script.slice(composeStart, tarStart);

    expect(composeStart).toBeGreaterThanOrEqual(0);
    expect(tarStart).toBeGreaterThan(composeStart);
    expect(compose).toContain(
      '$nativeCrates = @("html-engine", "images", "rate-limit", "bundler")',
    );
    expect(compose).toContain(
      'Copy-Item -Force "$sourceDir/index.js", "$sourceDir/index.d.ts", "$sourceDir/package.json" $targetDir',
    );
    expect(compose).toContain(
      'if (-not (Test-Path "$targetDir/index.js")) { throw "Missing native crate wrapper: $crate" }',
    );
    expect(compose).toContain(
      "node scripts/fetch-native-prebuilds.mjs --standalone-dir .next/standalone",
    );
    expect(script).toContain(
      '$bsdTar = Join-Path $env:SystemRoot (Join-Path "System32" "tar.exe")',
    );
    expect(script).toContain(
      '& $bsdTar --options "gzip:compression-level=1" -czf $tarballName -C .next/standalone .',
    );
  });

  // 2026-12-03: ubuntu-latest built against glibc 2.43 and the box (Ubuntu 24.04, glibc 2.39) refused every .node.
  it("builds the Linux prebuilds on the image the release tag names, and never on ubuntu-latest", () => {
    const workflow = readFileSync(join(process.cwd(), ".github", "workflows", "rust-prebuild.yml"), "utf8");
    const linux = workflow.match(/- os: ([\w.-]+)\s+target: x86_64-unknown-linux-gnu/)?.[1];
    expect(linux).toBe(LINUX_BUILD_IMAGE);
    expect(LINUX_BUILD_IMAGE).not.toBe("ubuntu-latest");
  });

  // Windows PowerShell 5.1 drops the double quotes inside an argument to a native program (ssh), so a remote
  // command with them arrives broken: step 6.5's `node -e` did, on the first deploy that ran it (2026-12-03).
  it("sends the native check to the box without double quotes", () => {
    const script = readFileSync(join(process.cwd(), "infra", "scripts", "deploy.ps1"), "utf8");
    const block = script.match(/\$verifyNativeCmd = @"\r?\n([\s\S]*?)\r?\n"@/)?.[1];
    expect(block, "deploy.ps1 ya no declara $verifyNativeCmd").toBeDefined();
    expect(block).not.toContain('"');
    for (const crate of NATIVE_CRATES) expect(block).toContain(crate);
  });

  it("mantiene exactamente la misma lista de crates nativos en deploy.ps1, build-crates-on-box.sh, crates-tree-hash.mjs, rust-prebuild.yml y next.config.ts", () => {
    const ps1 = readFileSync(
      join(process.cwd(), "infra", "scripts", "deploy.ps1"),
      "utf8",
    );
    const sh = readFileSync(
      join(process.cwd(), "infra", "scripts", "build-crates-on-box.sh"),
      "utf8",
    );
    const workflow = readFileSync(
      join(process.cwd(), ".github", "workflows", "rust-prebuild.yml"),
      "utf8",
    );
    const nextConfig = readFileSync(
      join(process.cwd(), "next.config.ts"),
      "utf8",
    );

    const enElTar = ps1.match(/\$nativeCrates = @\(([^)]*)\)/)?.[1];
    expect(enElTar, "deploy.ps1 ya no declara $nativeCrates").toBeDefined();
    const delTar = [...enElTar!.matchAll(/"([\w-]+)"/g)].map((m) => m[1]!);

    const enLaCaja = sh.match(/^CRATES=\(([^)]*)\)/m)?.[1];
    expect(enLaCaja, "build-crates-on-box.sh ya no declara CRATES").toBeDefined();
    const deLaCaja = enLaCaja!.trim().split(/\s+/).filter(Boolean);

    const enWorkflow = workflow.match(/CRATES=\(([^)]*)\)/)?.[1];
    expect(enWorkflow, "rust-prebuild.yml ya no declara CRATES").toBeDefined();
    const delWorkflow = enWorkflow!.trim().split(/\s+/).filter(Boolean);

    const expected = [...NATIVE_CRATES].sort();
    expect([...delTar].sort()).toEqual(expected);
    expect([...deLaCaja].sort()).toEqual(expected);
    expect([...delWorkflow].sort()).toEqual(expected);

    for (const crate of NATIVE_CRATES) {
      expect(nextConfig).toContain(`"@openlen/${crate}"`);
      expect(nextConfig).toContain(`/crates/${crate}/index.js`);
    }
  });
});
