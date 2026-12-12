import { auth } from "@/auth";
import { isProvider, providerConfigured } from "@/lib/integrations/oauth";
import {
  getConnection,
  getDeployment,
  getExportPlan,
  slugifyName,
} from "@/lib/integrations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/projects/[id]/integrations/[provider]
// Per-project deploy status: whether the user is connected, the default/last
// target name, the live URL, deploy mode (static / source / code-repo /
// unsupported-cli / build-missing), and whether the project drifted since last deploy.

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; provider: string }> },
): Promise<Response> {
  const { id, provider } = await params;
  if (!isProvider(provider)) return json({ error: "unknown_provider" }, 404);
  const session = await auth();
  if (!session?.user?.id) return json({ error: "unauthorized" }, 401);

  // getExportPlan doubles as the ownership check (returns null for a project
  // the user doesn't own) and gives us the current content sha, mode & title
  // without downloading R2 blobs.
  const plan = await getExportPlan(id, session.user.id, provider, {
    includeBlobs: false,
  });
  if (!plan) return json({ error: "not_found" }, 404);

  const [conn, dep] = await Promise.all([
    getConnection(session.user.id, provider),
    getDeployment(id, provider),
  ]);

  return json(
    {
      configured: providerConfigured(provider),
      connected: !!conn,
      accountLabel: conn?.accountLabel ?? null,
      remoteName: dep?.remoteName ?? slugifyName(plan.title),
      liveUrl: dep?.liveUrl ?? null,
      lastDeployedAt: dep?.lastDeployedAt?.toISOString() ?? null,
      hasUnpublishedChanges: dep ? dep.lastDeploySha !== plan.sha : false,
      deployMode: plan.mode,
      stack: plan.stack,
      fileCount: plan.fileCount,
      modeReason: plan.reason ?? null,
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
