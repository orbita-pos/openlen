/** Without accents or capitals: what a search compares. */
export const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The chats whose title says it; all of them while nothing is searched. */
export function chatsNamed<T extends { readonly title: string }>(chats: readonly T[], search: string, untitled = ""): readonly T[] {
  const wanted = plain(search.trim());
  return wanted ? chats.filter((c) => plain(c.title || untitled).includes(wanted)) : chats;
}
