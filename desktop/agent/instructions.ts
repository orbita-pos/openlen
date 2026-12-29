// WHAT THE FOLDER SAYS TO AGENTS: its LEN.md, and its CLAUDE.md or its AGENTS.md, from the root of the repository down to it.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MAX_INSTRUCTIONS_CHARS } from "@/lib/agent/local/contract";
import { toPosix } from "./paths";
import { decode } from "./text";

/** From the root of the repository to the folder. */
export function wayTo(cwd: string): string[] {
  const way = [cwd];
  while (!existsSync(join(way[0]!, ".git"))) {
    const up = dirname(way[0]!);
    // Outside a repository only the folder itself speaks.
    if (up === way[0]) return [cwd];
    way.unshift(up);
  }
  return way;
}

export function instructionsOf(cwd: string): string | null {
  const said = wayTo(cwd).flatMap((folder) => {
    // Its own first, and of the others' the one there is.
    return [["LEN.md"], ["CLAUDE.md", "AGENTS.md"]].flatMap((names) => first(folder, names));
  });
  if (said.length === 0) return null;
  const whole = said.join("\n\n");
  const cut = "\n[Cut here: read the file for the rest.]";
  return whole.length <= MAX_INSTRUCTIONS_CHARS ? whole : whole.slice(0, MAX_INSTRUCTIONS_CHARS - cut.length) + cut;
}

function first(folder: string, names: readonly string[]): string[] {
  for (const name of names) {
    const at = join(folder, name);
    try {
      // A link could bring something of the person's from elsewhere.
      if (!lstatSync(at).isFile()) continue;
      const text = decode(readFileSync(at))?.text.trim();
      if (text) return [`## ${toPosix(at)}\n${text}`];
    } catch {
      // It isn't there.
    }
  }
  return [];
}
