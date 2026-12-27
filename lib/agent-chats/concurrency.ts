// TWO CHATS OF ONE PAGE AT ONCE (spec local 2026-11-28-varios-chats-como-claude-code, «Dos chats a la vez»). They run
// at the same time, with no lock; the model is only told, and Edit's read guard keeps them from overwriting each other — a guard
// Len already has (lib/agent/ficheros/edit.ts). This is that note, for the turn a person starts.

/** The line for the person's message while another chat of the page works; nothing otherwise. */
export function otherChatWorkingLine(working: boolean): string {
  if (!working) return "";
  return "\n\n<system-reminder>\nAnother chat of this page is working right now and may change files while you work. Read a file again before you change it.\n</system-reminder>";
}
