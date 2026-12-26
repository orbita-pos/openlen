/**
 * WHAT OPENLEN ADDS TO A PAGE WHEN IT IS SAVED: the head tags search engines and link previews need
 * (`ensurePageMeta`) and the id of each form (`stampFormIds`). Unsaid, Len found them later and told the owner that
 * another chat had changed the page (real turns, 2026-12-24). Claude Code says it in the edit's own result when a
 * formatter touched the file after it; so does this.
 *
 * Only what is new is named, never its content: the preview image is a data: URI of several KB.
 */
const SCRIPTS = /<script\b[\s\S]*?<\/script\s*>/gi;
const HEAD_TAG = /<(meta|link)\b((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi;
const NAME = /(?:^|\s)(?:name|property|rel)\s*=\s*["']?([^"'\s>]+)/i;
const TITLE = /<title[^>]*>([\s\S]*?)<\/title>/i;
const FORM_ID = /\sdata-ol-form-id=/gi;

function headTags(html: string): string[] {
  return [...html.matchAll(HEAD_TAG)].map((m) => NAME.exec(m[2]!)?.[1]?.toLowerCase()).filter((n) => n !== undefined);
}

/** The names of what `saved` has and `sent` hadn't, in the page's order. */
export function addedOnSave(sent: string, saved: string): string[] {
  if (sent === saved) return [];
  const [before, after] = [sent.replace(SCRIPTS, ""), saved.replace(SCRIPTS, "")];
  const added: string[] = [];
  if (!TITLE.exec(before)?.[1]?.trim() && TITLE.exec(after)?.[1]?.trim()) added.push("title");
  const had = headTags(before);
  for (const name of headTags(after)) {
    const at = had.indexOf(name);
    if (at === -1) added.push(name);
    else had.splice(at, 1);
  }
  const forms = (after.match(FORM_ID)?.length ?? 0) - (before.match(FORM_ID)?.length ?? 0);
  if (forms > 0) added.push(`data-ol-form-id on ${forms} form${forms === 1 ? "" : "s"}`);
  return added;
}

/** What the model reads after its own write; empty when nothing was added. `explained`: the same answer already
 *  said who and why (a command that saves many pages). */
export function addedOnSaveNote(sent: string, saved: string, explained = false): string {
  const added = addedOnSave(sent, saved);
  if (added.length === 0) return "";
  if (explained) return ` (OpenLen added: ${added.join(", ")})`;
  return ` (note: on saving, OpenLen itself added what the page was missing for search engines, link previews or its forms: ${added.join(", ")}. It was OpenLen, not the user or another chat. An Edit elsewhere in the file needs no new Read because of it.)`;
}
