// WHAT THE FOLDER SAYS TO AGENTS: its CLAUDE.md, or its AGENTS.md, from the root of the repository down to it.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MAX_INSTRUCTIONS_CHARS } from "@/lib/agent/local/contract";
import { toPosix } from "./paths";
import { decode } from "./text";

export function instructionsOf(cwd: string): string | null {
  const way = [cwd];
  while (!existsSync(join(way[0]!, ".git"))) {
    const up = dirname(way[0]!);
    // Outside a repository only the folder itself speaks.
    if (up === way[0]) {
      way.splice(0, way.length, cwd);
      break;
    }
    way.unshift(up);
  }
  const said = way.flatMap((folder) => {
    for (const name of ["CLAUDE.md", "AGENTS.md"]) {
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
  });
  if (said.length === 0) return null;
  const whole = said.join("\n\n");
  const cut = "\n[Cut here: read the file for the rest.]";
  return whole.length <= MAX_INSTRUCTIONS_CHARS ? whole : whole.slice(0, MAX_INSTRUCTIONS_CHARS - cut.length) + cut;
}
