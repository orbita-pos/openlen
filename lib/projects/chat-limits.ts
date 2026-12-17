/**
 * How much of what the person wrote a chat row keeps in `userText` (lib/projects/chat.ts). The model gets the
 * whole message (the home's box has no cap since 24/11, like Claude Code), so a longer one is also kept as the
 * transcript's `sentText` and the history rebuilds it whole (Len 3.2, G6: the next turn rebuilt it cut here and
 * the provider's cache broke at the conversation's first message).
 */
export const ROW_USER_TEXT_MAX = 4000;
