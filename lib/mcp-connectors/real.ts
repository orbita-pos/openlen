// THE REAL DEPENDENCIES OF LEN'S MCP CONNECTORS (spec local 2026-11-06-conectores-mcp): Postgres for the config, states
// and keys, the guarded fetch for the network, the official SDK for the protocol. One place, so the agent route, the
// management routes and the tests (which mock this module) agree.
import "server-only";

import { siteOrigin } from "@/lib/mcp/config";

import { openMcp } from "./client";
import { credentialNames, resolveCredentials, setCredential } from "./credentials";
import { createGuardedFetch } from "./fetch";
import type { LenFileDeps } from "./len-file";
import type { ManageDeps } from "./manage";
import { mountServer, type MountDeps } from "./mount";
import { oauthEnabled } from "./oauth/enabled";
import { dropSignIn } from "./oauth/flow";
import type { OAuthDeps } from "./oauth/provider";
import * as oauthStore from "./oauth/store";
import { deleteServerState, markNeedsAuth, markStale, readMcpConfig, readServerStates, saveServerState, writeMcpConfig } from "./store";
import type { CallDeps, TurnDeps } from "./turn";

/** What OpenLen reads of one MCP answer before it stops: generous (a list of tools, an SSE stream), never unbounded. */
export const MCP_ANSWER_MAX_BYTES = 8 * 1024 * 1024;

const guardedFetch = createGuardedFetch({ maxBytes: MCP_ANSWER_MAX_BYTES });

export function realTurnDeps(): TurnDeps {
  return {
    readConfig: readMcpConfig,
    readStates: readServerStates,
    personEmail: async (p) => {
      const { personEmail } = await import("@/lib/tools/store");
      return personEmail(p);
    },
    now: () => new Date(),
  };
}

export function realCallDeps(): CallDeps {
  // Len's model looks at the screenshots his eyes take (lib/agent/usar-pagina.ts): it takes images.
  return {
    resolveCredentials,
    open: openMcp,
    fetch: guardedFetch,
    markStale,
    markNeedsAuth,
    mount: (p, n) => mountServer(p, n, realMountDeps()),
    ...(oauthEnabled() && { oauth: realOAuthDeps() }),
    modelTakesImages: true,
  };
}

/** OAuth of the connectors (spec local 2026-11-17-oauth-de-conectores-mcp): the person's own rows, every request through
 *  the GUARDED fetch (https, no redirects, a public IP pinned — never a plain `fetch`), OpenLen's own site for the return
 *  address and the client metadata document, and the person's keys for an entry's client secret. */
export function realOAuthDeps(): OAuthDeps {
  return { store: oauthStore, fetch: guardedFetch, siteUrl: siteOrigin(), resolveCredentials, now: () => new Date() };
}

export function realMountDeps(): MountDeps {
  return {
    readConfig: readMcpConfig,
    readStates: readServerStates,
    saveState: saveServerState,
    resolveCredentials,
    open: openMcp,
    fetch: guardedFetch,
    now: () => new Date(),
    // With `OPENLEN_MCP_OAUTH=0` there are no OAuth deps at all: a server that answers 401 is `failed`, as before.
    ...(oauthEnabled() && { oauth: realOAuthDeps() }),
  };
}

/** The server names the person's installed tools use for their operations: taken in the one `mcp__` namespace. */
async function installedServerNames(personId: string): Promise<ReadonlySet<string>> {
  const { listInstallations, readReleaseMcp } = await import("@/lib/tools/store");
  const rows = (await listInstallations(personId)).filter((r) => r.enabled && !r.removedAt);
  const mcp = await Promise.all(rows.map((r) => readReleaseMcp(r.releaseSha).catch(() => null)));
  return new Set(mcp.filter((m): m is NonNullable<typeof m> => m !== null).map((m) => m.serverName));
}

export function realLenFileDeps(): LenFileDeps {
  return {
    read: readMcpConfig,
    write: writeMcpConfig,
    installedServerNames,
    credentialNames: async (p) => (await credentialNames(p)).map((c) => c.name),
    dropOAuth: (p, n, e) => dropSignIn(p, n, realOAuthDeps(), e),
  };
}

export function realManageDeps(): ManageDeps {
  return {
    read: readMcpConfig,
    write: writeMcpConfig,
    readStates: readServerStates,
    deleteState: deleteServerState,
    credentialNames,
    setCredential,
    installedServerNames,
    mount: (p, n) => mountServer(p, n, realMountDeps()),
    dropOAuth: (p, n, e) => dropSignIn(p, n, realOAuthDeps(), e),
    oauthServers: oauthStore.listConnectedServers,
    personEmail: async (p) => {
      const { personEmail } = await import("@/lib/tools/store");
      return personEmail(p);
    },
  };
}

/** Mounts these servers outside the turn that noticed them; never throws, never waited for. */
export function mountInBackground(personId: string, names: readonly string[]): void {
  if (names.length === 0) return;
  void Promise.all(
    names.map((n) =>
      mountServer(personId, n, realMountDeps()).catch((err: unknown) => {
        console.warn(`[mcp-connectors] mounting ${n} failed:`, err instanceof Error ? err.message : err);
      }),
    ),
  );
}
