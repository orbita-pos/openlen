import { auth } from "@/auth";
import {
  GITHUB_API,
  githubAppConfigured,
  installationToken,
} from "@/lib/integrations/github-app";
import { installationsOf } from "@/lib/integrations/github-app-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/projects/from-github/repos
// Lists repositories accessible via the user's connected GitHub App installations
// (including private repos chosen during installation) so the import panel offers
// one-click selection.

interface RepoItem {
  readonly fullName: string;
  readonly owner: string;
  readonly name: string;
  readonly defaultBranch: string;
  readonly private: boolean;
  readonly description: string | null;
}

export async function GET(): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return json({ error: "unauthorized" }, 401);

  const configured = githubAppConfigured();
  if (!configured) {
    return json({ configured: false, connected: false, repos: [] }, 200);
  }

  const installations = await installationsOf(session.user.id);
  if (installations.length === 0) {
    return json({ configured: true, connected: false, repos: [] }, 200);
  }

  const repos: RepoItem[] = [];
  const seen = new Set<string>();

  for (const inst of installations) {
    const token = await installationToken(inst.installationId).catch(() => null);
    if (!token) continue;
    try {
      const res = await fetch(`${GITHUB_API}/installation/repositories?per_page=50`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "OpenLen-Import",
        },
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        repositories?: Array<{
          full_name?: string;
          name?: string;
          owner?: { login?: string };
          default_branch?: string;
          private?: boolean;
          description?: string | null;
        }>;
      };
      for (const r of data.repositories ?? []) {
        const fullName = r.full_name ?? "";
        const owner = r.owner?.login ?? "";
        const name = r.name ?? "";
        if (!fullName || !owner || !name || seen.has(fullName)) continue;
        seen.add(fullName);
        repos.push({
          fullName,
          owner,
          name,
          defaultBranch: r.default_branch || "main",
          private: Boolean(r.private),
          description: typeof r.description === "string" ? r.description : null,
        });
      }
    } catch {
      /* best effort per installation */
    }
  }

  return json({ configured: true, connected: true, repos }, 200);
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
