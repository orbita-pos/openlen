"use client";

/**
 * THE CHAT'S `/` MENU (spec local 2026-10-26-len-skills, §4.5): typing `/` at the start of a word
 * lists the skills the person can invoke, like Claude Code's `/` menu and DeepSeek's `skills/list`;
 * picking one leaves the literal "/name " in the box, and the server does the rest (DeepSeek: the
 * prompt ships the reference verbatim). Shaped like the `@` of the team chat (`useArroba`).
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { useTranslations } from "next-intl";

export interface MenuSkill {
  readonly name: string;
  readonly description: string;
  /** Whose it is (`GET /api/projects/[id]/skills`): `bundled` is OpenLen's own. */
  readonly scope?: string;
  /** What picking it leaves in the box, when it isn't `/name`. */
  readonly insert?: string;
}

/** The menu of an agent with commands of its own. Only at the start of the message, where it obeys them; what
 *  matches nothing shows no menu. */
export interface AgentCommands {
  readonly label: string;
  /** Said while the list is on its way; null once it is there. */
  readonly searching: string | null;
}

/** What the menu says of a skill. Like Claude Code's `/` menu, its own description, as its author wrote it;
 *  OpenLen's own skills, whose descriptions are written for Len (in English), say it in the person's language
 *  (`composer.skillDescriptions`, one line per skill). Their names are reserved, so a project's skill never
 *  borrows one. */
export function menuDescription(s: MenuSkill, t: { has(key: string): boolean; (key: string): string }): string {
  const key = `composer.skillDescriptions.${s.name}`;
  return s.scope === "bundled" && t.has(key) ? t(key) : s.description;
}

/** The `/word` being typed at the cursor: a `/` at the start or after a space, and what follows. */
export function slashInProgress(text: string, cursor: number): { from: number; query: string } | null {
  const before = text.slice(0, cursor);
  const m = /(^|\s)\/([a-z0-9-]*)$/.exec(before);
  if (!m) return null;
  return { from: before.length - m[2]!.length - 1, query: m[2]! };
}

/** The command being typed: the whole message, up to the cursor, is `/` and a name as its agent wrote it (`plugin:do_it`). */
export function commandInProgress(text: string, cursor: number): { from: number; query: string } | null {
  const m = /^\/([^\s/]*)$/.exec(text.slice(0, cursor));
  return m ? { from: 0, query: m[1]! } : null;
}

/** First those that begin with it, then those that have it further on (`superpowers:brainstorming`). */
export function commandOptions(query: string, commands: readonly MenuSkill[]): MenuSkill[] {
  const q = query.toLowerCase();
  const at = (s: MenuSkill) => s.name.toLowerCase().indexOf(q);
  return [...commands.filter((s) => at(s) === 0), ...commands.filter((s) => at(s) > 0)];
}

export function skillOptions(query: string, skills: readonly MenuSkill[]): MenuSkill[] {
  return skills.filter((s) => s.name.startsWith(query));
}

export function useSkillSlash(text: string, setText: (t: string) => void, ref: RefObject<HTMLTextAreaElement | null>, skills: readonly MenuSkill[], agent?: AgentCommands) {
  const t = useTranslations("panelsChat");
  const [cursor, setCursor] = useState(0);
  const [chosen, setChosen] = useState(0);
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const toPlace = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (toPlace.current === null || !ref.current) return;
    ref.current.focus();
    ref.current.setSelectionRange(toPlace.current, toPlace.current);
    toPlace.current = null;
  });
  const searching = skills.length === 0 ? agent?.searching ?? null : null;
  const typing = skills.length > 0 || searching ? (agent ? commandInProgress : slashInProgress)(text, cursor) : null;
  const open = typing !== null && typing.from !== closedAt;
  const options = open ? (agent ? commandOptions : skillOptions)(typing.query, skills) : [];
  useEffect(() => setChosen(0), [typing?.query]);
  // Like Claude Code's `/` menu, the visible window follows the chosen skill: the list scrolls just enough
  // to keep it in view (only the list, never the chat around it).
  const listRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    const item = list?.children[chosen] as HTMLElement | undefined;
    if (!list || !item) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [chosen, open, options.length]);
  useEffect(() => {
    if (typing === null) setClosedAt(null);
  }, [typing]);
  const pick = (skill: MenuSkill) => {
    if (!typing) return;
    const inserted = `${skill.insert ?? `/${skill.name}`} `;
    const next = text.slice(0, typing.from) + inserted + text.slice(cursor);
    toPlace.current = typing.from + inserted.length;
    setText(next);
    setCursor(typing.from + inserted.length);
  };
  /** `true` if the key was the menu's (nothing else should happen with it). */
  const tecla = (e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false;
    if (e.key === "Escape") {
      e.preventDefault();
      setClosedAt(typing.from);
      return true;
    }
    if (options.length === 0) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setChosen((i) => (i + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      const option = options[chosen]!;
      // Written whole, there is nothing left to pick: Enter sends it.
      if (agent && e.key === "Enter" && !option.insert && option.name === typing.query) return false;
      e.preventDefault();
      pick(option);
      return true;
    }
    return false;
  };
  const menu: ReactNode = !open ? null : options.length === 0 ? (
    agent && !searching ? null : <span role={searching ? "status" : undefined} className="nc-pop mt-1 block !px-3 !py-2.5 text-[13.5px] fg-muted">{searching ?? t("composer.noSkills")}</span>
  ) : (
    <span ref={listRef} role="listbox" aria-label={agent?.label ?? t("composer.skills")} className="nc-pop relative mt-1 block max-h-64 overflow-y-auto nice-scroll">
      {options.map((o, i) => (
        <button
          key={o.name}
          type="button"
          role="option"
          aria-selected={i === chosen}
          onMouseDown={(e) => {
            e.preventDefault();
            pick(o);
          }}
          className={`nc-pop-row ${i === chosen ? "bg-[color:var(--nc-soft)]" : ""}`}
        >
          <span className="shrink-0 font-medium">/{o.name}</span>
          <span className="min-w-0 truncate fg-muted">{menuDescription(o, t)}</span>
        </button>
      ))}
    </span>
  );
  return { onSeleccion: (e: { currentTarget: HTMLTextAreaElement }) => setCursor(e.currentTarget.selectionStart ?? 0), tecla, menu };
}
