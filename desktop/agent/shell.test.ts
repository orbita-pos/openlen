import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commandEnv, findShell, Shells, type Shell } from "./shell";
import { toWindows } from "./paths";

let root = "";
let cwd = "";
let shells: Shells;
const real = findShell();
const powershell: Shell = { kind: "powershell", program: join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe") };
const make = (shell: Shell, env?: Record<string, string>) => new Shells({ shell, cwd, folders: [cwd], scratch: join(root, "it's mine"), env: env && { ...process.env, ...env } });
const said = async (o: ReturnType<Shells["run"]>) => String((await o).response.tool_result);

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "len sh ñ-")));
  cwd = join(root, "the folder");
  mkdirSync(join(cwd, "in"), { recursive: true });
  shells = make(real);
});
afterEach(async () => {
  await shells.killAll();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("which one", () => {
  const pick = (there: string[], env: Record<string, string>) => findShell({ SystemRoot: "C:\\Windows", ...env }, (p) => there.includes(p));
  it("🔴 Git's, never Linux's", () => {
    const git = "C:\\Program Files\\Git\\bin\\bash.exe";
    expect(pick([git, "C:\\Windows\\System32\\bash.exe"], { PATH: "C:\\Windows\\System32", ProgramFiles: "C:\\Program Files" })).toEqual({ kind: "bash", program: git });
    expect(pick(["D:\\g\\cmd\\git.exe", "D:\\g\\bin\\bash.exe"], { PATH: "D:\\g\\cmd" }).program).toBe("D:\\g\\bin\\bash.exe");
    expect(pick(["C:\\Windows\\System32\\bash.exe"], { PATH: "C:\\Windows\\System32" })).toEqual({ kind: "powershell", program: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" });
    expect(pick(["C:\\ps\\pwsh.exe"], { PATH: "C:\\ps" }).program).toBe("C:\\ps\\pwsh.exe");
  });
  it("🔴 nothing of the app's reaches a command", () => {
    expect(Object.keys(commandEnv({ OPENLEN_KEY: "x", len_x: "x", HOME: "h", LENGTH: "1" })).sort()).toEqual(["GIT_PAGER", "GIT_TERMINAL_PROMPT", "HOME", "LENGTH", "PAGER"]);
  });
});

describe("Git Bash", () => {
  it("what it prints and how it ended", async () => {
    expect(await said(shells.run(`echo "a  'b'" '"c"' $((1+1)) ñ; echo e >&2`))).toBe(`a  'b' "c" 2 ñ\ne`);
    expect(await said(shells.run("true"))).toBe("(completed with no output)");
    expect(await said(shells.run("echo x; exit 3"))).toBe("Exit code 3\nx");
    expect((await shells.run("grep z /dev/null")).response.ok).toBe(true);
  });
  it("goes on where it was, only inside", async () => {
    await shells.run("cd in");
    expect(shells.at).toBe(join(cwd, "in"));
    expect(await said(shells.run("cd /c/Windows && echo x"))).toContain("The folder is");
    expect(shells.at).toBe(cwd);
    await shells.run("cd in; exit 4");
    expect(shells.at).toBe(join(cwd, "in"));
  });
  it("the environment is the person's", async () => {
    shells = make(real, { OPENLEN_LLAVE: "no", THEIRS: "yes" });
    expect(await said(shells.run('echo "[$OPENLEN_LLAVE$THEIRS]"'))).toBe("[yes]");
  });
  it("a long one is kept whole in a file", async () => {
    const text = await said(shells.run("seq 1 90000"));
    expect(text.length).toBeLessThan(4_000);
    const path = /saved to: (.+)/.exec(text)![1]!;
    expect(readFileSync(toWindows(path), "utf8").trimEnd().split("\n")).toHaveLength(90_000);
    expect(text).toContain("90000");
  });

  const alive = (n: number) => execFileSync("tasklist", ["/FO", "CSV", "/NH", "/FI", `PID eq ${n}`]).toString().includes(`"${n}"`);
  const pids = async (file: string, many: number) => {
    const read = () => (existsSync(join(cwd, file)) ? readFileSync(join(cwd, file), "utf8").trim().split(/\s+/).map(Number) : []);
    for (let i = 0; i < 200 && read().length < many; i++) await new Promise((r) => setTimeout(r, 50));
    return read();
  };
  const FAMILY = "(sleep 60 & cat /proc/$!/winpid >> pids; wait) & (sh -c 'sleep 60; true' & sleep 0.3; cat /proc/$!/winpid >> pids; wait) & node -e \"require('fs').appendFileSync('pids', process.pid+' ');setTimeout(()=>{},60000)\"";

  it("🔴 stopped, it goes with all it started, and the next one runs", async () => {
    const stop = new AbortController();
    const going = shells.run(FAMILY, { signal: stop.signal });
    const all = await pids("pids", 3);
    expect(all.length).toBe(3);
    expect(all.every(alive)).toBe(true);
    stop.abort();
    expect(await said(going)).toContain("Stopped by the user.");
    expect(all.filter(alive)).toEqual([]);
    expect(await said(shells.run("echo ok"))).toBe("ok");
  });

  it("🔴 also what npm starts, which Git Bash doesn't know of, and one that was just beginning", async () => {
    writeFileSync(join(cwd, "package.json"), JSON.stringify({ scripts: { dev: "node up.js" } }));
    writeFileSync(join(cwd, "up.js"), "require('fs').appendFileSync('npm', process.pid + ' '); setTimeout(() => {}, 60000)");
    const stop = new AbortController();
    const going = shells.run("npm run dev", { signal: stop.signal });
    const [one] = await pids("npm", 1);
    expect(alive(one!)).toBe(true);
    stop.abort();
    await going;
    expect(alive(one!)).toBe(false);
    const behind = /id (\S+)\./.exec(await said(shells.run("rm npm; npm run dev", { background: true })))![1]!;
    await new Promise((r) => setTimeout(r, 300));
    const [two] = await pids("npm", 1);
    await shells.kill(behind);
    expect(alive(two!)).toBe(false);
    // Stopped at any moment.
    const own = (n: number) => `sleep 47.${process.pid}${n}`;
    await Promise.all(Array.from({ length: 6 }, async (_, i) => {
      const now = new AbortController();
      setTimeout(() => now.abort(), i * 90);
      await new Shells({ shell: real, cwd, folders: [cwd], scratch: join(root, `s${i}`) }).run(own(i), { signal: now.signal });
    }));
    await new Promise((r) => setTimeout(r, 1_500));
    const left = execFileSync(powershell.program, ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='sleep.exe'\" | % CommandLine"]).toString();
    expect(left).not.toContain(`47.${process.pid}`);
  }, 60_000);

  it("too long, it is ended with what it had said", async () => {
    const text = await said(shells.run("echo first; sleep 30", { timeout: 1_500 }));
    expect(text).toBe("Exit code 143\nCommand timed out after 1s\nfirst");
  });

  it("left running, it is looked at and ended", async () => {
    const id = /id (\S+)\./.exec(await said(shells.run("echo up; sleep 1; echo more; sleep 60", { background: true })))![1]!;
    expect(await said(shells.run("echo meanwhile"))).toBe("meanwhile");
    await new Promise((r) => setTimeout(r, 1_600));
    expect(await said(shells.output(id))).toBe("up\nmore\nIt is still running.");
    expect(await said(shells.output(id))).toBe("(nothing new)\nIt is still running.");
    expect(await said(shells.kill(id))).toBe("Ended.");
    expect(await said(shells.output(id))).toContain("It was ended.");
    expect((await shells.output("cmd_99")).response.ok).toBe(false);
  });
});

describe("PowerShell", () => {
  it("the same, when there is no Git", async () => {
    shells = make(powershell);
    expect(await said(shells.run(`Write-Output "ñ 'a'"; Set-Location in`))).toBe("ñ 'a'");
    expect(shells.at).toBe(join(cwd, "in"));
    expect(await said(shells.run("cmd /c exit 5"))).toBe("Exit code 5");
    expect(await said(shells.run("Get-Item nothing-here"))).toMatch(/^Exit code 1\n/);
    expect(await said(shells.run("exit 7"))).toBe("Exit code 7");
  });
});
