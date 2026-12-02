// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";

import wsChrome from "@/messages/es/wsChrome.json";
import { workshopOf, type WorkshopAction } from "@/lib/workspace-v2/app-birth";

vi.mock("next/font/google", () => ({
  Chivo_Mono: () => ({ variable: "note" }),
}));

const { AppBirthMinimalGrid } = await import("./app-birth-calm");

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const error = console.error;
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes("non-boolean attribute")) return;
    error(...args);
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const todos = [
  { content: "Las reglas del inventario", status: "completed" },
  { content: "La pantalla de inicio", status: "in_progress" },
];

describe("AppBirthMinimalGrid", () => {
  function show(actions: WorkshopAction[], finished = false) {
    act(() =>
      root.render(
        <NextIntlClientProvider locale="es" messages={{ wsChrome }}>
          <AppBirthMinimalGrid view={workshopOf(actions)} finished={finished} appName="Inventario de granos" startedAt={Date.now()} />
        </NextIntlClientProvider>,
      ),
    );
  }

  it("shows the app name without duplicating chat steps or file paths", () => {
    show([
      { tool: "todo_write", status: "done", summary: "", todos },
      { tool: "Write", status: "running", summary: "src/screens/Home.tsx" },
    ]);
    const el = host.querySelector('[data-testid="app-birth-minimal-grid"]');
    expect(el).not.toBeNull();
    expect(el?.textContent).toContain("Inventario de granos");
    expect(el?.textContent).not.toContain("src/screens/Home.tsx");
    expect(el?.textContent).not.toContain("La pantalla de inicio");
    expect(el?.classList.contains("is-active")).toBe(true);
  });

  it("pauses quietly when Len is waiting for the owner in chat", () => {
    show([{ tool: "ask_user_question", status: "running", summary: "¿Qué productos vendes?" }]);
    const el = host.querySelector('[data-testid="app-birth-minimal-grid"]');
    expect(el?.classList.contains("is-active")).toBe(false);
    expect(el?.textContent).toContain("Len está esperando tu respuesta");
  });

  it("renders finished state cleanly", () => {
    show([], true);
    const el = host.querySelector('[data-testid="app-birth-minimal-grid"]');
    expect(el?.classList.contains("is-done")).toBe(true);
    expect(el?.textContent).toContain("Hecho");
  });
});
