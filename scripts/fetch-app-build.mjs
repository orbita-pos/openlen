#!/usr/bin/env node
// Downloads the package GitHub built for this commit (.github/workflows/app-build.yml), checks that it really is that
// workflow's and that commit's, and decrypts it into openlen-deploy.tar.gz. Run by `deploy.ps1 -FromCI`.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const REPO = process.env.OPENLEN_GH_REPO || "orbita-pos/openlen";
const WORKFLOW = "app-build.yml";
const PACKAGE = "openlen-deploy.tar.gz";
const KEY = process.env.OPENLEN_APP_BUILD_KEY || path.join(homedir(), ".openlen", "app-build.key.pem");

const read = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });

function openssl() {
  const git = path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "mingw64", "bin", "openssl.exe");
  return process.platform === "win32" && existsSync(git) ? git : "openssl";
}

function main() {
  if (!existsSync(KEY)) throw new Error(`The key that opens the package isn't here: ${KEY}`);
  // What isn't committed isn't in GitHub's package.
  const pending = read("git", ["status", "--porcelain", "--untracked-files=no"]);
  if (pending) throw new Error(`There are changes without a commit, and GitHub's package doesn't have them:\n${pending}`);

  const sha = read("git", ["rev-parse", "HEAD"]);
  const runs = JSON.parse(
    read("gh", ["run", "list", "-R", REPO, "--workflow", WORKFLOW, "--commit", sha, "--status", "success", "--limit", "1", "--json", "databaseId"]),
  );
  if (runs.length === 0) throw new Error(`GitHub has no finished build of ${sha}. Push it and run: npm run ci:build`);

  const dir = path.join(process.cwd(), ".cache", "app-build");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  run("gh", ["run", "download", String(runs[0].databaseId), "-R", REPO, "-n", "app-build", "-D", dir]);

  const encrypted = path.join(dir, `${PACKAGE}.cms`);
  run("gh", [
    "attestation", "verify", encrypted,
    "-R", REPO,
    "--signer-workflow", `${REPO}/.github/workflows/${WORKFLOW}`,
    "--source-digest", sha,
    "--deny-self-hosted-runners",
  ]);
  rmSync(PACKAGE, { force: true });
  run(openssl(), ["cms", "-decrypt", "-binary", "-inform", "DER", "-in", encrypted, "-inkey", KEY, "-out", PACKAGE]);
  rmSync(dir, { recursive: true, force: true });
  console.log(`GitHub's build of ${sha.slice(0, 9)}: verified and decrypted.`);
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
