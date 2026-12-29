// NOTHING REACHES A PERSON'S SOCIAL ACCOUNTS THAT THEY HAVEN'T SEEN. Claude Code asks before each of these calls; here
// Buffer's own drafts are the question: a post is saved as a draft, the person reads it in the chat, and only a later
// message of theirs can schedule or publish it. The server decides it, with no card and nothing to store.
import { BUFFER_MCP_URL } from "./directory-entries";

const isDraft = (args: Record<string, unknown>) => args.saveToDraft === true && args.mode !== "shareNow" && args.mode !== "shareNext";
const refused = (what: string): string =>
  `Not done: ${what} Save it with saveToDraft: true and without shareNow or shareNext, show the person exactly what would be posted (network, text, media, date and time with its time zone) and ask. When they say yes in their next message, call edit_post with saveToDraft: false.`;

/** One turn's calls to Buffer. */
export class DraftFirst {
  /** What the calls that wrote a post in this turn answered: a post named there hasn't been seen by the person. */
  private readonly written: string[] = [];
  /** A post was being created and the answer never came: any post could be it. */
  private lost = false;

  constructor(private readonly attended: boolean) {}

  /** Why this call can't be made now, or null. */
  refuse(tool: string, args: Record<string, unknown>): string | null {
    if (tool === "delete_post") return this.attended ? null : "Not done: nobody is here to confirm it. Tell the person which post you would delete and why.";
    if ((tool !== "create_post" && tool !== "edit_post") || isDraft(args)) return null;
    if (tool === "create_post") return refused("a new post starts as a draft.");
    if (!this.attended) return refused("nobody is here to approve it.");
    // `draftId` is Buffer's other way to name the draft a post comes from.
    const ids = [args.postId, args.draftId].filter((v): v is string => typeof v === "string" && v !== "");
    return this.lost || !ids.length || this.written.some((w) => ids.some((id) => w.includes(id))) ? refused("the person hasn't seen this version of the post.") : null;
  }

  /** What came back; without an answer, it may have been saved. */
  wrote(tool: string, args: Record<string, unknown>, answer?: unknown): void {
    // Only what was saved as a draft waits to be seen: one they approved can be tried again.
    if ((tool !== "create_post" && tool !== "edit_post") || !isDraft(args)) return;
    if (typeof args.postId === "string") this.written.push(args.postId);
    if (answer !== undefined) this.written.push(JSON.stringify(answer) ?? "");
    else if (tool === "create_post") this.lost = true;
  }
}

export const isDraftFirst = (url: string): boolean => url === BUFFER_MCP_URL;
