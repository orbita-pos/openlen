// A chat that goes on from another starts with copies of its finished rows, in order, so the provider's cached prefix
// carries over. `before`: only those before that one.
import { and, asc, eq, ne, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { copiedRowId, newCopyMark } from "@/lib/projects/copied-row";
import { ESTADO_EN_CURSO } from "@/lib/projects/stored-turn";

/** When the last of them was written; null if there was none. */
export async function copyRows(p: { readonly projectId: string; readonly from: string; readonly to: string; readonly before?: string }): Promise<Date | null> {
  const t = schema.projectChatMessages;
  const rows = await db
    .select()
    .from(t)
    .where(
      and(
        eq(t.projectId, p.projectId),
        eq(t.conversation, p.from),
        ne(t.status, ESTADO_EN_CURSO),
        p.before
          ? sql`(${t.createdAt}, ${t.id}) < (select c."createdAt", c."id" from "projectChatMessages" c where c."id" = ${p.before} and c."projectId" = ${p.projectId} and c."conversation" = ${p.from})`
          : undefined,
      ),
    )
    .orderBy(asc(t.createdAt), asc(t.id));
  if (rows.length === 0) return null;
  const mark = newCopyMark();
  await db.insert(t).values(
    rows.map((row) => ({
      id: copiedRowId(mark, row.id),
      projectId: row.projectId,
      conversation: p.to,
      tipo: row.tipo,
      menciones: row.menciones,
      userText: row.userText,
      attachedImage: row.attachedImage,
      attachedFiles: row.attachedFiles,
      autorId: row.autorId,
      origen: row.origen,
      assistantReasoning: row.assistantReasoning,
      actions: row.actions,
      noDocChange: row.noDocChange,
      toolResults: row.toolResults,
      transcript: row.transcript,
      compaction: row.compaction,
      page: row.page,
      status: row.status,
      endReason: row.endReason,
      centicredits: row.centicredits,
      durationMs: row.durationMs,
      createdAt: row.createdAt,
    })),
  );
  return rows[rows.length - 1]!.createdAt;
}
