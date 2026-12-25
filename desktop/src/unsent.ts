/** The chats whose first message hasn't gone out: making the copy may take a while, and it may not be possible. Nothing of
    them is written down, so while the window is open they are kept here. */
export function createUnsent(changed: () => void) {
  const chats = new Map<string, { readonly title: string; readonly active: number }>();
  const drop = (id: string) => { if (chats.delete(id)) changed(); };
  return {
    add(id: string, text: string) {
      chats.set(id, { title: text.trim().split("\n")[0]!.slice(0, 80) || "…", active: Date.now() });
      changed();
    },
    has: (id: string) => chats.has(id),
    rename(id: string, title: string) {
      const chat = chats.get(id);
      if (chat && title.trim()) chats.set(id, { ...chat, title: title.trim() });
    },
    drop,
    forget: (id: string) => void chats.delete(id),
    /** With those that are written down. */
    with<T extends { readonly id: string }>(list: readonly T[]) {
      const mine = [...chats].filter(([id]) => !list.some((c) => c.id === id));
      return [...mine.map(([id, { title, active }]) => ({ id, title, lastActiveAt: new Date(active).toISOString(), unsent: true as const })).reverse(), ...list];
    },
  };
}
