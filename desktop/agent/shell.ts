// COMMANDS on the person's computer: Git Bash when it is there and PowerShell when it isn't, as Claude Code does on Windows.
// Everything a command prints goes to a file of the chat's own folder, so that a long one neither fills the memory nor is lost.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, promises as fs, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { esFalloDeLaTerminal } from "@/lib/agent/terminal/codigo-de-salida";
import { MAX_SALIDA, salidaDeLaTerminal } from "@/lib/agent/terminal/ficheros";
import { formatDuration, formatFileSize } from "@/lib/agent/terminal/formato";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import type { ToolOutcome } from "@/lib/agent/tools";
import { isInside, realOf, toPosix } from "./paths";

export type ShellKind = "bash" | "powershell";
export interface Shell {
  readonly kind: ShellKind;
  readonly program: string;
}

export const DEFAULT_MS = 120_000;
export const MAX_MS = 600_000;
const MAX_LOG_BYTES = 200 * 1024 * 1024;
const MAX_BACKGROUND = 10;
/** What of a long one is taken into memory: its two ends. */
const END_BYTES = 64 * 1024;

type Env = Readonly<Record<string, string | undefined>>;

export function findShell(env: Env = process.env, there: (path: string) => boolean = existsSync): Shell {
  const path = (env.PATH ?? env.Path ?? "").split(";").filter(Boolean);
  const inPath = (name: string) => path.map((dir) => join(dir, name)).find(there);
  const git = inPath("git.exe");
  const roots = [
    // `Git\cmd\git.exe` and `Git\mingw64\bin\git.exe`.
    ...(git ? [dirname(dirname(git)), dirname(dirname(dirname(git)))] : []),
    ...[env.ProgramFiles, env["ProgramFiles(x86)"]].flatMap((dir) => (dir ? [join(dir, "Git")] : [])),
    ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Programs", "Git")] : []),
  ];
  // Never the `bash.exe` of the PATH: in System32 it is Linux's (WSL), another computer.
  const bash = roots.map((root) => join(root, "bin", "bash.exe")).find(there);
  if (bash) return { kind: "bash", program: bash };
  return { kind: "powershell", program: inPath("pwsh.exe") ?? join(env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe") };
}

/** The person's, without what is the app's own. Nobody can answer what git asks. */
export function commandEnv(env: Env = process.env): Record<string, string> {
  const own = Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && !/^(OPENLEN|LEN_)/i.test(e[0]));
  return { ...Object.fromEntries(own), GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat", PAGER: "cat" };
}

interface Running {
  readonly id: string;
  readonly command: string;
  readonly child: ChildProcess;
  readonly log: string;
  readonly group: string;
  readonly over: Promise<number>;
  code: number | null;
  /** How far its output has been handed over. */
  told: number;
  stopped: boolean;
}

const answer = (ok: boolean, text: string): ToolOutcome => ({ response: ok ? { ok, [CLAVE_TOOL_RESULT]: text } : { ok, error: text.slice(0, 400), [CLAVE_TOOL_RESULT]: text } });

export class Shells {
  private cwd: string;
  private count = 0;
  private readonly left = new Map<string, Running>();
  /** One at a time in the foreground: each begins where the last one ended. */
  private turn: Promise<unknown> = Promise.resolve();

  /** `folders`: where a command can leave the chat. `scratch`: the chat's own folder, outside the person's. */
  constructor(private readonly o: { shell: Shell; cwd: string; folders: readonly string[]; scratch: string; env?: Env }) {
    this.cwd = o.cwd;
  }

  get at(): string {
    return this.cwd;
  }

  run(command: string, o: { timeout?: number; background?: boolean; signal?: AbortSignal } = {}): Promise<ToolOutcome> {
    if (command.trim() === "") return Promise.resolve(answer(false, "command is empty."));
    if (o.background) return this.behind(command);
    const mine = this.turn.then(() => (o.signal?.aborted ? answer(false, "Stopped by the user before it began.") : this.before(command, o)));
    this.turn = mine.catch(() => {});
    return mine;
  }

  private async before(command: string, o: { timeout?: number; signal?: AbortSignal }): Promise<ToolOutcome> {
    const limit = Math.min(MAX_MS, o.timeout && o.timeout > 0 ? o.timeout : DEFAULT_MS);
    const { run, place } = await this.launch(command);
    let ended: "itself" | "time" | "person" | "size" = "itself";
    let ending: Promise<void> | null = null;
    const end = (why: typeof ended) => {
      if (run.code !== null || ended !== "itself") return;
      ended = why;
      ending = this.end(run);
    };
    const clock = setTimeout(() => end("time"), limit);
    const size = setInterval(() => sizeOf(run.log) > MAX_LOG_BYTES && end("size"), 1_000);
    const stop = () => end("person");
    o.signal?.addEventListener("abort", stop, { once: true });
    if (o.signal?.aborted) stop();
    const code = await run.over;
    // All it started, too.
    await ending;
    clearTimeout(clock);
    clearInterval(size);
    o.signal?.removeEventListener("abort", stop);
    const note = await this.follow(place);
    const text = await wholeOrEnds(run.log);
    const said = {
      itself: null,
      time: `Command timed out after ${formatDuration(limit)}`,
      person: "Stopped by the user.",
      size: `Ended: it had printed more than ${formatFileSize(MAX_LOG_BYTES)}.`,
    }[ended];
    const failed = said !== null || esFalloDeLaTerminal(command, code);
    const { texto } = salidaDeLaTerminal({
      stdout: said ? `${said}\n${text}` : text, stderr: "", exitCode: said ? 143 : code, fallo: failed,
      persistida: toPosix(run.log), ...(note ? { guardado: [note] } : {}),
    });
    if (text.length <= MAX_SALIDA && !failed) void fs.rm(run.log, { force: true }).catch(() => {});
    return answer(!failed, texto.replace("(bash completed with no output)", "(completed with no output)"));
  }

  private async behind(command: string): Promise<ToolOutcome> {
    const alive = [...this.left.values()].filter((r) => r.code === null).length;
    if (alive >= MAX_BACKGROUND) return answer(false, `There are already ${alive} commands running: end one with kill_shell first.`);
    const { run } = await this.launch(command);
    this.left.set(run.id, run);
    const size = setInterval(() => sizeOf(run.log) > MAX_LOG_BYTES && void this.end(run), 5_000);
    size.unref();
    void run.over.then(() => clearInterval(size));
    return answer(true, `Running in the background with id ${run.id}. See what it prints with bash_output.`);
  }

  async output(id: string): Promise<ToolOutcome> {
    const run = this.left.get(id);
    if (!run) return answer(false, `No command has the id ${id}.`);
    const { text, end, skipped } = await since(run.log, run.told);
    run.told = end;
    const state = run.code === null ? "It is still running." : run.stopped ? "It was ended." : `It ended with exit code ${run.code}.`;
    return answer(true, [skipped ? `[${formatFileSize(skipped)} before this left out: they are in ${toPosix(run.log)}]` : "", text.trimEnd() || "(nothing new)", state].filter(Boolean).join("\n"));
  }

  async kill(id: string): Promise<ToolOutcome> {
    const run = this.left.get(id);
    if (!run) return answer(false, `No command has the id ${id}.`);
    if (run.code !== null) return answer(true, `It had already ended, with exit code ${run.code}.`);
    await this.end(run);
    return answer(true, "Ended.");
  }

  async killAll(): Promise<void> {
    await Promise.all([...this.left.values()].filter((r) => r.code === null).map((r) => this.end(r)));
  }

  private async launch(command: string): Promise<{ run: Running; place: string }> {
    const { shell, scratch } = this.o;
    await fs.mkdir(scratch, { recursive: true });
    const id = `cmd_${++this.count}`;
    const base = join(scratch, `${id}-${Date.now().toString(36)}`);
    const [script, log, place, group] = ["script", "txt", "cwd", "group"].map((ext) => `${base}.${ext}`) as [string, string, string, string];
    // From a file: in an argument, its quotes would pass through two programs that each read them in their own way.
    writeFileSync(script, command.replaceAll("\r\n", "\n"));
    const ps = (path: string) => `'${path.replaceAll("'", "''")}'`;
    const args =
      shell.kind === "bash"
        ? ["-c", 'echo $$ > "$1"; __place=$2 __script=$3; trap \'pwd -W > "$__place"\' EXIT; set --; . "$__script"', "len", toPosix(group), toPosix(place), toPosix(script)]
        : [
            "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
            `[Console]::OutputEncoding = $OutputEncoding = New-Object Text.UTF8Encoding $false; $ProgressPreference = 'SilentlyContinue'; $global:LASTEXITCODE = $null; ` +
              `$code = 1; try { . ([scriptblock]::Create([IO.File]::ReadAllText(${ps(script)}) + [char]10 + '$global:__ok = $?')); $code = if ($null -ne $LASTEXITCODE) { $LASTEXITCODE } elseif ($global:__ok) { 0 } else { 1 } } ` +
              `finally { [IO.File]::WriteAllText(${ps(place)}, (Get-Location -PSProvider FileSystem).ProviderPath) }; exit $code`,
          ];
    if (!statSync(this.cwd, { throwIfNoEntry: false })?.isDirectory()) this.cwd = this.o.cwd;
    const out = openSync(log, "w");
    let child: ChildProcess;
    try {
      child = spawn(shell.program, args, { cwd: this.cwd, env: commandEnv(this.o.env) as NodeJS.ProcessEnv, stdio: ["ignore", out, out], windowsHide: true });
    } finally {
      closeSync(out);
    }
    const run: Running = { id, command, child, log, group, code: null, told: 0, stopped: false, over: new Promise((over) => {
      child.once("error", (err) => {
        writeFileSync(log, `${shell.program} couldn't be started: ${(err as NodeJS.ErrnoException).code ?? "error"}`);
        run.code = 127;
        over(127);
      });
      child.once("exit", (code) => {
        run.code = code ?? 143;
        void Promise.all([script, group].map((f) => fs.rm(f, { force: true }).catch(() => {}))).then(() => over(run.code!));
      });
    }) };
    return { run, place };
  }

  /** The next command begins where this one ended, unless it left the folders of the chat. */
  private async follow(place: string): Promise<string | null> {
    const said = (await fs.readFile(place, "utf8").catch(() => "")).trim();
    await fs.rm(place, { force: true }).catch(() => {});
    const now = said && realOf(said.replaceAll("/", "\\"));
    if (!now) return null;
    if (this.o.folders.some((folder) => isInside(folder, now))) {
      this.cwd = now;
      return null;
    }
    this.cwd = this.o.cwd;
    return `The folder is ${toPosix(this.o.cwd)} again.`;
  }

  /** It and all it started. Git Bash cuts the thread from a process to its children, so there it is asked who they are. */
  private async end(run: Running): Promise<void> {
    run.stopped = true;
    if (this.o.shell.kind === "bash") {
      let group = "";
      // It writes it as soon as it begins.
      for (let i = 0; i < 40 && run.code === null; i += 1) {
        group = (await fs.readFile(run.group, "utf8").catch(() => "")).trim();
        if (/^\d+$/.test(group)) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      if (/^\d+$/.test(group)) await quietly(this.o.shell.program, ["-c", END_GROUP, "len", group]);
    }
    if (run.child.pid && run.code === null) await quietly(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"), ["/PID", String(run.child.pid), "/T", "/F"]);
    if (run.code === null) run.child.kill("SIGKILL");
    await Promise.race([run.over, new Promise((r) => setTimeout(r, 3_000))]);
  }
}

/** Each of the group's with what it started, which may be Windows' own and Git Bash not know of; and again until nobody is
 *  left, for the one that was just being born. */
const END_GROUP = `export MSYS2_ARG_CONV_EXCL='*'
for i in 1 2 3 4 5 6; do
  all=()
  for p in /proc/[0-9]*; do
    { read -r g < "$p/pgid"; } 2>/dev/null && [ "$g" = "$1" ] && { read -r w < "$p/winpid"; } 2>/dev/null && all+=(/PID "$w")
  done
  [ \${#all[@]} -eq 0 ] && [ $i -gt 2 ] && break
  [ \${#all[@]} -gt 0 ] && "$SYSTEMROOT/System32/taskkill.exe" /T /F "\${all[@]}" >/dev/null 2>&1
  kill -KILL -- "-$1" 2>/dev/null
  sleep 0.1
done`;
const quietly = (program: string, args: string[]): Promise<void> =>
  new Promise((done) => execFile(program, args, { windowsHide: true, timeout: 8_000 }, () => done()));
const sizeOf = (path: string): number => statSync(path, { throwIfNoEntry: false })?.size ?? 0;

async function part(path: string, from: number, length: number): Promise<string> {
  const file = await fs.open(path, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, from);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await file.close();
  }
}

/** All of it when it is short; of a very long one, its two ends with the size of what is between. */
async function wholeOrEnds(path: string): Promise<string> {
  const size = sizeOf(path);
  if (size === 0) return "";
  if (size <= END_BYTES * 2) return part(path, 0, size);
  return `${await part(path, 0, END_BYTES)}\n... [${formatFileSize(size - END_BYTES * 2)} left out here] ...\n${await part(path, size - END_BYTES, END_BYTES)}`;
}

async function since(path: string, from: number): Promise<{ text: string; end: number; skipped: number }> {
  const end = sizeOf(path);
  const start = Math.max(from, end - MAX_SALIDA);
  return { text: end > start ? await part(path, start, end - start) : "", end, skipped: start - from };
}
