import type { LocalEvent, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";

const ANSWER = `This answer is **simulated**: no agent is running yet.

## What it exercises

- Text that arrives in pieces, with accents and emoji: café 🌱
- A list, \`inline code\` and a table

| Piece | Where it runs |
| --- | --- |
| Chat | Shared React |
| Agent | Simulated |

\`\`\`ts
export const sum = (a: number, b: number) => a + b;
\`\`\`

`;

/** The tests' agent: scripted text and one tool. «fail» in the message ends in an error, «long» writes for a while. */
export function createFakeRuntime(stepMs = 45): LocalRuntime {
  return {
    kind: "claude",
    start(_key, text) {
      const stopped = new AbortController();
      const wait = () =>
        new Promise<void>((resolve) => {
          if (stopped.signal.aborted) return resolve();
          const timer = setTimeout(resolve, stepMs);
          stopped.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      async function* events(): AsyncGenerator<LocalEvent> {
        const answer = /\blong\b/i.test(text) ? ANSWER.repeat(8) : ANSWER;
        yield { kind: "tool", id: "read", label: "read_file", state: "running" };
        for (let i = 0; i < 12 && !stopped.signal.aborted; i++) await wait();
        if (!stopped.signal.aborted) {
          yield { kind: "tool", id: "read", label: "read_file", state: "done" };
          if (/\bfail\b/i.test(text)) return yield { kind: "end", reason: "failed", message: "Simulated failure" };
          for (const piece of answer.match(/[\s\S]{1,12}/gu) ?? []) {
            await wait();
            if (stopped.signal.aborted) break;
            yield { kind: "delta", text: piece };
          }
        }
        yield { kind: "end", reason: stopped.signal.aborted ? "cancelled" : "ok" };
      }
      return {
        events: events(),
        cancel: async () => stopped.abort(),
        decide: async () => {},
      };
    },
  };
}
