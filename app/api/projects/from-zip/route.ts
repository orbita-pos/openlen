import { auth } from "@/auth";
import { atMost } from "@/lib/ingestion/body-cap";
import { topeDeIngestion } from "@/lib/ingestion/tope";
import { MAX_IMPORT_ZIP_BYTES } from "@/lib/projects/import-filter";
import {
  createProjectFromImportedArchive,
  extractZipArchive,
} from "@/lib/projects/import-project";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/projects/from-zip
// multipart/form-data: `file` (.zip, <= 50 MB), optional `title`, optional `rootDir`.
// Validates, filters caches/secrets, redacts literal secrets in source code,
// classifies the project lane (Carril 1/2/3), and creates the unified project.

export async function POST(req: Request): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return json({ error: "unauthorized" }, 401);

  const limite = await topeDeIngestion(session.user.id);
  if (limite) return limite;

  const tooLarge = () =>
    json(
      {
        error: "zip_too_large",
        message: `ZIP exceeds the ${Math.round(MAX_IMPORT_ZIP_BYTES / (1024 * 1024))} MB upload limit.`,
      },
      413,
    );
  const sent = atMost(req, MAX_IMPORT_ZIP_BYTES + 1_000_000);
  let form: FormData;
  try {
    form = await sent.body.formData();
  } catch {
    if (sent.over()) return tooLarge();
    return json({ error: "invalid_body", message: "Expected multipart/form-data with a ZIP file." }, 400);
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return json({ error: "invalid_body", message: "A .zip file is required." }, 400);
  }
  if (file.size === 0) {
    return json({ error: "empty_archive", message: "The uploaded ZIP file is empty." }, 400);
  }
  if (file.size > MAX_IMPORT_ZIP_BYTES) return tooLarge();

  const rawTitle = form.get("title");
  const rawRootDir = form.get("rootDir");
  const fallbackName = file.name.replace(/\.zip$/i, "").trim();
  const title =
    typeof rawTitle === "string" && rawTitle.trim()
      ? rawTitle.trim().slice(0, 120)
      : fallbackName || undefined;
  const rootDir = typeof rawRootDir === "string" ? rawRootDir.trim() : undefined;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extracted = await extractZipArchive(bytes, { rootDir });
  if (!extracted.ok) {
    const status = extracted.error === "zip_too_large" || extracted.error === "too_large" ? 413 : 400;
    return json({ error: extracted.error, message: extracted.message }, status);
  }

  const created = await createProjectFromImportedArchive({
    userId: session.user.id,
    title,
    source: "zip",
    archive: extracted.archive,
  });
  if (!created.ok) {
    return json({ error: created.error, message: created.message }, 500);
  }

  return json(
    {
      projectId: created.projectId,
      title: created.title,
      lane: created.lane,
      stack: created.stack,
      fileCount: created.fileCount,
      skippedCount: created.skippedCount,
      envVarNames: created.envVarNames,
      secretFilesExcluded: created.secretFilesExcluded,
      redactedSecrets: created.redactedSecrets,
      unlinkedDocuments: created.unlinkedDocuments,
    },
    200,
  );
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
