import { auth } from "@/auth";
import { isProvider } from "@/lib/integrations/oauth";
import { decryptToken } from "@/lib/integrations/crypto";
import {
  getConnection,
  getExportPlan,
  ProviderError,
  recordDeployment,
  runDeploy,
} from "@/lib/integrations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/projects/[id]/integrations/[provider]/deploy  body: { name }
// Push the project to the connected provider account across all lanes:
//   - Carril 1 HTML, Carril 2 compiled React+TS, Carril 3A static `/dist`
//   - Carril 3B backend/API/SSR (Vercel source build / GitHub code repo)
//   - Carril 3C CLI/library (GitHub code repo; clear guidance on Vercel)
//
// Status map (UI matches on these):
//   400 invalid_name       — name fails the slug regex
//   400 not_connected      — no stored connection (user must connect first)
//   400 build_missing      — Carril 3 web project has no compiled outDir/index.html yet
//   400 unsupported_cli    — CLI/library without web/API entrypoint sent to Vercel
//   400 compile_error      — Carril 2 React+TS bundle failed to compile
//   401 token_invalid      — provider rejected the token (reconnect needed)
//   404 not_found          — project doesn't exist for this user
//   413 payload_too_large  — exceeds Vercel direct upload limit (use GitHub)
//   502 provider_error     — provider API failed (message forwarded)
//   500 deploy_failed      — unexpected error

// Lowercase, hyphen-separated, no leading/trailing hyphen, 1–39 chars. Safe for
// both a GitHub repo name and a Vercel project name.
const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; provider: string }> },
): Promise<Response> {
  const { id, provider } = await params;
  if (!isProvider(provider)) return json({ error: "unknown_provider" }, 404);
  const session = await auth();
  if (!session?.user?.id) return json({ error: "unauthorized" }, 401);

  const body = (await req.json().catch(() => null)) as { name?: string } | null;
  const name = (body?.name ?? "").trim().toLowerCase();
  if (!NAME_RE.test(name)) return json({ error: "invalid_name" }, 400);

  const plan = await getExportPlan(id, session.user.id, provider, {
    includeBlobs: true,
  });
  if (!plan) return json({ error: "not_found" }, 404);

  if (plan.mode === "unsupported-cli") {
    return json({ error: "unsupported_cli", message: plan.reason }, 400);
  }
  if (plan.mode === "build-missing") {
    return json({ error: "build_missing", message: plan.reason }, 400);
  }
  if (plan.mode === "compile-error") {
    return json({ error: "compile_error", message: plan.reason }, 400);
  }
  if (plan.mode === "payload-too-large") {
    return json({ error: "payload_too_large", message: plan.reason }, 413);
  }

  const conn = await getConnection(session.user.id, provider);
  if (!conn) return json({ error: "not_connected" }, 400);

  let accessToken: string;
  try {
    accessToken = decryptToken(conn.accessToken);
  } catch {
    // Corrupt/unreadable ciphertext — treat as a broken connection.
    return json({ error: "not_connected" }, 400);
  }

  try {
    const result = await runDeploy({
      provider,
      accessToken,
      teamId: conn.teamId,
      name,
      files: plan.files,
      mode: plan.mode,
    });
    await recordDeployment({
      projectId: id,
      provider,
      remoteName: result.remoteName,
      liveUrl: result.liveUrl,
      sha: plan.sha,
    });
    return json(
      {
        ok: true,
        liveUrl: result.liveUrl,
        remoteName: result.remoteName,
        mode: result.mode,
        ...(result.inspectorUrl ? { inspectorUrl: result.inspectorUrl } : {}),
      },
      200,
    );
  } catch (err) {
    if (err instanceof ProviderError) {
      if (err.status === 401) {
        return json({ error: "token_invalid", message: err.message }, 401);
      }
      return json({ error: "provider_error", message: err.message }, 502);
    }
    // eslint-disable-next-line no-console
    console.error("[deploy] unexpected error:", err);
    return json({ error: "deploy_failed" }, 500);
  }
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
