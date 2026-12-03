/**
 * IN-PROCESS SNAPSHOTS OF CONVERSATION PREFIXES FOR SIDE QUESTIONS (`/btw`),
 * stored on `globalThis` (like `direcciones.ts`) so Next dev route bundles share one store.
 *
 * While a turn is running in a chat, `side_question` reads its `messagesBeforeLoop`
 * + `readLiveTranscript()` + `tools` + `provider` directly, matching the provider's
 * warm KV cache byte for byte. When the turn finishes, the settled prefix stays warm
 * for up to `WARM_TTL_MS` (60 min, DeepInfra's cache window). A new turn on the same
 * chat replaces it; past `MAX_SNAPSHOTS`, the oldest entry is evicted.
 */
import type { Message } from "@/lib/ai-gateway";
import type { AgentBrainOptions } from "@/lib/agent/brain";
import { balanceLiveTranscriptForSideQuestion } from "@/lib/agent/side-question";
import { applyScreenshotBudget } from "@/lib/agent/screenshots-in-context";
import type { ProviderId } from "@/lib/ai/providers";

const MAX_SNAPSHOTS = 100;
const WARM_TTL_MS = 60 * 60 * 1000;
const BUSY_TTL_MS = 11 * 60 * 1000;

export type SideQuestionBrainSpec = Pick<
  AgentBrainOptions,
  "tools" | "requestId" | "esfuerzoDelTurno" | "esfuerzoDelUsuario" | "mode"
>;

interface LiveSnapshotEntry {
  readonly kind: "live";
  readonly projectId: string;
  /** Who spoke in the turn: the prefix carries their own ~/.len/LEN.md and tool list, so only they may reuse it. */
  readonly speakerId: string;
  readonly updatedAt: number;
  readonly brain: SideQuestionBrainSpec;
  readonly getMessagesBeforeLoop: () => readonly Message[];
  readonly getLiveTranscript: () => readonly Message[];
  readonly getPlanActive: () => boolean;
  readonly getProvider: () => ProviderId;
}

interface WarmSnapshotEntry {
  readonly kind: "warm";
  readonly projectId: string;
  readonly speakerId: string;
  readonly updatedAt: number;
  readonly brain: SideQuestionBrainSpec;
  readonly messages: readonly Message[];
  readonly planActive: boolean;
  readonly provider: ProviderId;
}

type SnapshotEntry = LiveSnapshotEntry | WarmSnapshotEntry;

export interface ResolvedSideQuestionPrefix {
  readonly messages: readonly Message[];
  readonly brain: SideQuestionBrainSpec;
  readonly planActive: boolean;
  readonly provider: ProviderId;
  readonly turnInProgress: boolean;
}

interface StoreState {
  readonly snapshots: Map<string, SnapshotEntry>;
  readonly busy: Map<string, number>;
}

const STORE_KEY = Symbol.for("openlen.agente.sideQuestionCache");
type GlobalWithStore = typeof globalThis & { [STORE_KEY]?: StoreState };

function store(): StoreState {
  const g = globalThis as GlobalWithStore;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = { snapshots: new Map(), busy: new Map() };
  }
  return g[STORE_KEY]!;
}

function sweep(now: number): void {
  const { snapshots, busy } = store();
  for (const [id, entry] of snapshots) {
    if (entry.kind === "warm" && now - entry.updatedAt > WARM_TTL_MS) {
      snapshots.delete(id);
    } else if (entry.kind === "live" && now - entry.updatedAt > 2 * WARM_TTL_MS) {
      snapshots.delete(id);
    }
  }
  while (snapshots.size > MAX_SNAPSHOTS) {
    const oldest = snapshots.keys().next();
    if (oldest.done) break;
    snapshots.delete(oldest.value);
  }
  for (const [id, startedAt] of busy) {
    if (now - startedAt > BUSY_TTL_MS) busy.delete(id);
  }
}

export function setLiveSideQuestionSnapshot(
  conversationId: string,
  entry: Omit<LiveSnapshotEntry, "kind" | "updatedAt">,
  now = Date.now(),
): void {
  sweep(now);
  const { snapshots } = store();
  snapshots.delete(conversationId);
  snapshots.set(conversationId, { ...entry, kind: "live", updatedAt: now });
}

export function setWarmSideQuestionSnapshot(
  conversationId: string,
  entry: Omit<WarmSnapshotEntry, "kind" | "updatedAt">,
  now = Date.now(),
): void {
  sweep(now);
  const { snapshots } = store();
  snapshots.delete(conversationId);
  snapshots.set(conversationId, { ...entry, kind: "warm", updatedAt: now });
}

export function clearSideQuestionSnapshot(conversationId: string): void {
  store().snapshots.delete(conversationId);
}

export function getSideQuestionPrefix(
  conversationId: string,
  projectId: string,
  speakerId: string,
  now = Date.now(),
): ResolvedSideQuestionPrefix | null {
  sweep(now);
  const entry = store().snapshots.get(conversationId);
  if (!entry || entry.projectId !== projectId || entry.speakerId !== speakerId) return null;
  if (entry.kind === "live") {
    const live = balanceLiveTranscriptForSideQuestion(entry.getLiveTranscript(), true);
    const messages = applyScreenshotBudget([...entry.getMessagesBeforeLoop(), ...live]);
    return {
      messages,
      brain: entry.brain,
      planActive: entry.getPlanActive(),
      provider: entry.getProvider(),
      turnInProgress: true,
    };
  }
  return {
    messages: entry.messages,
    brain: entry.brain,
    planActive: entry.planActive,
    provider: entry.provider,
    turnInProgress: false,
  };
}

/** One in-flight side question per chat at a time (`side_question_busy`). */
export function claimSideQuestionSlot(conversationId: string, now = Date.now()): boolean {
  sweep(now);
  const { busy } = store();
  if (busy.has(conversationId)) return false;
  busy.set(conversationId, now);
  return true;
}

export function releaseSideQuestionSlot(conversationId: string): void {
  store().busy.delete(conversationId);
}

export function resetSideQuestionCacheForTests(): void {
  const s = store();
  s.snapshots.clear();
  s.busy.clear();
}
