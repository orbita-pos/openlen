// WHAT A TASK CAN SAY ABOUT ITS SOURCE (spec local 2026-11-03-len-que-avisa, §7.1, §7.2): the schema of each source's
// parameters (DeepSeek: the provider declares it, and it validates what the model writes) and the `on` parameter of
// `schedule_create` built from them. Pure: the tools and the sources share it, and nothing here reads a base.
import { z } from "zod";

import type { EventSourceKind } from "../store";

export const SOURCE_KINDS: readonly EventSourceKind[] = ["app_rows", "form_submissions", "visitor_chat", "app_users", "traffic", "github"];

const conditionSchema = z.object({
  field: z.string().min(1),
  op: z.enum(["eq", "neq", "contains", "gt", "lt", "exists"]),
  value: z.union([z.string(), z.number()]).optional(),
});

export const appRowsParamsSchema = z.object({
  table: z.string().min(1),
  created_column: z.string().min(1),
  // «Esperar es una fuente» (spec local 2026-11-04-hazlo, §7.4.3): 30 days at most, past which a card is out of context.
  after_hours: z.number().int().min(1).max(720).optional(),
  conditions: z.array(conditionSchema).optional(),
});
export const formSubmissionsParamsSchema = z.object({ form: z.string().min(1).optional(), conditions: z.array(conditionSchema).optional() });
export const visitorChatParamsSchema = z.object({ watch: z.enum(["messages", "signups"]).optional(), conditions: z.array(conditionSchema).optional() });
export const appUsersParamsSchema = z.object({ conditions: z.array(conditionSchema).optional() });
export const trafficParamsSchema = z.object({
  metric: z.enum(["views", "visitors"]).optional(),
  page: z.string().min(1).optional(),
  change_percent: z.number().min(5).max(1000).optional(),
  direction: z.enum(["up", "down", "either"]).optional(),
  min_views: z.number().int().min(1).optional(),
  conditions: z.array(conditionSchema).optional(),
});
export const githubParamsSchema = z.object({ conditions: z.array(conditionSchema).optional() });

const PARAMS: Record<EventSourceKind, z.ZodTypeAny> = {
  app_rows: appRowsParamsSchema,
  form_submissions: formSubmissionsParamsSchema,
  visitor_chat: visitorChatParamsSchema,
  app_users: appUsersParamsSchema,
  traffic: trafficParamsSchema,
  github: githubParamsSchema,
};

/** `schedule_create`'s `on`, Gemini-style like the file's other schemas (no oneOf). Ours. */
export const ON_DECLARATION: Record<string, unknown> = {
  type: "OBJECT",
  description: "Event trigger instead of timing («tell me when…»).",
  properties: {
    source: {
      type: "STRING",
      enum: [...SOURCE_KINDS],
      description:
        "app_rows: new production table rows. form_submissions: published page form entries. visitor_chat: published chat messages (or signups via watch). app_users: new production app users. traffic: daily visits vs same weekday last week. github: connected repo issues, PRs, failed CI.",
    },
    table: { type: "STRING", description: "app_rows: table name." },
    created_column: { type: "STRING", description: "app_rows: creation timestamp column (e.g. created_at)." },
    after_hours: {
      type: "NUMBER",
      description: "app_rows: wake 1–720 h after creation if conditions still match (e.g. unconfirmed after 24 h).",
    },
    form: {
      type: "STRING",
      description:
        "form_submissions: form id (f…) or 0-based index (0 on home, <page>:<index> elsewhere); omit for all forms.",
    },
    watch: { type: "STRING", enum: ["messages", "signups"], description: "visitor_chat target (default messages)." },
    metric: { type: "STRING", enum: ["views", "visitors"], description: "traffic metric (default views)." },
    page: { type: "STRING", description: 'traffic: page slug ("/" for home); omit for whole site.' },
    change_percent: { type: "NUMBER", description: "traffic: % change vs last week (default 30, min 5)." },
    direction: { type: "STRING", enum: ["up", "down", "either"], description: "traffic direction (default either)." },
    min_views: { type: "NUMBER", description: "traffic: minimum count to trigger (default 20)." },
    conditions: {
      type: "ARRAY",
      description: "Optional pre-filters that must all match before waking.",
      items: {
        type: "OBJECT",
        properties: {
          field: { type: "STRING", description: "Column or form field." },
          op: { type: "STRING", enum: ["eq", "neq", "contains", "gt", "lt", "exists"] },
          value: { type: "STRING", description: "Numeric if both sides parse as numbers, else text; omit for exists." },
        },
        required: ["field", "op"],
      },
    },
  },
  required: ["source"],
};

export type ParsedOn = { ok: true; source: EventSourceKind; params: Record<string, unknown> } | { ok: false; message: string };

/** A model's `on`, checked against its source's schema. */
export function parseOn(on: unknown): ParsedOn {
  if (typeof on !== "object" || on === null || Array.isArray(on)) return { ok: false, message: "on must be an object with a source." };
  const { source, ...rest } = on as Record<string, unknown>;
  if (typeof source !== "string" || !(SOURCE_KINDS as readonly string[]).includes(source)) {
    return { ok: false, message: `on.source must be one of ${SOURCE_KINDS.join(", ")}.` };
  }
  const parsed = PARAMS[source as EventSourceKind].safeParse(rest);
  if (!parsed.success) return { ok: false, message: `on for ${source}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "on"} ${i.message}`).join("; ")}.` };
  return { ok: true, source: source as EventSourceKind, params: parsed.data as Record<string, unknown> };
}
