// A PDF in the user's bubble (26/10): proof it went with the message, as the
// photos are — its name, and a link that opens it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({ useTranslations: () => (clave: string) => clave }));

import { UserMessage } from "./chat-turn";
import type { DesignTurn } from "./use-agent-chat";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

function pintar(turn: Partial<DesignTurn>, projectId?: string) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<UserMessage turn={{ id: "t", userText: "pon mi menú", assistantReasoning: "", status: "applied", ...turn } as DesignTurn} initial="J" {...(projectId ? { projectId } : {})} />));
  return host;
}

describe("a PDF in the user's bubble", () => {
  it("🔴 shows its name, linked to the file", () => {
    const host = pintar({ attachedFiles: [{ url: "/uploads/uploads/p1/abc123.pdf", name: "menu.pdf", size: 2048 }] });
    const a = host.querySelector<HTMLAnchorElement>('a[href="/uploads/uploads/p1/abc123.pdf"]');
    expect(a?.textContent).toContain("menu.pdf");
    expect(a?.target).toBe("_blank");
    expect(a?.rel).toContain("noopener");
  });

  it("a message without files has no file row", () => {
    expect(pintar({}).querySelector("a[href$='.pdf']")).toBeNull();
  });
});

describe("a video in the user's bubble (spec local 2026-10-27-chat-drop-and-images)", () => {
  it("links to it with a film icon, not a document one", () => {
    const host = pintar({ attachedFiles: [{ url: "/uploads/uploads/p1/vid.mp4", name: "hero.mp4", size: 3_000_000, kind: "mp4" }] });
    const a = host.querySelector<HTMLAnchorElement>('a[href="/uploads/uploads/p1/vid.mp4"]');
    expect(a?.textContent).toContain("hero.mp4");
    expect(a?.querySelector("svg")?.getAttribute("class")).toContain("lucide-film");
  });
});

describe("a 3D model (.glb) in the user's bubble", () => {
  it("resolves /models/... via the project raw endpoint and shows a 3D box icon", () => {
    const host = pintar({ attachedFiles: [{ url: "/models/ship.glb", name: "Ship.glb", size: 4_000_000, kind: "glb" }] }, "p1");
    const a = host.querySelector<HTMLAnchorElement>("a");
    expect(a?.getAttribute("href")).toBe("/api/projects/p1/ficheros/raw?ruta=%2Fmodels%2Fship.glb");
    expect(a?.textContent).toContain("Ship.glb");
    expect(a?.querySelector("svg")?.getAttribute("class")).toContain("lucide-box");
  });
});
