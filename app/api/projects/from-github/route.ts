import { auth } from "@/auth";
import { topeDeIngestion } from "@/lib/ingestion/tope";
import {
  GITHUB_API,
  githubAppConfigured,
  githubRepoOf,
  tokenForRepoUrl,
} from "@/lib/integrations/github-app";
import { installationsOf } from "@/lib/integrations/github-app-store";
import { MAX_IMPORT_ZIP_BYTES } from "@/lib/projects/import-filter";
import {
  createProjectFromImportedArchive,
  extractZipArchive,
} from "@/lib/projects/import-project";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/projects/from-github
// Body: { url: string, branch?: string, rootDir?: string, title?: string }
// Strictly validates `https://github.com/<owner>/<repo>` (no arbitrary URLs / SSRF),
// fetches the repo zipball (using the owner's GitHub App installation token when
// connected for private repos, or unauthenticated for public repos), sanitizes
// caches & secrets, and creates a unified OpenLen project.

interface FromGitHubBody {
  url?: string;
  branch?: string;
  rootDir?: string;
  title?: string;
}

const BRANCH_RE = /^[A-Za-z0-9._/-]{1,120}$/;

function normalizeGitHubUrl(raw: string): string {
  const trimmed = raw.trim();
  // Allow shorthand `owner/repo` as well as full `https://github.com/owner/repo`
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) {
    return `https://github.com/${trimmed}`;
  }
  return trimmed;
}

async function readResponseWithLimit(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const contentLen = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLen) && contentLen > maxBytes) return null;

  if (!res.body) {
    const arr = new Uint8Array(await res.arrayBuffer());
    return arr.byteLength <= maxBytes ? arr : null;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function POST(req: Request): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return json({ error: "unauthorized" }, 401);

  const limite = await topeDeIngestion(session.user.id);
  if (limite) return limite;

  const body = (await req.json().catch(() => null)) as FromGitHubBody | null;
  const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
  if (!rawUrl) {
    return json({ error: "invalid_url", message: "A GitHub repository URL is required." }, 400);
  }

  const normalizedUrl = normalizeGitHubUrl(rawUrl);
  const parsed = githubRepoOf(normalizedUrl);
  if (!parsed) {
    return json(
      {
        error: "invalid_url",
        message: "Use a valid GitHub repository URL (e.g. https://github.com/owner/repo).",
      },
      400,
    );
  }

  const rawBranch = typeof body?.branch === "string" ? body.branch.trim() : "";
  if (rawBranch && (!BRANCH_RE.test(rawBranch) || rawBranch.includes(".."))) {
    return json({ error: "invalid_branch", message: "Invalid branch name." }, 400);
  }

  const canonicalUrl = `https://github.com/${parsed.owner}/${parsed.repo}`;

  // Try per-repo GitHub App installation token first (enables private repos securely).
  let token: string | null = null;
  if (githubAppConfigured()) {
    try {
      const installs = await installationsOf(session.user.id);
      if (installs.length > 0) {
        token = await tokenForRepoUrl(installs, canonicalUrl);
      }
    } catch {
      token = null;
    }
  }

  const zipEndpoint = rawBranch
    ? `${GITHUB_API}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/zipball/${encodeURIComponent(rawBranch)}`
    : `${GITHUB_API}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/zipball`;

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "OpenLen-Import",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  let ghRes: Response;
  try {
    ghRes = await fetch(zipEndpoint, { headers, redirect: "follow" });
  } catch {
    return json({ error: "github_fetch_failed", message: "Could not reach GitHub. Try again." }, 502);
  }

  if (ghRes.status === 404 || ghRes.status === 401 || ghRes.status === 403) {
    return json(
      {
        error: "repo_not_found",
        message: token
          ? `Could not access ${parsed.owner}/${parsed.repo}${rawBranch ? ` (branch ${rawBranch})` : ""}. Check the repository name, branch, and GitHub App permissions.`
          : `Could not access ${parsed.owner}/${parsed.repo}. If it is a private repository, connect GitHub first.`,
      },
      404,
    );
  }
  if (!ghRes.ok) {
    return json(
      { error: "github_fetch_failed", message: `GitHub returned HTTP ${ghRes.status}.` },
      502,
    );
  }

  const zipBytes = await readResponseWithLimit(ghRes, MAX_IMPORT_ZIP_BYTES);
  if (!zipBytes) {
    return json(
      {
        error: "zip_too_large",
        message: `Repository archive exceeds the ${Math.round(MAX_IMPORT_ZIP_BYTES / (1024 * 1024))} MB import limit.`,
      },
      413,
    );
  }

  const rootDir = typeof body?.rootDir === "string" ? body.rootDir.trim() : undefined;
  const extracted = await extractZipArchive(zipBytes, { rootDir });
  if (!extracted.ok) {
    const status = extracted.error === "zip_too_large" || extracted.error === "too_large" ? 413 : 400;
    return json({ error: extracted.error, message: extracted.message }, status);
  }

  const title =
    typeof body?.title === "string" && body.title.trim()
      ? body.title.trim().slice(0, 120)
      : parsed.repo;

  const created = await createProjectFromImportedArchive({
    userId: session.user.id,
    title,
    source: "github",
    githubOriginUrl: canonicalUrl,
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
