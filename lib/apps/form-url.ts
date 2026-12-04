// lib/apps/form-url.ts — where an app's form sends, so it reaches the owner's
// Inbox and email like a page's form does.
//
// A page's <form> is pointed at `/api/f/<sub>` when it is published
// (`wirePublishedForms`): the document is HTML and the publish pass rewrites it.
// An app's forms only exist once React renders them, so nothing can rewrite
// them; instead the app reads the endpoint from `import.meta.env`, the way any
// Vite project reads a form service's URL, and posts FormData to it. Converting
// a page with a contact form into an app used to drop the form, because the
// manual said an app's forms only reach a table (Len-vs-Opus, 04/12).
//
// Published (`production` with its subdomain): the real endpoint of that
// subdomain. Anywhere else (the canvas, Len's eyes, the terminal, a tool or a
// desktop install): `/api/f/_draft`, which answers `{ ok: true }` and keeps
// nothing — a test send from the canvas must never be a lead in the owner's
// Inbox (the same reason `wirePublishedForms` only runs when publishing).

/** The env name the app reads. Set by OpenLen, never by the owner (`PLATFORM_ENV_NAMES`). */
export const FORM_URL_ENV = "VITE_OPENLEN_FORM_URL";

/** Not a valid subdomain (`_` can't be in one), so it can never be claimed. */
export const DRAFT_FORM_SUB = "_draft";

function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://openlen.com").replace(/\/+$/, "");
}

/** `sub` only when publishing that subdomain; without it, the draft endpoint. */
export function appFormUrl(sub?: string | null): string {
  return `${siteUrl()}/api/f/${sub ? encodeURIComponent(sub) : DRAFT_FORM_SUB}`;
}
