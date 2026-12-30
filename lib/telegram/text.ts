// WHAT THE ASSISTANT SAYS, AS TELEGRAM SHOWS IT: plain text, in pieces of at most 4096 characters. The split is the one
// of Claude Code's Telegram channel (`chunk`, its "newline" mode).

export const MAX_MESSAGE = 4096;

export function splitMessage(text: string, limit = MAX_MESSAGE): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const para = rest.lastIndexOf("\n\n", limit);
    const line = rest.lastIndexOf("\n", limit);
    const space = rest.lastIndexOf(" ", limit);
    let cut = para > limit / 2 ? para : line > limit / 2 ? line : space > 0 ? space : limit;
    // Never through the middle of an emoji.
    if (/[\uD800-\uDBFF]/.test(rest[cut - 1] ?? "")) cut -= 1;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/** The Markdown the model wrote anyway, without its marks. Code blocks stay as they are. */
export function plainText(markdown: string): string {
  return markdown
    .split(/(```[\s\S]*?```)/)
    .map((part, i) =>
      i % 2 === 1
        ? part.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "")
        : part
            .replace(/^#{1,6}\s+/gm, "")
            .replace(/\*\*([^*\n]+)\*\*/g, "$1")
            .replace(/!?\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, url: string) => (label === url ? url : `${label}: ${url}`))
            .replace(/`([^`\n]+)`/g, "$1"),
    )
    .join("")
    .trim();
}
