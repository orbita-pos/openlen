// lib/projects/fact-sources.ts — where a fact on a page may have come from, for `factsToCheck` (lib/agent/facts-to-check.ts).
//
// What people wrote in ANY of the project's chats, the HTML they brought (pasted, uploaded, imported), and what is
// already published: that was on their card once. A template's copy and a remix's are not theirs: their phones and prices
// belong to nobody or to someone else.

import { and, desc, eq, isNotNull, like, not } from "drizzle-orm";

import { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { ownerWordsOfProject } from "@/lib/projects/chat";

export async function factSources(projectId: string): Promise<string[]> {
  const P = schema.projects;
  const V = schema.projectVersions;
  const R = schema.securityReviews;
  const [words, project, brought, published] = await Promise.all([
    ownerWordsOfProject(projectId),
    db.select({ brief: P.brief, publishedAt: P.publishedAt, publishedHtml: P.publishedHtml }).from(P).where(eq(P.id, projectId)).limit(1),
    db
      .select({ html: V.html })
      .from(V)
      .where(and(eq(V.projectId, projectId), eq(V.source, "initial"), not(like(V.label, "Remix:%")))),
    // The copy the security review keeps has every page as it was published; `publishedHtml`, only the home.
    db
      .select({ files: R.baseFiles })
      .from(R)
      .where(and(eq(R.projectId, projectId), isNotNull(R.baseFiles)))
      .orderBy(desc(R.publishedAt))
      .limit(1),
  ]);
  const row = project[0];
  const fromTemplate = row?.brief?.startsWith("Curated template:") ?? false;
  return [
    ...words,
    ...(fromTemplate ? [] : brought.map((v) => v.html)),
    ...(row?.publishedAt ? [row.publishedHtml ?? "", ...Object.values(published[0]?.files ?? {})] : []),
  ].filter((s) => s.length > 0);
}
