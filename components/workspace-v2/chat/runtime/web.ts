import { readWebFrames } from "./web-stream";

export function stopWebTurn(turnoId: string) {
  void fetch("/api/agent/cancelar", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ turnoId }),
    keepalive: true,
  }).catch(() => {});
}

/** One instance per POST. A stop can arrive before the server assigns its id: it goes out once, when the id does.
 *  With the id known, every press asks again: the request is idempotent on the server and the first may be lost. */
export function createWebRuntime(stop: (id: string) => void) {
  let id: string | undefined;
  let requested = false;
  return {
    kind: "web" as const,
    start(body: string, signal: AbortSignal) {
      return fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        signal,
      });
    },
    frames: readWebFrames,
    identify(turnoId: string) {
      id = turnoId;
      if (requested) stop(id);
    },
    cancel() {
      requested = true;
      if (id) stop(id);
    },
  };
}
