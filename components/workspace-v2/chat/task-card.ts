import { TODO_WRITE, type TodoItem } from "@/lib/agent/todo-list";

/** A local agent's list of things to do, as the card Len's is painted from. */
export const taskCard = (tasks: readonly TodoItem[]) => ({ tool: TODO_WRITE, status: "done" as const, summary: "", todos: [...tasks] });
