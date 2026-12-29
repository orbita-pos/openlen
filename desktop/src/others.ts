import type { AppAsk, ChatsAsk } from "./claude-runtime";
import type { DesktopText } from "./text";

/** Each agent, and who reads what it is given. */
const WHO: Readonly<Record<ChatsAsk["of"], readonly [name: string, maker: string]>> = {
  claude: ["Claude", "Anthropic"],
  codex: ["ChatGPT", "OpenAI"],
  gemini: ["Gemini", "Google"],
  opencode: ["OpenCode", "OpenCode"],
  len: ["Len", "OpenLen"],
};

/** `by`, whose words `own` is in, wants to see the person's chats with another agent, or with another account. */
export function askForChats(own: DesktopText["own"], by: ChatsAsk["of"], { of, same }: ChatsAsk): AppAsk {
  const { wants, why, wantsSame, whySame, allow } = own.others;
  return {
    title: same ? wantsSame : wants.replace("{with}", () => WHO[of][0]),
    detail: same ? whySame : why.replace("{maker}", () => WHO[by][1]),
    options: { yes: allow, no: own.browser.refuse },
  };
}
