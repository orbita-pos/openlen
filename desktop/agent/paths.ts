// PATHS, as the model writes them and as Windows takes them. The model sees Git Bash's, `/c/Users/ana/shop`: the same in a
// command and in every tool. Two ways of writing a file are one only once `realOf` has said which file it is.
import { lstatSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, win32 } from "node:path";

const windows = process.platform === "win32";

export function toPosix(path: string): string {
  const said = path.replaceAll("\\", "/");
  return said.replace(/^([a-zA-Z]):(?=\/|$)/, (_, drive: string) => `/${drive.toLowerCase()}`).replace(/(?<=.)\/$/, "");
}

export function toWindows(path: string): string {
  const drive = /^\/([a-zA-Z])(\/.*)?$/.exec(path);
  return drive ? `${drive[1]!.toUpperCase()}:${(drive[2] ?? "/").replaceAll("/", "\\")}` : path.replaceAll("/", "\\");
}

/** The whole path of what was asked for, or why it can't be one. It doesn't look at the disk. */
export function absolute(path: string, cwd: string): { path: string } | { error: string } {
  const said = path.trim();
  if (said === "") return { error: "The path is empty." };
  if (said.includes("\0")) return { error: "That isn't a path." };
  if (said === "~" || /^~[\\/]/.test(said)) return { path: join(homedir(), said.slice(1)) };
  if (!windows) return { path: resolve(cwd, said) };
  if (said === "/tmp" || said.startsWith("/tmp/")) return { path: join(tmpdir(), said.slice(4)) };
  const native = toWindows(said);
  // `\\?\` and `\\.\` go round every rule on names, and a device isn't a file.
  if (/^\\\\[?.]\\/.test(native)) return { error: `${path}: device paths can't be used.` };
  if (/^[a-zA-Z]:(?!\\)/.test(native)) return { error: `${path}: write the path whole, from the drive.` };
  if (/^\\(?!\\)/.test(native)) return { error: `There is nothing at ${path}. Paths start at a drive, like ${toPosix(cwd)}.` };
  const parts = native.replace(/^[a-zA-Z]:|^\\\\/, "").split("\\");
  for (const part of parts) {
    if (part === "." || part === ".." || part === "") continue;
    // Windows drops a last dot or space, and what follows a colon is a hidden part of the file: neither is the name it looks.
    if (/[. ]$/.test(part) || /[:*?"<>|]/.test(part)) return { error: `${path}: "${part}" isn't a name Windows takes as it is written.` };
    if (/^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\.|$)/i.test(part)) return { error: `${path}: "${part}" is a device, not a file.` };
  }
  return { path: win32.resolve(cwd, native) };
}

/** Where it really is: links followed, short names spelt out. What doesn't exist yet hangs from the folder that does. Null: a
 *  link to nowhere, or somewhere that can't be looked at. */
export function realOf(path: string): string | null {
  const rest: string[] = [];
  for (let at = path; ; at = dirname(at)) {
    try {
      return join(realpathSync.native(at), ...rest);
    } catch (err) {
      if (!["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return null;
    }
    if (isThere(at) || dirname(at) === at) return null;
    rest.unshift(basename(at));
  }
}

const isThere = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/** `folder` itself, or something inside it. Both as `realOf` says them. */
export function isInside(folder: string, path: string): boolean {
  const way = windows ? relative(folder.toLowerCase(), path.toLowerCase()) : relative(folder, path);
  return way === "" || (!/^\.\.([\\/]|$)/.test(way) && !win32.isAbsolute(way));
}

export const isNetwork = (path: string): boolean => /^[\\/]{2}/.test(path);
