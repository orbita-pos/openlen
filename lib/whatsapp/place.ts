// WHAT THE ASSISTANT KNOWS WHEN A CUSTOMER WRITES: what its projects published, as in the bubble (the route of
// /api/assistant/[sub]). Its home first; without anything published there is nothing to answer with.
import "server-only";

import { pageHtmlOf, projectsOfAssistant } from "@/lib/assistants/projects";
import type { OtherSite } from "@/lib/assistants/visitor/definition";
import { canAnswer } from "@/lib/assistants/visitor/on-page";
import type { PublicTable } from "@/lib/db/schema";
import { publishedUrl } from "@/lib/publish/base-host";
import { detectPageLang } from "@/lib/site-assistant/extract-text";

export interface Place {
  readonly projectId: string;
  readonly businessName: string;
  readonly knowledge: string;
  readonly publicData: readonly PublicTable[];
  readonly otherSites: readonly OtherSite[];
  readonly site: string;
  readonly locale: string;
}

export async function placeOf(assistantId: string): Promise<Place | null> {
  const all = (await projectsOfAssistant(assistantId)).filter((p) => p.subdomain && canAnswer(p));
  const main = all[0];
  if (!main?.subdomain) return null;
  return {
    projectId: main.projectId,
    businessName: main.title?.trim() || main.subdomain,
    knowledge: main.knowledge?.trim() ?? "",
    publicData: main.publicData,
    otherSites: all.slice(1).filter((p) => p.knowledge?.trim()).map((p) => ({ name: p.title?.trim() || p.subdomain!, knowledge: p.knowledge!.trim() })),
    site: publishedUrl(main.subdomain),
    locale: detectPageLang((await pageHtmlOf(main.projectId)) ?? "") ?? "es",
  };
}
