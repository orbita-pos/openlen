// TWO CHATS OF ONE PAGE AT ONCE (spec local 2026-11-28-varios-chats-como-claude-code, «Dos chats a la vez»). Read in
// Claude Code's binary: two sessions in one folder run at the same time, with no lock; the model is only told
// («another write-capable agent is already running in this same working directory, and parallel agents sharing a
// checkout can overwrite each other's work»), and Edit's read guard keeps them from overwriting each other — a guard
// Len already has (lib/agent/ficheros/edit.ts). This is that note, for the turn a person starts.

/** The line for the person's message while another chat of the page works; nothing otherwise. */
export function otherChatWorkingLine(working: boolean): string {
  if (!working) return "";
  return "\n\n<system-reminder>\nAnother chat of this page is working right now and may change files while you work. Read a file again before you change it.\n</system-reminder>";
}
