// GIT over folders that may be somebody else's. A repository says in its own settings which programs git uses, so it is only
// asked by itself when everything the folder brings is known to run nothing. What isn't on the lists below counts as running.
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { isNetwork } from "./paths";
import { isSecret } from "./secrets";

/** The person's git, whole: by its name alone, Windows would look first in the folder where it is run. */
export function findGit(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const path = (env.PATH ?? env.Path ?? "").split(";").filter((dir) => isAbsolute(dir) && !isNetwork(dir));
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"]].filter((dir) => dir !== undefined);
  return [...path.map((dir) => join(dir, "git.exe")), ...roots.map((dir) => join(dir, "Git", "cmd", "git.exe"))].find((file) => existsSync(file)) ?? null;
}

const ANY = /^/;
const PLAIN: Readonly<Record<string, RegExp>> = {
  core: /^(repositoryformatversion|filemode|bare|logallrefupdates|symlinks|ignorecase|precomposeunicode|autocrlf|eol|safecrlf|longpaths|abbrev|quotepath|compression|hookspath)$/,
  remote: /^(url|pushurl|fetch|push|tagopt|prune|mirror|gh-resolved)$/,
  branch: ANY,
  user: /^(name|email|signingkey)$/,
  init: /^defaultbranch$/,
  pull: /^(rebase|ff)$/,
  push: /^(default|autosetupremote|followtags)$/,
  extensions: /^worktreeconfig$/,
  lfs: /^repositoryformatversion$/,
};

/** Where its hooks are said to be, or null when it says something else than plain things. */
function hooksOf(settings: string): string[] | null {
  const hooks: string[] = [];
  let section = "";
  for (const line of settings.split(/\r?\n/)) {
    if (/^\s*([#;].*)?$/.test(line)) continue;
    const head = /^\s*\[\s*([a-z0-9.-]+)(?:\s+"(?:[^"\\]|\\.)*")?\s*\]\s*$/i.exec(line);
    if (head) {
      section = head[1]!.toLowerCase();
      continue;
    }
    const said = /^\s*([a-z][a-z0-9-]*)\s*(?:=(.*))?$/i.exec(line);
    // One that ends in a bar goes on in the next line.
    if (!said || /\\$/.test(line) || !Object.hasOwn(PLAIN, section) || !PLAIN[section]!.test(said[1]!.toLowerCase())) return null;
    if (said[1]!.toLowerCase() === "hookspath") hooks.push((said[2] ?? "").trim());
  }
  return hooks;
}

/** The files it has, or null when they can't be told: also with a repository inside, whose own settings git would obey. */
function indexed(home: string): string[] | null {
  const file = join(home, "index");
  if (!existsSync(file)) return [];
  const all = readFileSync(file);
  if (all.toString("latin1", 0, 4) !== "DIRC" || ![2, 3].includes(all.readUInt32BE(4))) return null;
  const paths: string[] = [];
  let at = 12;
  for (let left = all.readUInt32BE(8); left > 0; left -= 1) {
    const kind = all.readUInt32BE(at + 24) & 0o170000;
    if (kind === 0o160000) return null;
    const from = at + (all.readUInt16BE(at + 60) & 0x4000 ? 64 : 62);
    const end = all.indexOf(0, from);
    if (end === -1) return null;
    paths.push(all.toString("utf8", from, end));
    at += (end - at + 8) & ~7;
  }
  // Part of the list may be in another file.
  for (; at + 28 <= all.length; at += 8 + all.readUInt32BE(at + 4)) if (all.toString("latin1", at, at + 4) === "link") return null;
  return paths;
}

interface Repo {
  readonly top: string;
  readonly home: string;
  readonly common: string;
}

/** Undefined: there is none. Null: it isn't said where. */
function repoOf(cwd: string): Repo | null | undefined {
  for (let dir = cwd; ; dir = dirname(dir)) {
    const git = join(dir, ".git");
    const stat = lstatSync(git, { throwIfNoEntry: false });
    if (stat) {
      let home = git;
      if (stat.isFile()) {
        const said = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(git, "utf8"))?.[1];
        if (!said) return null;
        home = isAbsolute(said) ? said : join(dir, said);
      } else if (!stat.isDirectory()) return null;
      if (isNetwork(home)) return null;
      const shared = join(home, "commondir");
      const where = existsSync(shared) ? readFileSync(shared, "utf8").trim() : ".";
      const common = isAbsolute(where) ? where : join(home, where);
      return isNetwork(common) ? null : { top: dir, home, common };
    }
    // Without a `.git`, git takes for a repository any folder that looks like the inside of one.
    if (existsSync(join(dir, "HEAD")) && existsSync(join(dir, "objects"))) return null;
    if (dirname(dir) === dir) return undefined;
  }
}

function hooksOfRepo({ home, common }: Repo): string[] | null {
  // Objects somewhere else, maybe in the network.
  if (existsSync(join(common, "objects", "info", "alternates"))) return null;
  const hooks: string[] = [];
  for (const file of [join(home, "config.worktree"), join(common, "config")]) {
    const own = existsSync(file) ? hooksOf(readFileSync(file, "utf8")) : [];
    if (!own) return null;
    hooks.push(...own);
  }
  return hooks;
}

/** Whether git can list the folder's files without running anything of the folder's. */
export function canList(cwd: string): boolean {
  try {
    const repo = repoOf(cwd);
    return !!repo && hooksOfRepo(repo) !== null;
  } catch {
    return false;
  }
}

/** Whether nothing the folder brings can make a git that only looks run something, nor, with `contents`, show a file with keys. */
export function gitIsPlain(cwd: string, contents = false): boolean {
  try {
    const repo = repoOf(cwd);
    if (!repo) return repo === undefined;
    const hooks = hooksOfRepo(repo);
    if (!hooks) return false;
    // Looking writes down what it saw, and there is a hook for that.
    for (const said of ["", ...hooks]) {
      if (/["\\~%]/.test(said) || isNetwork(said)) return false;
      const dir = said === "" ? join(repo.common, "hooks") : isAbsolute(said) ? said : join(repo.top, said);
      if (existsSync(dir) && readdirSync(dir).some((name) => /^post-index-change(\.exe)?$/i.test(name))) return false;
    }
    const files = indexed(repo.home);
    return files !== null && !(contents && files.some(isSecret));
  } catch {
    return false;
  }
}
