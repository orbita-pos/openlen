// GLOB AND GREP on the disk: what the web's search asks of a site, answered by a folder. It runs in a thread of its own
// (`main.ts`), because an expression can take for ever and only ending the thread stops it.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { ejecutarGlob, type EntradaGlob } from "@/lib/agent/ficheros/glob";
import { ejecutarGrep, type EntradaGrep, type SitioBuscable } from "@/lib/agent/ficheros/grep";
import type { Resultado } from "@/lib/agent/ficheros/resultado";
import { canList, findGit } from "./git";
import { toPosix, toWindows } from "./paths";
import { isSecret } from "./secrets";
import { decode } from "./text";

/** `root`: where it looks, a folder or one file, as `realOf` said it. */
export type Search = { readonly cwd: string; readonly root: string } & (
  | { readonly tool: "Glob"; readonly args: EntradaGlob }
  | { readonly tool: "Grep"; readonly args: EntradaGrep }
);

export const SEARCH_MS = 20_000;
export const MAX_FILES = 200_000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SKIPPED = new Set([".git", "node_modules"]);

const TYPES: Readonly<Record<string, readonly string[]>> = {
  py: [".py", ".pyi"], rust: [".rs"], go: [".go"], java: [".java"], kotlin: [".kt", ".kts"], swift: [".swift"], php: [".php"], ruby: [".rb"],
  c: [".c", ".h"], cpp: [".cpp", ".cc", ".cxx", ".hpp", ".hh", ".h"], cs: [".cs"], sh: [".sh", ".bash"], ps: [".ps1", ".psm1"], yaml: [".yml", ".yaml"],
  toml: [".toml"], xml: [".xml"], csv: [".csv"], vue: [".vue"], svelte: [".svelte"], sass: [".scss", ".sass"],
};

export function search(o: Search): Resultado {
  const until = Date.now() + SEARCH_MS;
  const { files, cut } = filesUnder(o.root, until);
  const seen = files.map((path) => ({ path: toPosix(path), at: files.length < 2 ? 0 : lstatSync(path, { throwIfNoEntry: false })?.mtimeMs }));
  const there = seen.filter((f) => f.at !== undefined);
  let last: { path: string; text: string } | null = null;
  const site: SitioBuscable = {
    ficheros: there.map((f) => f.path),
    recientes: [...there].sort((a, b) => b.at! - a.at!).map((f) => f.path),
    cwd: toPosix(o.cwd),
    tipos: TYPES,
    contenido: (path) => {
      if (last?.path !== path) last = { path, text: textOf(toWindows(path)) };
      return last.text;
    },
  };
  const root = toPosix(o.root);
  const said = o.tool === "Glob" ? ejecutarGlob({ ...o.args, path: root }, site) : ejecutarGrep({ ...o.args, path: root }, site);
  return cut && said.ok ? { ok: true, texto: `${said.texto}\n\n(Not everything was looked at: there are too many files. Search a folder inside.)` } : said;
}

/** What isn't text, is too big or holds keys has nothing to find. */
function textOf(path: string): string {
  if (isSecret(path)) return "";
  try {
    const stat = lstatSync(path);
    return stat.isFile() && stat.size <= MAX_FILE_BYTES ? (decode(readFileSync(path))?.text ?? "") : "";
  } catch {
    return "";
  }
}

function filesUnder(root: string, until: number): { files: string[]; cut: boolean } {
  if (!lstatSync(root).isDirectory()) return { files: [root], cut: false };
  const known = inGit(root);
  if (known?.length) {
    const real = new Map<string, boolean>([[root, true]]);
    const notThroughLinks = (dir: string): boolean => {
      const said = real.get(dir);
      if (said !== undefined) return said;
      const is = notThroughLinks(dirname(dir)) && lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === true;
      real.set(dir, is);
      return is;
    };
    const files = known.map((path) => join(root, path)).filter((path) => notThroughLinks(dirname(path)) && lstatSync(path, { throwIfNoEntry: false })?.isFile());
    return { files: files.slice(0, MAX_FILES), cut: files.length > MAX_FILES };
  }
  const files: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    if (Date.now() > until - 5_000 || files.length >= MAX_FILES) return { files, cut: true };
    const dir = pending.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    // A link, Windows' junctions too, is neither a file nor a folder here: it may lead out.
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIPPED.has(e.name)) pending.push(join(dir, e.name));
      } else if (e.isFile()) files.push(join(dir, e.name));
    }
  }
  return { files, cut: false };
}

/** What git knows of or would take, so what it ignores is left out. Nothing the folder brings is run. */
function inGit(root: string): string[] | null {
  const git = canList(root) ? findGit() : null;
  if (!git) return null;
  try {
    const said = execFileSync(git, ["-c", "core.fsmonitor=", "-c", "core.quotepath=false", "ls-files", "-z", "-co", "--exclude-standard"], {
      cwd: root, encoding: "utf8", windowsHide: true, timeout: 10_000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" },
    });
    return [...new Set(said.split("\0").filter((path) => path && !path.split("/").some((p) => SKIPPED.has(p))))];
  } catch {
    return null;
  }
}

