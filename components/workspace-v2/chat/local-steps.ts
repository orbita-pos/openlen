import type { TodoItem } from "@/lib/agent/todo-list";
import type { DeliveredFile } from "@/lib/agent/skills/present";
import type { AgentAction } from "../agent-action-card";
import { taskCard } from "./task-card";

/** What `DeliveredFiles` paints of a local agent: the host opens each one, from where it is. */
export const LOCAL_FILES = "local_files";

/** A step of a local agent, as it was last heard of. */
export interface LocalStep {
  readonly id: string;
  /** The agent's own, never one of Len's tools that happens to be called the same. */
  readonly label: string;
  readonly state: "running" | "done" | "failed";
  readonly output?: string;
  /** It launched a subagent. */
  readonly helper?: boolean;
  /** A subagent's own: the step that launched it. */
  readonly of?: string;
}

/** A turn's steps, its list of things to do and its files as the panel paints them. `over`: what still runs didn't finish. */
export function localActions(steps: readonly LocalStep[], tasks: readonly TodoItem[], files: readonly DeliveredFile[], over: boolean): AgentAction[] {
  const launched = new Set(steps.filter((s) => s.helper).map((s) => s.id));
  const isOf = (s: LocalStep) => s.of !== undefined && launched.has(s.of);
  const action = ({ label, state, output }: LocalStep): AgentAction => ({
    tool: "local",
    label,
    status: state === "failed" || (over && state === "running") ? "error" : state,
    summary: "",
    ...(output ? { output } : {}),
  });
  return [
    ...steps.filter((s) => !isOf(s)).map((s) => (s.helper ? { ...action(s), helper: { id: s.id, steps: steps.filter((x) => x.of === s.id).map(action) } } : action(s))),
    ...(tasks.length > 0 ? [taskCard(tasks)] : []),
    ...(files.length > 0 ? [{ tool: LOCAL_FILES, status: "done" as const, summary: "", delivered: files }] : []),
  ];
}
