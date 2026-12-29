// WHAT LEN MAY DO BY ITSELF and what it asks for (design, §5). Nothing here comes from the model or from the server: only
// what the call says and where the files really are. What isn't understood whole is asked for.
import { lstatSync } from "node:fs";
import { relative } from "node:path";
import { gitIsPlain } from "./git";
import { absolute, isInside, isNetwork, realOf } from "./paths";
import { isSecret } from "./secrets";
import type { ShellKind } from "./shell";

export type Mode = "default" | "acceptEdits" | "plan";
export interface Where {
  readonly mode: Mode;
  /** Of the chat, as `realOf` says them. */
  readonly folders: readonly string[];
  /** The chat's own outputs, outside the person's folders: they can be read again. */
  readonly outputs?: string;
  /** Where commands and paths begin now. */
  readonly cwd: string;
  /** What the person has said yes to for the whole chat. */
  readonly always: ReadonlySet<string>;
  /** The tools of the person's connectors. */
  readonly connectors?: ReadonlySet<string>;
}
export interface Verdict {
  readonly say: "allow" | "ask" | "deny";
  /** What «always» would be remembered as. Without it, only this time can be allowed. */
  readonly key?: string;
  /** A yes counts for the whole chat: a site is asked for once. */
  readonly sticks?: true;
}

const ALLOW: Verdict = { say: "allow" };
const FREE = new Set(["bash_output", "kill_shell", "todo_write", "ask_user_question", "exit_plan_mode"]);
const EDITS = new Set(["Edit", "MultiEdit", "Write"]);
/** What other programs run or obey without asking. */
const GUARDED = new Set([".git", ".len", ".claude", ".codex", ".gemini", ".opencode", ".agents", ".vscode", ".idea", ".husky", ".mcp.json", ".gitmodules", ".gitconfig", ".bashrc", ".bash_profile", ".profile", "opencode.json"]);

export function decide(call: { readonly tool: string; readonly args: Readonly<Record<string, unknown>> }, at: Where): Verdict {
  const { tool, args } = call;
  if (FREE.has(tool)) return ALLOW;
  const ask = (key?: string, sticks?: true): Verdict => (key && at.always.has(key) ? ALLOW : { say: "ask", ...(key ? { key } : {}), ...(sticks ? { sticks } : {}) });

  if (tool === "Read" || tool === "Glob" || tool === "Grep") {
    const pattern = tool === "Glob" && typeof args.pattern === "string" ? args.pattern : "";
    const inPattern = /^(?:[a-zA-Z]:|[\\/~])/.test(pattern) ? pattern.replace(/[*?{[].*$/s, "") : null;
    // `..` after a sign would leave the folder where the search begins.
    if (/(^|[\\/])\.\.([\\/]|$)/.test(pattern)) return ask();
    const real = placeOf(inPattern ?? (tool === "Read" ? (args.file_path ?? args.path) : (args.path ?? ".")), at);
    if (real === null) return ask();
    return isReadable(real, at) ? ALLOW : ask(`read:${real.toLowerCase()}`);
  }

  if (EDITS.has(tool)) {
    if (at.mode === "plan") return { say: "deny" };
    const real = placeOf(args.file_path ?? args.path, at);
    if (real === null) return ask();
    if (!at.folders.some((f) => isInside(f, real)) || isSecret(real) || isGuarded(real, at)) return ask(`write:${real.toLowerCase()}`);
    return at.mode === "acceptEdits" ? ALLOW : ask("edits");
  }

  if (tool === "bash" || tool === "powershell") {
    const command = typeof args.command === "string" ? args.command : "";
    if (onlyLooks(command, tool, at)) return ALLOW;
    return at.mode === "plan" ? { say: "deny" } : ask(`${tool}:${command.trim()}`);
  }

  if (tool === "web_search") return ask("search", true);
  if (tool === "web_fetch") {
    try {
      return ask(`site:${new URL(String(args.url)).host.toLowerCase()}`, true);
    } catch {
      // It isn't an address: the tool says so.
      return ALLOW;
    }
  }
  // A service of the person's: what goes there leaves this computer, and it may change something of theirs.
  if (at.connectors?.has(tool)) return ask(tool);
  // The app's own: the browser and the other chats ask for theirs, in Rust.
  if (tool.startsWith("mcp__")) return at.mode === "plan" ? ask(tool) : ALLOW;
  return ask();
}

/** Where it really is, or null when it can't be said. One in the network isn't looked at: only asking for it would already
 *  give this computer's name and the person's to whoever is there. */
function placeOf(path: unknown, at: Where): string | null {
  const whole = absolute(typeof path === "string" ? path : "", at.cwd);
  if ("error" in whole) return null;
  if (isNetwork(whole.path) && !at.folders.some((f) => isInside(f, whole.path))) return null;
  return realOf(whole.path);
}
const isReadable = (real: string, at: Where): boolean =>
  (at.outputs !== undefined && isInside(at.outputs, real)) || (at.folders.some((f) => isInside(f, real)) && !isSecret(real));
const isGuarded = (real: string, at: Where): boolean =>
  at.folders.some((f) => isInside(f, real) && relative(f, real).toLowerCase().split(/[\\/]/).some((part) => GUARDED.has(part)));

// ─── Commands that only look ───────────────────────────────────────────────

/** The words of one, or null as soon as there is something that isn't plain: a join, a detour, a variable, a sign of several files. */
export function words(command: string, shell: ShellKind): string[] | null {
  const text = command.trim();
  // PowerShell takes the curly quotes as quotes.
  if (/[\x00-\x08\x0a-\x1f\x7f]/.test(text) || (shell === "powershell" && /[\u2018-\u201f]/.test(text))) return null;
  const out: string[] = [];
  let word: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === " " || c === "\t") {
      if (word !== null) out.push(word);
      word = null;
    } else if (c === "'" || c === '"') {
      const end = text.indexOf(c, i + 1);
      const inside = text.slice(i + 1, end);
      if (end === -1 || (c === '"' && (shell === "bash" ? /[$`!]|\\([$`"\\\n]|$)/ : /[$`]/).test(inside))) return null;
      // There two together are one written inside.
      if (shell === "powershell" && (word !== null || !/^(\s|$)/.test(text.slice(end + 1)))) return null;
      word = (word ?? "") + inside;
      i = end;
    } else {
      const plain = shell === "bash" ? /[\p{L}\p{N}_./:=+,@%^~-]/u : /[\p{L}\p{N}_./\\:=+~-]/u;
      if (!plain.test(c) || (c === "~" && word === null)) return null;
      word = (word ?? "") + c;
    }
  }
  if (word !== null) out.push(word);
  return out.length > 0 ? out : null;
}

const GIT_LOOKS: Readonly<Record<string, RegExp>> = {
  status: /^(-s|--short|-b|--branch|-sb|--porcelain(=v[12])?|-u(no|all|normal)?|--ignored)$/,
  branch: /^(-a|-r|-v|-vv|-av|-avv|--all|--remotes|--list|--show-current)$/,
  log: /^$/,
  diff: /^$/,
  show: /^$/,
};
const GIT_HISTORY =
  /^(-p|--patch|--stat|--shortstat|--numstat|--summary|--name-only|--name-status|--oneline|--graph|--all|--decorate|--cached|--staged|-n|-\d+|-n\d+|-w|-b|-U\d+|--word-diff|--no-color|--color=never|--abbrev-commit|--merges|--no-merges|--reverse|--follow|--first-parent|--no-ext-diff|--no-textconv|--|--(max-count|author|since|until|after|before|grep|format|pretty|date)=.*)$/s;
const FIND_TESTS = new Set(["-name", "-iname", "-path", "-ipath", "-type", "-maxdepth", "-mindepth", "-size", "-mtime", "-mmin"]);
const FIND_ALONE = new Set(["-print", "-print0", "-not", "-o", "-a", "-empty", "-prune"]);
const PS_NAMES: Readonly<Record<string, "list" | "read" | "find" | "where">> = {
  "get-childitem": "list", gci: "list", ls: "list", dir: "list",
  "get-content": "read", gc: "read", cat: "read", type: "read",
  "select-string": "find", sls: "find",
  "get-location": "where", pwd: "where",
};
const PS_FLAGS = /^-(path|literalpath|filter|recurse|file|directory|force|name|depth|totalcount|head|first|tail|raw|encoding|pattern|simplematch|casesensitive|list|context|allmatches)$/i;

/** `link/..` is where the link leads, for a command, and not the folder the link is in. */
const climbs = (path: string): boolean => /[^.\\/][\\/]+\.\.([\\/]|$)|\.{3,}|[^\\/.]\.+[\\/]+\.\.([\\/]|$)/.test(path);

type Join = "&&" | "||" | "|" | ";" | "";

/** The commands there are in one line, with what joins each to the next. Null: something that isn't understood. */
function parts(command: string, shell: ShellKind): { text: string; join: Join }[] | null {
  const out: { text: string; join: Join }[] = [];
  const text = command.trim();
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === "'" || c === '"') {
      i = text.indexOf(c, i + 1);
      if (i === -1) return null;
      continue;
    }
    const two = text.slice(i, i + 2);
    const join: Join = two === "&&" || two === "||" ? two : c === "|" ? "|" : c === ";" || c === "\n" ? ";" : "";
    if (!join) continue;
    // PowerShell hands objects on, and a command takes from them the files it reads.
    if (shell === "powershell" && join !== ";" && join !== "&&") return null;
    out.push({ text: text.slice(from, i), join });
    if (two === join) i += 1;
    from = i + 1;
  }
  const last = text.slice(from);
  if (last.trim() !== "" || out.at(-1)?.join !== ";") out.push({ text: last, join: "" });
  // Where errors go to nowhere, or with the rest: nothing is written.
  return shell === "bash" ? out.map((p) => ({ ...p, text: p.text.replace(/\s2>(\/dev\/null|&1)\s*$/, "") })) : out;
}

/** Several joined only look when each one does, from where the one before left it. */
export function onlyLooks(command: string, shell: ShellKind, at: Where): boolean {
  const all = parts(command, shell);
  if (!all) return false;
  let here = at;
  for (const [i, { text, join }] of all.entries()) {
    const said = words(text, shell);
    if (!said) return false;
    if (goes(said[0]!, shell)) {
      const next = said.length === 2 ? wentTo(said[1]!, here) : null;
      if (next === null) return false;
      // The ones behind may only run once it got there: a pipe leaves it where it was, and `;` or `||` go on without it.
      const behind = all.slice(i, -1).map((p) => p.join);
      const moves = next.toLowerCase() !== here.cwd.toLowerCase();
      if (moves && (all[i - 1]?.join === "|" || join === "|" || behind.some((j) => j !== "&&" && j !== "|"))) return false;
      here = { ...here, cwd: next };
    } else if (!looks(said, shell, here, i > 0 && all[i - 1]!.join === "|")) return false;
  }
  return all.length > 0;
}

const goes = (name: string, shell: ShellKind) => name === "cd" || (shell === "powershell" && /^(set-location|sl|chdir|cd)$/i.test(name));

/** The folder `cd` leaves it in: one that is there, inside, and not through a link, whose `..` would be another. */
function wentTo(path: string, at: Where): string | null {
  if (/^-|[*?[\]]/.test(path) || climbs(path) || process.env.CDPATH) return null;
  const whole = absolute(path, at.cwd);
  const real = placeOf(path, at);
  if ("error" in whole || real === null || real.toLowerCase() !== whole.path.toLowerCase()) return null;
  return isReadable(real, at) && lstatSync(real, { throwIfNoEntry: false })?.isDirectory() ? real : null;
}

/** One command. `piped`: it gets what the one before prints. */
function looks(said: readonly string[], shell: ShellKind, at: Where, piped: boolean): boolean {
  const [name, ...args] = said as [string, ...string[]];
  const canRead = (path: string) => {
    if (climbs(path)) return false;
    const real = placeOf(path, at);
    return real !== null && isReadable(real, at);
  };
  const isFile = (path: string) => {
    if (climbs(path)) return false;
    const real = placeOf(path, at);
    return real !== null && isReadable(real, at) && lstatSync(real, { throwIfNoEntry: false })?.isFile() === true;
  };
  if (name === "git") return gitLooks(args, at, canRead);
  if (name === "echo") return true;

  if (shell === "powershell") {
    const does = PS_NAMES[name.toLowerCase()];
    if (!does) return false;
    if (does === "where") return args.length === 0;
    if (args.some((a) => a.startsWith("-") && !PS_FLAGS.test(a))) return false;
    // Its own signs of several files count inside quotes too.
    const isPlace = (i: number) => /^-(path|literalpath)$/i.test(args[i - 1] ?? "");
    let pattern = does === "find" ? args.findIndex((a, i) => /^-pattern$/i.test(args[i - 1] ?? "") || (!a.startsWith("-") && !isPlace(i) && !args.some((b) => /^-pattern$/i.test(b)))) : -1;
    if (does === "list") pattern = args.findIndex((_, i) => /^-filter$/i.test(args[i - 1] ?? ""));
    const places = args.filter((a, i) => i !== pattern && !a.startsWith("-"));
    if (does === "list") return places.every((p) => !/[*?[\]]/.test(p) && canRead(p));
    const numbers = places.filter((p) => /^\d+$/.test(p));
    const files = places.filter((p) => !numbers.includes(p) && !/^(utf8|ascii|unicode|default)$/i.test(p));
    return files.length > 0 && files.every((p) => !/[*?[\]]/.test(p) && isFile(p));
  }

  const plain = args.filter((a) => !a.startsWith("-") || a === "-");
  const flags = args.filter((a) => a.startsWith("-") && a !== "-");
  switch (name) {
    case "pwd":
      return args.length === 0;
    case "ls":
    case "dir":
      return flags.every((f) => /^(-[a-zA-Z0-9]+|--color=never|--all|--human-readable)$/.test(f)) && plain.every(canRead);
    case "cat":
    case "head":
    case "tail":
    case "wc":
      // `tail -f` never ends by itself.
      return flags.every((f) => /^-[a-eg-zA-EG-Z0-9]+$/.test(f)) && plain.every(canRead);
    case "type":
      return flags.length === 0;
    case "grep":
    case "rg": {
      // Over a folder they would also show the files with keys: for that there is Grep, which doesn't.
      const files = plain.slice(1).filter((p) => !/^\d+$/.test(p));
      return flags.every((f) => /^-[inclvwohHEFxsABCm0-9]+$/.test(f)) && (files.length > 0 || (piped && name === "grep" && plain.length === 1)) && files.every(isFile);
    }
    case "find": {
      const first = args.findIndex((a) => a.startsWith("-"));
      const places = first === -1 ? args : args.slice(0, first);
      for (let i = places.length; i < args.length; i += 1) {
        if (FIND_TESTS.has(args[i]!)) i += 1;
        else if (!FIND_ALONE.has(args[i]!)) return false;
      }
      return places.every(canRead);
    }
    default:
      return false;
  }
}

function gitLooks(args: readonly string[], at: Where, canRead: (path: string) => boolean): boolean {
  const [what, ...rest] = args;
  const own = what === undefined || !Object.hasOwn(GIT_LOOKS, what) ? null : GIT_LOOKS[what]!;
  if (!own) return false;
  const history = what !== "status" && what !== "branch";
  for (const arg of rest) {
    if (arg.startsWith("-")) {
      if (!(history ? GIT_HISTORY : own).test(arg)) return false;
    } else if (what === "branch") {
      return false;
    } else {
      // `HEAD:path` is that file as it was.
      const path = arg.slice(arg.lastIndexOf(":") + 1);
      if (isSecret(path) || (path !== "" && !canRead(path))) return false;
    }
  }
  // These two show what is inside the files, and with no name given, of all of them.
  return gitIsPlain(at.cwd, what === "diff" || what === "show" || (what === "log" && rest.some((a) => /^(-p|--patch|-U|--word-diff)/.test(a))));
}
