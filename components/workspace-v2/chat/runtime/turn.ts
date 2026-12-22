import type { LocalEvent, Run } from "./types";

/** A click and the panel cleanup can both request the same stop. */
export function singleStop(run: Run): Run {
  let stopping: Promise<void> | undefined;
  return {
    events: run.events,
    decide: (id, option) => run.decide(id, option),
    cancel() {
      return stopping ??= run.cancel().catch((error) => {
        stopping = undefined;
        throw error;
      });
    },
  };
}

export async function consumeTurn(
  events: AsyncIterable<LocalEvent>,
  active: () => boolean,
  emit: (event: Exclude<LocalEvent, { kind: "end" }>) => void,
): Promise<Extract<LocalEvent, { kind: "end" }> | undefined> {
  for await (const event of events) {
    if (!active()) return;
    if (event.kind === "end") return event;
    emit(event);
  }
  return active() ? { kind: "end", reason: "failed" } : undefined;
}
