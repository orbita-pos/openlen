import type { ExportFile } from "./deploy-plan";
import { ProviderError } from "./oauth";

// ─────────────────────────────────────────────────────────────────────────────
// GitHub deploy driver — push the project's files (UTF-8 text or base64 binary)
// to a repository in the connected user's account. Plain fetch, zero extra deps.
//
// Two modes:
//   - enablePages: true  ("static" — Carril 1, Carril 2, Carril 3A /dist):
//     pushes the static site in a single atomic commit, removes deleted
//     `<slug>/index.html` site pages, and enables GitHub Pages.
//   - enablePages: false ("code-repo" — Carril 3B/3C Python/Rust/Go/SSR/CLI):
//     pushes all source files in a single atomic commit without enabling GitHub
//     Pages, returning the repository URL (`https://github.com/<owner>/<name>`).
// ─────────────────────────────────────────────────────────────────────────────

const API = "https://api.github.com";
const API_VERSION = "2022-11-28";

function ghHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": "OpenLen-Deploy",
  };
}

async function ghBody(res: Response): Promise<Record<string, unknown>> {
  try {
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function fail(res: Response, body: Record<string, unknown>, fallback: string): never {
  const msg = typeof body.message === "string" ? body.message : fallback;
  throw new ProviderError("github", msg, res.status === 401 ? 401 : 502);
}

function toBase64(file: ExportFile): string {
  return file.encoding === "base64"
    ? file.data
    : Buffer.from(file.data, "utf8").toString("base64");
}

function encodeContentsPath(relPath: string): string {
  return relPath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export interface GitHubDeployResult {
  liveUrl: string;
  remoteName: string;
  owner: string;
  mode: "static" | "code-repo";
}

async function commitSequentialViaContentsApi(
  token: string,
  owner: string,
  name: string,
  files: readonly ExportFile[],
): Promise<void> {
  for (const f of files) {
    const encodedPath = encodeContentsPath(f.path);
    let sha: string | undefined;
    const getRes = await fetch(
      `${API}/repos/${owner}/${name}/contents/${encodedPath}`,
      { headers: ghHeaders(token) },
    );
    if (getRes.ok) {
      const existing = await ghBody(getRes);
      if (typeof existing.sha === "string") sha = existing.sha;
    }
    const putRes = await fetch(
      `${API}/repos/${owner}/${name}/contents/${encodedPath}`,
      {
        method: "PUT",
        headers: { ...ghHeaders(token), "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "Deploy from OpenLen",
          content: toBase64(f),
          ...(sha ? { sha } : {}),
        }),
      },
    );
    if (!putRes.ok) {
      fail(putRes, await ghBody(putRes), `Could not commit ${f.path}.`);
    }
  }
}

async function commitAtomicViaGitDataApi(
  token: string,
  owner: string,
  name: string,
  branch: string,
  files: readonly ExportFile[],
  cleanDeletedSitePages: boolean,
): Promise<boolean> {
  // 1. Resolve current branch head commit & tree. Empty repos return 404/409 → caller falls back.
  const refRes = await fetch(
    `${API}/repos/${owner}/${name}/git/ref/heads/${encodeURIComponent(branch)}`,
    { headers: ghHeaders(token) },
  );
  if (!refRes.ok) return false;
  const refBody = await ghBody(refRes);
  const refObj = refBody.object as { sha?: unknown } | undefined;
  const headCommitSha = typeof refObj?.sha === "string" ? refObj.sha : "";
  if (!headCommitSha) return false;

  const commitRes = await fetch(
    `${API}/repos/${owner}/${name}/git/commits/${headCommitSha}`,
    { headers: ghHeaders(token) },
  );
  if (!commitRes.ok) return false;
  const commitBody = await ghBody(commitRes);
  const treeObj = commitBody.tree as { sha?: unknown } | undefined;
  const baseTreeSha = typeof treeObj?.sha === "string" ? treeObj.sha : "";
  if (!baseTreeSha) return false;

  // 2. Create blobs (in small concurrent batches to keep latency low without tripping secondary limits).
  const treeEntries: Array<{
    path: string;
    mode: "100644";
    type: "blob";
    sha: string | null;
  }> = [];

  const BATCH = 6;
  for (let i = 0; i < files.length; i += BATCH) {
    const slice = files.slice(i, i + BATCH);
    const created = await Promise.all(
      slice.map(async (f) => {
        const blobRes = await fetch(`${API}/repos/${owner}/${name}/git/blobs`, {
          method: "POST",
          headers: { ...ghHeaders(token), "Content-Type": "application/json" },
          body: JSON.stringify({
            content: toBase64(f),
            encoding: "base64",
          }),
        });
        const blobBody = await ghBody(blobRes);
        if (!blobRes.ok || typeof blobBody.sha !== "string") {
          fail(blobRes, blobBody, `Could not upload ${f.path}.`);
        }
        return {
          path: f.path,
          mode: "100644" as const,
          type: "blob" as const,
          sha: blobBody.sha,
        };
      }),
    );
    treeEntries.push(...created);
  }

  // 3. Soft-delete stale `<slug>/index.html` site pages from previous static deploys in the same atomic commit.
  if (cleanDeletedSitePages) {
    try {
      const keep = new Set(files.map((f) => f.path));
      const existingTreeRes = await fetch(
        `${API}/repos/${owner}/${name}/git/trees/${baseTreeSha}?recursive=1`,
        { headers: ghHeaders(token) },
      );
      if (existingTreeRes.ok) {
        const existingTree = await ghBody(existingTreeRes);
        const existingEntries = Array.isArray(existingTree.tree) ? existingTree.tree : [];
        for (const raw of existingEntries) {
          const entry = raw as { path?: unknown };
          const p = typeof entry.path === "string" ? entry.path : "";
          if (!p || keep.has(p)) continue;
          if (!/^[a-z0-9][a-z0-9-]*\/index\.html$/.test(p)) continue;
          treeEntries.push({ path: p, mode: "100644", type: "blob", sha: null });
        }
      }
    } catch {
      /* soft */
    }
  }

  // 4. Create the new tree, commit, and fast-forward the branch ref.
  const newTreeRes = await fetch(`${API}/repos/${owner}/${name}/git/trees`, {
    method: "POST",
    headers: { ...ghHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeEntries,
    }),
  });
  const newTreeBody = await ghBody(newTreeRes);
  if (!newTreeRes.ok || typeof newTreeBody.sha !== "string") {
    fail(newTreeRes, newTreeBody, "Could not build Git tree.");
  }

  const newCommitRes = await fetch(`${API}/repos/${owner}/${name}/git/commits`, {
    method: "POST",
    headers: { ...ghHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({
      message: "Deploy from OpenLen",
      tree: newTreeBody.sha,
      parents: [headCommitSha],
    }),
  });
  const newCommitBody = await ghBody(newCommitRes);
  if (!newCommitRes.ok || typeof newCommitBody.sha !== "string") {
    fail(newCommitRes, newCommitBody, "Could not create commit.");
  }

  const updateRefRes = await fetch(
    `${API}/repos/${owner}/${name}/git/refs/heads/${encodeURIComponent(branch)}`,
    {
      method: "PATCH",
      headers: { ...ghHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify({ sha: newCommitBody.sha, force: false }),
    },
  );
  if (!updateRefRes.ok) {
    fail(updateRefRes, await ghBody(updateRefRes), "Could not update repository branch.");
  }
  return true;
}

export async function deployToGitHub(
  token: string,
  name: string,
  files: readonly ExportFile[],
  options: { readonly enablePages?: boolean } = {},
): Promise<GitHubDeployResult> {
  const enablePages = options.enablePages ?? true;

  // 1. Resolve the owner login.
  const userRes = await fetch(`${API}/user`, { headers: ghHeaders(token) });
  const user = await ghBody(userRes);
  if (!userRes.ok) fail(userRes, user, "Could not read your GitHub account.");
  const owner = typeof user.login === "string" ? user.login : "";
  if (!owner) throw new ProviderError("github", "GitHub account has no login.", 502);

  // 2. Create the repo. 422 = already exists ⇒ reuse it (re-deploy).
  // `auto_init: true` initializes the default branch so multi-file pushes land
  // in one atomic Git Data API commit instead of N sequential commits.
  const createRes = await fetch(`${API}/user/repos`, {
    method: "POST",
    headers: { ...ghHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      description: "Published with OpenLen",
      private: false,
      auto_init: true,
      has_issues: false,
      has_projects: false,
      has_wiki: false,
    }),
  });
  if (!createRes.ok && createRes.status !== 422) {
    fail(createRes, await ghBody(createRes), "Could not create the repository.");
  }

  // 3. Default branch.
  const repoRes = await fetch(`${API}/repos/${owner}/${name}`, { headers: ghHeaders(token) });
  const repo = await ghBody(repoRes);
  const branch = typeof repo.default_branch === "string" ? repo.default_branch : "main";

  // 4. Commit all files (atomic Git Data API when branch has a head commit; sequential fallback for empty repos).
  const committedAtomically = await commitAtomicViaGitDataApi(
    token,
    owner,
    name,
    branch,
    files,
    enablePages,
  );
  if (!committedAtomically) {
    await commitSequentialViaContentsApi(token, owner, name, files);
  }

  // 5. Code-only repository mode: return the repo URL without enabling GitHub Pages.
  if (!enablePages) {
    return {
      owner,
      remoteName: name,
      liveUrl: `https://github.com/${owner}/${name}`,
      mode: "code-repo",
    };
  }

  // 6. Enable GitHub Pages from the default branch root. 409 = already enabled.
  const pagesRes = await fetch(`${API}/repos/${owner}/${name}/pages`, {
    method: "POST",
    headers: { ...ghHeaders(token), "Content-Type": "application/json" },
    body: JSON.stringify({ source: { branch, path: "/" } }),
  });
  if (!pagesRes.ok && pagesRes.status !== 409) {
    fail(pagesRes, await ghBody(pagesRes), "Could not enable GitHub Pages.");
  }

  // A repo literally named "<owner>.github.io" is the user's root site.
  const isRootSite = name.toLowerCase() === `${owner}.github.io`.toLowerCase();
  return {
    owner,
    remoteName: name,
    liveUrl: isRootSite
      ? `https://${owner}.github.io/`
      : `https://${owner}.github.io/${name}/`,
    mode: "static",
  };
}
