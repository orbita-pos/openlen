import type { ChatHost } from "@/components/workspace-v2/chat/chat-host";

/** The window's parts that a conversation draws: its name on the bar and the list at the side. */
export type ChatFrame = Pick<Extract<ChatHost, { kind: "local" }>, "Bar" | "Sidebar">;
