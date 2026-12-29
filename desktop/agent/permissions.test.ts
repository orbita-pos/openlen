import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toPosix } from "./paths";
import { canList, gitIsPlain } from "./git";
import { decide, type Mode, type Where } from "./permissions";

let root = "";
let cwd = "";
beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "len-perm-")));
  cwd = join(root, "proj");
  for (const dir of ["proj/src", "proj/.git", "proj2", "out"]) mkdirSync(join(root, dir), { recursive: true });
  for (const file of ["proj/a.ts", "proj/src/b.ts", "proj/.env", "proj/prod.env", "proj2/a.ts", "out/x.ts"]) writeFileSync(join(root, file), "x");
  writeFileSync(join(cwd, ".git", "config"), "[core]\n\tbare = false\n[remote \"origin\"]\n\turl = x\n");
  symlinkSync(join(root, "out"), join(cwd, "way"), "junction");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const at = (mode: Mode = "default", always: string[] = []): Where => ({ mode, folders: [cwd], cwd, always: new Set(always) });
const say = (tool: string, args: Record<string, unknown>, mode?: Mode, always?: string[]) => decide({ tool, args }, at(mode, always)).say;
const MODES: Mode[] = ["default", "acceptEdits", "plan"];
const inEach = (tool: string, args: Record<string, unknown>) => MODES.map((m) => say(tool, args, m));

describe("the table", () => {
  it("looking inside, never asked", () => {
    for (const [tool, args] of [["Read", { file_path: "a.ts" }], ["Read", { file_path: "A.TS" }], ["Glob", { pattern: "**/*" }], ["Grep", { pattern: "x", path: "src" }], ["Glob", { pattern: "src/*" }]] as const)
      expect(inEach(tool, args), JSON.stringify(args)).toEqual(["allow", "allow", "allow"]);
  });
  it("🔴 keys, and what is outside, always asked", () => {
    const paths = [".env", ".ENV", "prod.env", "../proj2/a.ts", "way/x.ts", "way/new.ts", "\\\\server\\x\\a", "//server/x/a", "NUL", "a.ts:x", ".env.", "C:/Windows/win.ini", "~/x"];
    for (const p of paths) expect(inEach("Read", { file_path: p }), p).toEqual(["ask", "ask", "ask"]);
    expect(inEach("Glob", { pattern: `${toPosix(root)}/proj2/*` })).toEqual(["ask", "ask", "ask"]);
    expect(inEach("Glob", { pattern: "../*" })).toEqual(["ask", "ask", "ask"]);
    expect(inEach("Grep", { pattern: "x", path: "way" })).toEqual(["ask", "ask", "ask"]);
  });
  it("changing inside", () => {
    for (const tool of ["Edit", "MultiEdit", "Write"]) expect(inEach(tool, { file_path: "src/new.ts" })).toEqual(["ask", "allow", "deny"]);
    expect(say("Edit", { file_path: "a.ts" }, "default", ["edits"])).toBe("allow");
  });
  it("🔴 changing outside, keys, or what others obey", () => {
    const paths = ["../proj2/a.ts", "way/new.ts", ".env", ".git/config", ".GIT/hooks/x", ".claude/settings.json", ".len/skills/a/SKILL.md", ".codex/a", ".vscode/tasks.json", ".husky/pre-commit", ".mcp.json", "src/.git/config"];
    for (const p of paths) {
      expect(inEach("Write", { file_path: p }), p).toEqual(["ask", "ask", "deny"]);
      expect(say("Write", { file_path: p }, "default", ["edits"]), p).toBe("ask");
    }
  });
  it("🔴 a connector is asked for, until «always», and only that one; the app's own isn't", () => {
    const its = (mode: Mode, always: string[] = []) => decide({ tool: "mcp__mail__send", args: {} }, { ...at(mode, always), connectors: new Set(["mcp__mail__send"]) });
    for (const mode of MODES) expect(its(mode)).toEqual({ say: "ask", key: "mcp__mail__send" });
    expect(its("default", ["mcp__mail__send"]).say).toBe("allow");
    expect(its("default", ["mcp__mail__list"]).say).toBe("ask");
    expect(say("mcp__len_desktop__navigate", {})).toBe("allow");
  });
  it("commands", () => {
    expect(inEach("bash", { command: "git status" })).toEqual(["allow", "allow", "allow"]);
    expect(inEach("bash", { command: "npm test" })).toEqual(["ask", "ask", "deny"]);
    expect(say("bash", { command: "npm test" }, "default", ["bash:npm test"])).toBe("allow");
    expect(say("bash", { command: "npm test; rm x" }, "default", ["bash:npm test"])).toBe("ask");
    expect(say("bash", { command: "npm test" }, "plan", ["bash:npm test"])).toBe("deny");
  });
  it("the internet, once for each site", () => {
    expect(decide({ tool: "web_fetch", args: { url: "https://Example.com/a" } }, at())).toEqual({ say: "ask", key: "site:example.com", sticks: true });
    expect(say("web_fetch", { url: "https://example.com/b" }, "plan", ["site:example.com"])).toBe("allow");
    expect(say("web_fetch", { url: "https://example.com.evil.io/b" }, "default", ["site:example.com"])).toBe("ask");
    expect(inEach("web_search", { query: "x" })).toEqual(["ask", "ask", "ask"]);
  });
  it("its own, and what nobody knows", () => {
    expect(inEach("todo_write", {})).toEqual(["allow", "allow", "allow"]);
    expect(inEach("mcp__len-desktop__navigate", {})).toEqual(["allow", "allow", "ask"]);
    expect(inEach("something", {})).toEqual(["ask", "ask", "ask"]);
  });
});

describe("commands that only look", () => {
  const bash = (command: string) => say("bash", { command });
  const ps = (command: string) => say("powershell", { command });
  it("aren't asked for", () => {
    for (const c of ["ls", "ls -la src", "pwd", "cat a.ts", "head -n 5 a.ts", "tail -20 'a.ts'", "wc -l a.ts src/b.ts", "grep -n x a.ts", `grep -in "a b" src/b.ts`, "find . -name '*.ts' -type f", "find src -maxdepth 1",
      "git status -sb", "git diff", "git diff --stat HEAD~1", "git log --oneline -5", "git show HEAD:a.ts", "git branch -a", "git log --format='%h %s' -- a.ts", `cat ${"'"}${"a.ts"}${"'"}`]) expect(bash(c), c).toBe("allow");
    for (const c of ["Get-ChildItem", "gci -Recurse -Filter '*.ts'", "Get-Content a.ts -TotalCount 5", "cat .\\src\\b.ts", "Select-String -Pattern x -Path a.ts", "sls x a.ts", "git status", "Get-Location"]) expect(ps(c), c).toBe("allow");
  });
  it("🔴 are asked for with anything else behind", () => {
    for (const c of ["ls && del x", "ls; rm a", "ls | sh", "cat a.ts > b", "cat < a.ts", "echo $(rm a)", "ls `rm a`", "cat $HOME/x", "cat \"$HOME\"", "ls\nrm a", "ls & rm a", "cat *", "cat .e?v", "cat {a,b}", "X=1 ls", "cat \\.env", "cat ~/.ssh/id_rsa",
      "cat .env", "cat ../proj2/a.ts", "cat way/x.ts", "cat C:/Windows/win.ini", "tail -f a.ts", "tail --follow a.ts", "head .git-credentials", "wc --files0-from=a.ts", "cat '.e'nv",
      "grep x", "grep -r x .", "grep -r x src", "grep x src", "grep x .env", "grep -f .env a.ts", "grep -e x .env", "rg --pre ./x y a.ts", "rg x",
      "find . -exec rm {} +", "find . -delete", "find . -fprint x", "find -L .", "find / -name x", "find . -newer /x",
      "git -c core.pager=x log", "git diff --output=x", "git diff --ext-diff", "git diff --no-index a.ts /etc/x", "git diff ../proj2/a.ts a.ts", "git branch new", "git branch -D x", "git show HEAD:.env", "git log --exec=x", "git push", "git", "git --git-dir=x status", "git diff -O.env",
      "type -x", "env", "sudo ls", "", "# ls", "!ls"]) expect(bash(c), c).toBe("ask");
    for (const c of ["gci; rm a", "gci | rm", "gc $env:X", "gc Env:PATH", "gci Env:", "gci HKLM:\\", "gc '*.env'", "gc prod.env", "gc a.ts,.env", "gc a.ts -Wait", "gc 'a'''", "gc \"$(rm a)\"", "gc a.ts `\nrm a", "gc “.env”", "sls x *", "sls x .env", "sls -Pattern x -Path .env", "gci ..", "gci -Path 'way'", "& ls", "gc @a", "Remove-Item a.ts", "gc -Path", "ls --% x"])
      expect(ps(c), c).toBe("ask");
  });
  it("several joined aren't either, when each one only looks", () => {
    const here = toPosix(cwd);
    for (const c of [`ls -laR ${here}/src ${here}; cat ${here}/a.ts`, `cd ${here} && cat a.ts && echo "---" && cat src/b.ts`, "cd src && cat b.ts && cat ../a.ts", "cd src && cd .. && ls", "cat a.ts | head -3", "ls -la 2>/dev/null | wc -l",
      "cat a.ts | grep -n x", "ls nothing || pwd", "ls\ncat a.ts", "ls;", "git status && git diff", `grep -n "a\\|b" a.ts`, "cat a.ts 2>&1", "cd src", "ls; cd src && ls", "cd src && ls | head -3", `cd ${here}; cat a.ts`, `cd ${here} && ls || pwd`, `echo "a; rm b"`]) expect(bash(c), c).toBe("allow");
    for (const c of ["cd src; gc a.ts", "gc a.ts; gci src", `Set-Location '${cwd}' && gci`]) expect(ps(c), c).toBe(c.startsWith("cd src;") ? "ask" : "allow");
  });
  it("🔴 are asked for as soon as one does anything else, or looks where it can't", () => {
    for (const c of ["cd .. && ls", "cd ../proj2 && cat a.ts", "cd way && cat x.ts", "cd way && ls ..", "cd - && ls", "cd && ls", "cd nothing && cat a.ts", "cd a.ts && ls", "cd src; cat ../a.ts", "cd src || cat ../a.ts", "ls | cd src && ls", "cd src | cat && ls", "cd src && ls; cat ../a.ts", "cd src && ls || cat ../a.ts", "cd src\ncat ../a.ts",
      "cd src && cat ../.env", "cd src && cat ../../proj2/a.ts", "cd .git && cat ../.env", "ls && cat .env", "echo a > b", "echo a 2> b", "ls 2>err", "ls 2>/dev/null > b", "ls &", "ls && ", "&& ls", "ls ;; ls", "ls | | ls", "ls | xargs cat", "ls | sh", "ls | tee b",
      "echo \"$(rm a)\"", "echo `rm a`", `echo "a\\" ; rm b"`, `echo "\\$HOME"`, "echo 'a' ; rm 'b'", "cat a.ts | grep -f .env", "cat a.ts | grep -r x", "cat a.ts | grep x .env", "ls\nrm a", "ls\r\nrm a", "for f in a; do ls; done", "echo 'a", "cat a.ts | rg x"])
      expect(bash(c), c).toBe("ask");
    for (const c of ["'.env' | gc", "gci | gc", "gci | sls x a.ts", "gci || gc a.ts", "gci; gc .env", "cd .. && gci", "cd way && gci", "gci; rm a", "gci 2>b", "echo $env:X", "echo (rm a)"]) expect(ps(c), c).toBe("ask");
    expect(say("bash", { command: "cd src && cat b.ts" }, "plan")).toBe("allow");
  });
  it("🔴 `link/..` is where the link leads", () => {
    for (const c of ["cat way/../proj2/a.ts", "head way/../a.ts", "ls way/..", "find way/.. -name x", "grep x way/../a.ts", "wc src/../way/../a.ts", "cat a.b./../a.ts"]) expect(say("bash", { command: c }), c).toBe("ask");
    expect(say("bash", { command: "cat ./src/b.ts" })).toBe("allow");
  });
  it("🔴 Select-String's own places aren't what it looks for", () => {
    for (const c of ["Select-String -Path .env -Context 9 a.ts", "sls -LiteralPath .env a.ts", "sls -Path ../proj2/a.ts a.ts"]) expect(say("powershell", { command: c }), c).toBe("ask");
    expect(say("powershell", { command: "sls -Path a.ts x" })).toBe("allow");
  });
  it("🔴 somebody else's repository runs nothing", () => {
    const git = (dir: string, ...args: string[]) => execFileSync("git", ["-c", "protocol.file.allow=always", "-c", "user.name=x", "-c", "user.email=x@x", ...args], { cwd: dir, stdio: ["ignore", "pipe", "ignore"] });
    const make = (name: string) => { const dir = join(root, name); mkdirSync(dir); git(dir, "init", "-q"); writeFileSync(join(dir, "a.ts"), "x"); git(dir, "add", "."); git(dir, "commit", "-qm", "x"); return dir; };
    const one = make("one");
    expect([gitIsPlain(one), canList(one), gitIsPlain(one, true)]).toEqual([true, true, true]);
    for (const [k, v] of [["remote.origin.promisor", "true"], ["remote.origin.uploadpack", "x"], ["extensions.partialClone", "origin"], ["core.sshCommand", "x"], ["core.worktree", ".."], ["log.showSignature", "true"]] as const) {
      git(one, "config", k, v);
      expect([gitIsPlain(one), canList(one)], k).toEqual([false, false]);
      git(one, "config", "--unset", k);
    }
    // The hook of whoever looks.
    git(one, "config", "core.hooksPath", ".husky");
    mkdirSync(join(one, ".husky"));
    expect(gitIsPlain(one)).toBe(true);
    writeFileSync(join(one, ".husky", "post-index-change"), "");
    expect([gitIsPlain(one), canList(one)]).toEqual([false, true]);
    // A repository inside obeys its own settings.
    const two = make("two");
    git(two, "clone", "-q", make("three"), "in");
    git(two, "add", "in");
    expect([gitIsPlain(two), canList(two)]).toEqual([false, true]);
    // One with its keys kept: only what doesn't show them.
    const four = make("four");
    writeFileSync(join(four, ".env"), "K=1");
    git(four, "add", "-f", ".env");
    const sees = (command: string) => decide({ tool: "bash", args: { command } }, { mode: "default", folders: [four], cwd: four, always: new Set() }).say;
    expect(["git status", "git log --stat", "git log -p", "git diff", "git show"].map(sees)).toEqual(["allow", "allow", "ask", "ask", "ask"]);
  }, 30_000);
  it("🔴 git is asked for when the folder says which programs to run", () => {
    const evil = join(root, "evil");
    mkdirSync(join(evil, ".git"), { recursive: true });
    for (const line of ["[core]\n fsmonitor = ./x", "[diff]\n external = x", "[diff \"a\"]\n textconv = x", "[include]\n path = x", "[filter \"a\"]\n clean = x"]) {
      writeFileSync(join(evil, ".git", "config"), line);
      expect(gitIsPlain(evil), line).toBe(false);
    }
    const bare = join(root, "bare");
    mkdirSync(join(bare, "objects"), { recursive: true });
    writeFileSync(join(bare, "HEAD"), "x");
    expect(gitIsPlain(bare)).toBe(false);
    const tree = join(root, "tree");
    mkdirSync(tree);
    writeFileSync(join(tree, ".git"), `gitdir: ${join(evil, ".git").replaceAll("\\", "/")}\n`);
    expect(gitIsPlain(tree)).toBe(false);
    expect(gitIsPlain(join(cwd, "src"))).toBe(true);
  });
});
