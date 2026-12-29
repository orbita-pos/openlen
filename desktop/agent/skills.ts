// THE SKILLS LEN HAS IN A FOLDER: a `SKILL.md` each, as other agents keep them, from the root of the repository down, and the
// person's own of OpenLen, left beside the chat. Len is told their names and what they are for, and reads the one the work
// needs. Those of the person's other agents (`~/.claude`…) aren't looked at: they weren't left for this one.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_SKILLS_CHARS } from "@/lib/agent/local/contract";
import { parseSkillFile, SKILL_NAME, SKILL_NAME_MAX, type SkillDefinition } from "@/lib/agent/skills/skill-file";
import { wayTo } from "./instructions";
import { isInside, realOf, toPosix } from "./paths";
import { decode } from "./text";

const PLACES = [".len/skills", ".claude/skills", ".agents/skills"];
const MOST = 100;
/** On a disk nobody else's limit holds: only that one doesn't fill the conversation. */
const BODY_MAX = 200_000;

export interface Skill {
  readonly skill: SkillDefinition;
  /** Where its SKILL.md really is. */
  readonly at: string;
}
export interface GivenSkill { readonly name: string; readonly text: string }

export class Skills {
  private readonly all = new Map<string, Skill>();

  constructor(cwd: string, given: readonly GivenSkill[], beside: string) {
    const way = wayTo(cwd);
    const top = realOf(way[0]!);
    // The nearest to the folder wins, and the person's over them all.
    for (const folder of way) for (const place of [...PLACES].reverse()) this.look(join(folder, place), top);
    for (const { name, text } of given.slice(0, MOST)) {
      if (!SKILL_NAME.test(name) || name.length > SKILL_NAME_MAX) continue;
      const at = join(beside, name, "SKILL.md");
      try {
        mkdirSync(join(beside, name), { recursive: true });
        writeFileSync(at, text);
        this.add(name, text, realOf(at));
      } catch {
        // Without it the chat goes on.
      }
    }
  }

  get paths(): string[] {
    return [...this.all.values()].map((s) => s.at);
  }

  /** What the box offers after `/`. */
  get commands(): { name: string; description: string }[] {
    return this.sorted((s) => s.userInvocable).map(({ skill }) => ({ name: skill.name, description: short(skill.description, 200) }));
  }

  /** What Len is told there is. */
  get catalog(): string | null {
    const listed = this.sorted((s) => s.modelInvocable);
    if (listed.length === 0) return null;
    const lines = (max: number) => listed.map(({ skill, at }) => `- ${skill.name} (${toPosix(at)}): ${short(skill.description, max)}`);
    const fits = [500, 200, 80].map(lines).find((l) => l.join("\n").length <= MAX_SKILLS_CHARS) ?? lines(80);
    while (fits.join("\n").length > MAX_SKILLS_CHARS) fits.pop();
    return fits.join("\n");
  }

  /** What the person wrote, with where to find the skill they asked for by its name. */
  asked(text: string): string {
    const its = this.all.get(/^\/([a-z0-9-]+)(?=\s|$)/.exec(text)?.[1] ?? "");
    // That one is the chat's.
    return its?.skill.userInvocable && its.skill.name !== "compact" ? `${text}\n\n[The user asks for the skill "${its.skill.name}": read ${toPosix(its.at)} with Read first, whole, and follow it. What they wrote after its name is what it is for.]` : text;
  }

  private sorted(which: (s: SkillDefinition) => boolean): Skill[] {
    return [...this.all.values()].filter((s) => which(s.skill)).sort((a, b) => a.skill.name.localeCompare(b.skill.name));
  }

  private look(folder: string, top: string | null): void {
    let names: string[] = [];
    try {
      names = readdirSync(folder).slice(0, MOST);
    } catch {
      return;
    }
    for (const name of names) {
      const at = realOf(join(folder, name, "SKILL.md"));
      // A link could bring something of the person's from elsewhere.
      if (!at || !top || !isInside(top, at)) continue;
      try {
        this.add(name, decode(readFileSync(at))?.text ?? "", at);
      } catch {
        // It isn't one.
      }
    }
  }

  private add(name: string, text: string, at: string | null): void {
    const parsed = parseSkillFile(plain(text, name), name, { bodyMax: BODY_MAX });
    if (at && parsed.ok) this.all.set(name, { skill: parsed.skill, at });
  }
}

const short = (text: string, max: number): string => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= max ? one : `${one.slice(0, max - 1)}…`;
};

/** Its header with a line for each thing, which is how it is read, and with the name of its folder, which is the one that counts. */
export function plain(text: string, name: string): string {
  const [, head, body] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n[\s\S]*)$/.exec(text) ?? [];
  if (head === undefined) return text;
  const lines: string[] = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^\s+\S/.test(line) && lines.length > 0) lines.push(`${lines.pop()!.replace(/:\s*[>|][+-]?\s*$/, ":")} ${line.trim()}`);
    else if (line.trim() !== "") lines.push(line);
  }
  return ["---", `name: ${name}`, ...lines.filter((l) => !/^name\s*:/.test(l)), "---"].join("\n") + body;
}
