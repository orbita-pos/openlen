"use client";

// THE BOX'S «/» AND «@» WITH A LOCAL AGENT: the same menus as Len's, filled by the host with that agent's own commands
// and with the files of the chat's folder. Each list is asked for when the person begins to type it.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";

import type { MentionIndex } from "./mention-menu";
import type { LocalMenus } from "./runtime/types";
import type { AgentCommands, MenuSkill } from "./skill-menu";

const NO_COMMANDS: readonly MenuSkill[] = [];
const NO_FILES: readonly string[] = [];
const deaf = () => () => {};

export function useLocalMenus(menus: LocalMenus | undefined, chat: string | null, draft: string): { readonly commands: readonly MenuSkill[]; readonly agent: AgentCommands; readonly index: MentionIndex } | null {
  const listen = useCallback((listener: () => void) => menus?.listen(listener) ?? deaf(), [menus]);
  const commands = useSyncExternalStore(listen, () => (chat && menus?.commands(chat)) || NO_COMMANDS);
  const searching = useSyncExternalStore(listen, () => (chat !== null && menus?.searching(chat)) || false);
  const files = useSyncExternalStore(listen, () => (chat && menus?.files(chat)) || NO_FILES);
  const slash = /^\/[^\s/]*$/.test(draft);
  // One more is another search: the files may have changed since the last.
  const ats = draft.match(/(^|\s)@/g)?.length ?? 0;
  useEffect(() => {
    if (slash && chat) menus?.askCommands(chat);
  }, [slash, chat, menus]);
  useEffect(() => {
    if (ats > 0 && chat) menus?.askFiles(chat);
  }, [ats, chat, menus]);
  const agent = useMemo(() => menus && { label: menus.words.commands, searching: searching ? menus.words.searching : null }, [menus, searching]);
  const index = useMemo<MentionIndex>(() => ({ entries: [], files, shallow: true }), [files]);
  return agent ? { commands, agent, index } : null;
}
