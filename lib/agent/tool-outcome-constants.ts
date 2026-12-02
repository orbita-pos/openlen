/** A6 de Len 3.1 · lo que reciben las llamadas sin respuesta cuando un paso
 *  falla: los textos de DeepSeek (`packages/core/session/README.md`,
 *  `failed-step-tool-results`, MIT). La empezada pudo tener efecto; la otra no
 *  llegó a empezar.
 *
 *  Kept in a dependency-free leaf module so client-imported helpers (such as
 *  `side-question.ts`) can reference `TOOL_OUTCOME_UNKNOWN` without pulling
 *  `loop.ts` and native server bindings into the browser bundle. */
export const TOOL_OUTCOME_UNKNOWN =
  "The tool call was interrupted after it was recorded, but no result was durably recorded. Its outcome is unknown. Decide whether to retry from the tool semantics: retry only if the operation is read-only or idempotent; if it may have side effects, first verify external state or ask the user. Do not retry blindly.";

export const TOOL_NOT_STARTED =
  "The tool call was interrupted before the Harness recorded it as started. Retry it if it is still needed.";
