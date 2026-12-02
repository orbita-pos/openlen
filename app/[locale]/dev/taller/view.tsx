"use client";

// The demo of /dev/taller: previews `AppBirthMinimalGrid` across preparing,
// waiting, and finished states (with a toggle to compare against the previous
// workshop and light/dark mode).

import { useEffect, useState } from "react";

import "../../new/tokens.css";

import type { TodoItem, TodoStatus } from "@/lib/agent/todo-list";
import { workshopOf, type WorkshopAction } from "@/lib/workspace-v2/app-birth";
import { AppBirthWorkshop } from "@/components/workspace-v2/app-birth-workshop";
import { AppBirthMinimalGrid } from "@/components/workspace-v2/app-birth-calm";

const STEPS = [
  "Las reglas del inventario",
  "La pantalla de inicio",
  "El formulario de entradas",
  "Probarla como una persona",
  "Revisarla en el teléfono",
];

function list(...statuses: TodoStatus[]): WorkshopAction {
  const todos: TodoItem[] = statuses.map((status, i) => ({ content: STEPS[i]!, status }));
  return { tool: "todo_write", status: "done", summary: "", todos };
}
const running = (tool: string, summary = ""): WorkshopAction => ({ tool, status: "running", summary });

const DEMO: readonly (readonly WorkshopAction[])[] = [
  [],
  [list("in_progress", "pending", "pending", "pending", "pending")],
  [list("in_progress", "pending", "pending", "pending", "pending"), running("ask_user_question", "¿Qué productos vendes?")],
  [list("in_progress", "pending", "pending", "pending", "pending"), running("Write", "src/lib/inventory.ts")],
  [list("completed", "completed", "completed", "completed", "completed")],
];

export function WorkshopPreview({
  dark: initialDark,
  step,
  initialDesign = "minimal-grid",
}: {
  dark: boolean;
  step: number | null;
  initialDesign?: "minimal-grid" | "workshop";
}) {
  const [design, setDesign] = useState<"minimal-grid" | "workshop">(initialDesign);
  const [dark, setDark] = useState(initialDark);
  const [paused, setPaused] = useState(step !== null);
  const [at, setAt] = useState(step ?? 0);
  const [startedAt, setStartedAt] = useState(() => Date.now());

  useEffect(() => {
    if (paused) return;
    const id = window.setTimeout(() => {
      const next = (at + 1) % DEMO.length;
      if (next === 0) setStartedAt(Date.now());
      setAt(next);
    }, at === DEMO.length - 1 ? 3200 : 4200);
    return () => window.clearTimeout(id);
  }, [at, paused]);

  const index = Math.min(at, DEMO.length - 1);
  const props = {
    view: workshopOf(DEMO[index]!),
    finished: index === DEMO.length - 1,
    appName: "Inventario de granos",
    startedAt,
  };

  return (
    <div className={dark ? "dark" : ""} style={{ width: "100vw", height: "100vh" }}>
      <div className="workspace-v2 relative h-full bg-preview-a">
        {design === "minimal-grid" ? <AppBirthMinimalGrid {...props} /> : <AppBirthWorkshop {...props} />}

        <div
          className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 flex flex-wrap items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg-surface)]/95 px-2.5 py-1.5 text-xs text-[var(--fg)] shadow-lg backdrop-blur"
          role="toolbar"
          aria-label="Selector de diseño"
        >
          <button
            type="button"
            onClick={() => setDesign("minimal-grid")}
            className={`rounded-full px-2.5 py-1 font-medium transition ${
              design === "minimal-grid"
                ? "bg-[var(--fg)] text-[var(--bg-preview)]"
                : "hover:bg-[var(--fg)]/10 text-[var(--fg-muted)]"
            }`}
          >
            Superficie mínima
          </button>
          <button
            type="button"
            onClick={() => setDesign("workshop")}
            className={`rounded-full px-2.5 py-1 font-medium transition ${
              design === "workshop"
                ? "bg-[var(--fg)] text-[var(--bg-preview)]"
                : "hover:bg-[var(--fg)]/10 text-[var(--fg-muted)]"
            }`}
          >
            Taller anterior
          </button>
          <span className="mx-1 h-4 w-px bg-[var(--border)]" />
          <button
            type="button"
            onClick={() => {
              setPaused(true);
              setAt((n) => (n + 1) % DEMO.length);
            }}
            className="rounded-full px-2 py-1 font-mono text-[var(--fg-muted)] hover:bg-[var(--fg)]/10"
          >
            {props.finished ? "Listo" : props.view.waiting ? "Pausa" : "Trabajando"} →
          </button>
          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className="rounded-full px-2 py-1 text-[var(--fg-muted)] hover:bg-[var(--fg)]/10"
          >
            {dark ? "☀ Claro" : "☾ Oscuro"}
          </button>
        </div>
      </div>
    </div>
  );
}
