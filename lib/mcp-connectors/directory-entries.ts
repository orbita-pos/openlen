// THE DIRECTORY'S ENTRIES (spec local 2026-11-17-oauth-de-conectores-mcp, §6): the curated list itself, on its own so the
// OAuth client choice (oauth/clients.ts) can read it without importing the flow that imports the client choice. It is
// the ONE source of which servers OpenLen's own OAuth client is for: a (server URL, issuer) pair belongs to OpenLen only
// if an entry here has that exact URL and that exact `issuer`. (The issuer is pinned here, in the data, and not as an
// `oauth.authorizationServer` of the entry the person approves: config.ts, like Claude Code's, accepts that field only
// together with a `clientId`, and a directory entry names none — OpenLen's client is chosen by this pair instead.)
import { GCAL_SCOPES, gcalResourceUrl } from "../google-calendar-mcp/config";

import type { McpOAuthConfig } from "./config";

export interface DirectoryEntry {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly what: string;
  readonly server: string;
  readonly issuer: string;
  /** True when the server has no DCR (`registration_endpoint`) and relies on OpenLen's HTTPS Client ID Metadata Document. */
  readonly requiresHttpsCimd?: boolean;
  /** Optional bundled skill offered only when this connector is active for the speaker (spec 2026-12-02). */
  readonly skill?: string;
  readonly entry: {
    readonly transport: "streamable-http";
    readonly url: string;
    readonly oauth: McpOAuthConfig;
  };
}

/** Compared exactly: an issuer is an identity, not a URL to tidy. */
export const GOOGLE_ISSUER = "https://accounts.google.com";

/** Buffer's only MCP endpoint. Its posts are drafts until the person has seen them (`draft-first.ts`). */
export const BUFFER_MCP_URL = "https://mcp.buffer.com/mcp";

export const DIRECTORY: readonly DirectoryEntry[] = [
  {
    id: "google-calendar",
    name: "Google Calendar",
    provider: "Google",
    what: "Read and add events in the person's Google Calendar",
    server: "google-calendar",
    issuer: GOOGLE_ISSUER,
    // OpenLen's own Calendar server (spec local 2026-11-24-servidor-de-google-calendar, §5.5), as Anthropic hosts
    // gcal.mcp.claude.com: Google's calendarmcp.googleapis.com is a Developer Preview only its testers may call.
    entry: {
      transport: "streamable-http",
      url: gcalResourceUrl(),
      oauth: { scope: GCAL_SCOPES.join(" ") },
    },
  },
  // Curated remote OAuth MCP connectors (spec local 2026-12-02-directorio-conectores-mcp-design.md, §3, §5.1).
  {
    id: "meshy",
    name: "Meshy 3D",
    provider: "Meshy",
    what: "Generate 3D models (.glb) from text or images with Meshy 3D",
    server: "meshy",
    issuer: "https://api.meshy.ai",
    skill: "meshy-3d",
    entry: {
      transport: "streamable-http",
      url: "https://mcp.meshy.ai/mcp",
      oauth: {},
    },
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    provider: "ElevenLabs",
    what: "Generate voices, narration, music, and sound effects with ElevenLabs",
    server: "elevenlabs",
    issuer: "https://api.us.elevenlabs.io",
    requiresHttpsCimd: true,
    entry: {
      transport: "streamable-http",
      url: "https://api.elevenlabs.io/v1/mcp",
      oauth: {},
    },
  },
  {
    id: "notion",
    name: "Notion",
    provider: "Notion",
    what: "Search, read, and update pages and databases in Notion",
    server: "notion",
    issuer: "https://mcp.notion.com",
    entry: {
      transport: "streamable-http",
      url: "https://mcp.notion.com/mcp",
      oauth: {},
    },
  },
  {
    id: "canva",
    name: "Canva",
    provider: "Canva",
    what: "Search, read, create, and export designs and brand assets in Canva",
    server: "canva",
    issuer: "https://mcp.canva.com",
    entry: {
      transport: "streamable-http",
      url: "https://mcp.canva.com/mcp",
      oauth: {},
    },
  },
  {
    id: "airtable",
    name: "Airtable",
    provider: "Airtable",
    what: "Search, read, and update bases, tables, and records in Airtable",
    server: "airtable",
    issuer: "https://airtable.com/oauth2/v1",
    entry: {
      transport: "streamable-http",
      url: "https://mcp.airtable.com/mcp",
      oauth: {},
    },
  },
  {
    id: "buffer",
    name: "Buffer",
    provider: "Buffer",
    what: "Post and schedule videos, images and text on the person's TikTok, Instagram, YouTube, Facebook, LinkedIn, X and other networks",
    server: "buffer",
    issuer: "https://auth.buffer.com",
    skill: "social-posts",
    entry: {
      transport: "streamable-http",
      url: BUFFER_MCP_URL,
      // What posting needs: without a scope it would ask for all sixteen (notes, comments, templates…).
      oauth: { scope: "account:read posts:read posts:write assets:read assets:write insights:read" },
    },
  },
  {
    id: "stripe",
    name: "Stripe",
    provider: "Stripe",
    what: "Manage products, prices, payment links, customers, and sales in Stripe",
    server: "stripe",
    issuer: "https://access.stripe.com/mcp",
    entry: {
      transport: "streamable-http",
      url: "https://mcp.stripe.com",
      oauth: {},
    },
  },
];

/** The directory entry that offers `serverUrl` with `issuer` as its authorization server, if any. Both exact strings. */
export function directoryEntryFor(serverUrl: string, issuer: string): DirectoryEntry | undefined {
  return DIRECTORY.find((d) => d.entry.url === serverUrl && d.issuer === issuer);
}

/** Directory ids whose canonical URL matches one of the active connector URLs for this turn. */
export function activeDirectoryIdsFor(urls: Iterable<string>): ReadonlySet<string> {
  const active = new Set(urls);
  if (active.size === 0) return new Set();
  return new Set(DIRECTORY.filter((d) => active.has(d.entry.url)).map((d) => d.id));
}
