import type { DesktopText } from "./text";

/** `openlen.rs`'s Draft: the project and how its draft is, as its tools said. */
export interface Draft {
  readonly id: string;
  readonly title: string | null;
  readonly editor: string | null;
  readonly state: "open" | "saving" | "saved" | "looking" | "seen" | "conflict" | "readOnly" | "unknown" | "approval" | "published";
  readonly capture: string | null;
  readonly note: string | null;
  readonly link: string | null;
}

/** `openlen.rs`'s About: what a permission is for. */
export interface About {
  readonly tool: string;
  readonly title: string | null;
  readonly path: string | null;
  readonly before: string | null;
  readonly after: string | null;
  readonly other: boolean;
}

export type LinkState = "none" | "signIn" | "waiting";
export type OpenLenWords = DesktopText["own"]["openlen"];

const nameOf = (words: OpenLenWords, tool: string) => (Object.hasOwn(words.steps, tool) ? words.steps[tool as keyof OpenLenWords["steps"]] : null);

const OWN = /start_chat|message_chat|list_chats|read_chat|upload_to_openlen|present|navigate|read_page|computer|form_input|javascript_tool|read_console_messages|read_network_requests|resize_window/;

/** One of OpenLen's steps in the reader's words; anybody else's, as it came. */
export function sayStep(words: OpenLenWords, label: string): string {
  const tool = /^openlen: (\w+)$/.exec(label)?.[1];
  if (tool) return nameOf(words, tool) || label;
  // The app's own: each agent writes its name in its way.
  const own = label.includes("len_desktop") && OWN.exec(label)?.[0];
  return own ? words.own[own as keyof typeof words.own] : label;
}

export function sayAbout(words: OpenLenWords, { tool, title, path, before, after, other }: About) {
  const where = [title && `«${title}»`, path].filter(Boolean).join(" · ");
  const change = [before !== null && `${words.was}:\n${before}`, after !== null && (before === null ? after : `${words.becomes}:\n${after}`)];
  return {
    title: [nameOf(words, tool) ?? tool, where].filter(Boolean).join(": ") + (other ? `\n${words.other}` : ""),
    detail: change.filter(Boolean).join("\n\n") || null,
  };
}
