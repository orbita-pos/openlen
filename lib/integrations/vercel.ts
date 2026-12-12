import type { ExportFile } from "./deploy-plan";
import { ProviderError } from "./oauth";

// ─────────────────────────────────────────────────────────────────────────────
// Vercel deploy driver — POST the project's files (UTF-8 text or base64 binary)
// inline to the Deployments API (`v13/deployments`) and return the live URL.
// Plain fetch, no SDK.
//
// Two modes:
//   - "static" (Carril 1 HTML, Carril 2 compiled React+TS, Carril 3A /dist):
//     passes `projectSettings: { framework: null }` so Vercel serves the files
//     as an instant static snapshot (~2s) without running a remote build.
//   - "source" (Carril 3B Python FastAPI/Flask, Go /api, Next.js, SSR):
//     omits `framework: null` so Vercel auto-detects the runtime/framework and
//     builds + hosts the backend/SSR app in the user's own Vercel account.
// ─────────────────────────────────────────────────────────────────────────────

export interface VercelDeployResult {
  liveUrl: string;
  remoteName: string;
  mode: "static" | "source";
  inspectorUrl?: string;
}

export async function deployToVercel(
  token: string,
  teamId: string | null,
  name: string,
  files: readonly ExportFile[],
  options: { readonly mode?: "static" | "source" } = {},
): Promise<VercelDeployResult> {
  const mode = options.mode ?? "static";
  const url = new URL("https://api.vercel.com/v13/deployments");
  if (teamId) url.searchParams.set("teamId", teamId);
  url.searchParams.set("forceNew", "1");

  const payload: Record<string, unknown> = {
    name,
    files: files.map((f) => ({
      file: f.path,
      data: f.data,
      encoding: f.encoding,
    })),
    target: "production",
  };
  if (mode === "static") {
    payload.projectSettings = { framework: null };
  }

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    url?: string;
    alias?: string[];
    inspectorUrl?: string;
    error?: { message?: string };
  };
  if (!res.ok || !data.url) {
    throw new ProviderError(
      "vercel",
      data.error?.message || `Vercel deploy failed (${res.status}).`,
      res.status === 401 ? 401 : 502,
    );
  }

  // Prefer the stable production alias (name.vercel.app) when present; fall
  // back to the immutable per-deployment host.
  const host = (data.alias && data.alias[0]) || data.url;
  return {
    liveUrl: `https://${host}`,
    remoteName: name,
    mode,
    ...(typeof data.inspectorUrl === "string" && data.inspectorUrl
      ? { inspectorUrl: data.inspectorUrl }
      : {}),
  };
}
