// LA PUERTA DEL DUEÑO AL MODO PLAN (pieza 7): «Planear primero» en el «+» lo
// enciende, la ficha «Plan» lo enseña y su ✕ lo apaga, como la de DeepSeek.
// Mientras Len trabaja la ficha no se toca, y el chat clásico no lo ofrece.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({ useTranslations: () => (clave: string) => clave }));

import { ChatComposer } from "./chat-composer";
import type { AgentMode } from "@/lib/agent/dynamis";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

function Compositor({ busy = false, conPlan = true, esApp = false, esJuego = false, compacta = false, value = "" }: { busy?: boolean; conPlan?: boolean; esApp?: boolean; esJuego?: boolean; compacta?: boolean; value?: string }) {
  const [plan, setPlan] = useState(false);
  const ta = useRef<HTMLTextAreaElement | null>(null);
  return (
    <ChatComposer
      value={value}
      onChange={() => {}}
      onSubmit={() => {}}
      onStop={() => {}}
      busy={busy}
      textareaRef={ta}
      comments={[]}
      onRemoveComment={() => {}}
      scopedSelection={null}
      sectionSelectMode={false}
      attachedImage={null}
      onAttachImage={() => {}}
      onClearAttachedImage={() => {}}
      effort="auto"
      effortLevels={["low", "medium", "high"]}
      effortResolvesTo="medium"
      onEffortChange={() => {}}
      mode="len"
      planMode={plan || (busy && conPlan)}
      {...(conPlan ? { onTogglePlan: () => setPlan((p) => !p) } : {})}
      esApp={esApp}
      esJuego={esJuego}
      compacta={compacta}
    />
  );
}

function montar(props: Parameters<typeof Compositor>[0] = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<Compositor {...props} />));
  return host;
}

const pulsar = (el: Element | null | undefined) => {
  if (!el) throw new Error("no está");
  act(() => (el as HTMLElement).click());
};
const opcionPlan = (host: HTMLElement) =>
  [...host.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.includes("newChat.plan.option"));
const ficha = (host: HTMLElement) => [...host.querySelectorAll("b")].find((b) => b.textContent === "newChat.plan.chip");

describe("el modo plan en el compositor", () => {
  it("«Planear primero» lo enciende, la ficha aparece y su ✕ lo apaga", () => {
    const host = montar();
    expect(ficha(host)).toBeUndefined();
    pulsar(host.querySelector('[aria-label="newChat.composer.plus"]'));
    pulsar(opcionPlan(host));
    expect(ficha(host)).toBeDefined();
    pulsar(host.querySelector('[aria-label="newChat.plan.chipOff"]'));
    expect(ficha(host)).toBeUndefined();
  });

  it("mientras Len trabaja, la ficha se ve pero no se quita", () => {
    const host = montar({ busy: true });
    expect(ficha(host)).toBeDefined();
    expect(host.querySelector('[aria-label="newChat.plan.chipOff"]')).toBeNull();
  });

  it("BRAZO DE CONTROL: sin quien lo cambie (el chat clásico), ni opción ni ficha", () => {
    const host = montar({ conPlan: false });
    pulsar(host.querySelector('[aria-label="newChat.composer.plus"]'));
    expect(opcionPlan(host)).toBeUndefined();
  });
});

// LA PUERTA DEL DUEÑO AL ENCARGO (pieza 8): «Encargo» en el «+» pone la ficha,
// su ✕ la quita, y con un encargo vivo no se ofrece otro (como `/goal`).
function ConEncargo({ disponible = true, conEncargo = true }: { disponible?: boolean; conEncargo?: boolean }) {
  const [encargo, setEncargo] = useState(false);
  const ta = useRef<HTMLTextAreaElement | null>(null);
  return (
    <ChatComposer
      value=""
      onChange={() => {}}
      onSubmit={() => {}}
      onStop={() => {}}
      busy={false}
      textareaRef={ta}
      comments={[]}
      onRemoveComment={() => {}}
      scopedSelection={null}
      sectionSelectMode={false}
      attachedImage={null}
      onAttachImage={() => {}}
      onClearAttachedImage={() => {}}
      effort="auto"
      effortLevels={["low", "medium", "high"]}
      effortResolvesTo="medium"
      onEffortChange={() => {}}
      mode="len"
      goalChip={encargo}
      goalAvailable={disponible}
      {...(conEncargo ? { onToggleGoal: () => setEncargo((x) => !x) } : {})}
    />
  );
}

function montarEncargo(props: Parameters<typeof ConEncargo>[0] = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<ConEncargo {...props} />));
  return host;
}
const opcionEncargo = (host: HTMLElement) =>
  [...host.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.includes("newChat.goal.option")) as
    | HTMLButtonElement
    | undefined;
const fichaEncargo = (host: HTMLElement) => [...host.querySelectorAll("b")].find((b) => b.textContent === "newChat.goal.chip");

describe("el encargo en el compositor", () => {
  it("«Encargo» pone la ficha, cambia la pista de la caja, y su ✕ la quita", () => {
    const host = montarEncargo();
    pulsar(host.querySelector('[aria-label="newChat.composer.plus"]'));
    pulsar(opcionEncargo(host));
    expect(fichaEncargo(host)).toBeDefined();
    expect(host.querySelector("textarea")?.getAttribute("placeholder")).toBe("newChat.goal.placeholder");
    pulsar(host.querySelector('[aria-label="newChat.goal.chipOff"]'));
    expect(fichaEncargo(host)).toBeUndefined();
  });

  it("con un encargo vivo, la opción no se puede elegir y dice por qué", () => {
    const host = montarEncargo({ disponible: false });
    pulsar(host.querySelector('[aria-label="newChat.composer.plus"]'));
    const opcion = opcionEncargo(host)!;
    expect(opcion.disabled).toBe(true);
    expect(opcion.textContent).toContain("newChat.goal.optionTaken");
  });

  it("BRAZO DE CONTROL: sin quien lo cambie, ni opción", () => {
    const host = montarEncargo({ conEncargo: false });
    pulsar(host.querySelector('[aria-label="newChat.composer.plus"]'));
    expect(opcionEncargo(host)).toBeUndefined();
  });
});

describe("la caja vacía en una app", () => {
  it("🔴 en una app habla de la app, no de «tu página» (turnos reales del 09/10)", () => {
    expect(montar({ esApp: true }).querySelector("textarea")?.getAttribute("placeholder")).toBe("composer.placeholderApp");
  });

  it("en una página, la de siempre", () => {
    expect(montar().querySelector("textarea")?.getAttribute("placeholder")).toBe("composer.placeholder");
  });

  it("🔴 el aviso de debajo: en una app, «prueba tu app»; en una página, «revisa tu página»", () => {
    const aviso = (host: HTMLElement) => [...host.querySelectorAll("p")].map((p) => p.textContent).find((x) => x?.startsWith("newChat.composer.disclaimer"));
    expect(aviso(montar({ esApp: true }))).toBe("newChat.composer.disclaimerApp");
    expect(aviso(montar())).toBe("newChat.composer.disclaimer");
  });

  it("🔴 en un juego, la caja y el aviso hablan del juego (visto en el navegador el 05/11)", () => {
    const host = montar({ esApp: true, esJuego: true });
    expect(host.querySelector("textarea")?.getAttribute("placeholder")).toBe("composer.placeholderGame");
    const aviso = [...host.querySelectorAll("p")].map((p) => p.textContent).find((x) => x?.startsWith("newChat.composer.disclaimer"));
    expect(aviso).toBe("newChat.composer.disclaimerGame");
  });
});

// EL CHAT FLOTANTE (2026-10-20): una sola fila, en el orden de la barra.
describe("el compositor compacto", () => {
  it("pone «+», la caja, las pastillas y enviar en una fila, sin el aviso de abajo", () => {
    const host = montar({ compacta: true });
    expect(host.textContent).not.toContain("newChat.composer.disclaimer");
    const fila = host.querySelector(".nc-composer-compacta");
    expect(fila).not.toBeNull();
    const plus = host.querySelector('[aria-label="newChat.composer.plus"]')!.parentElement!;
    const caja = host.querySelector("textarea")!.closest(".flex-1")!;
    const enviar = host.querySelector('[aria-label="composer.send"]')!;
    expect(plus.className).toContain("order-1");
    expect(caja.className).toContain("order-2");
    expect(enviar.className).toContain("order-4");
  });

  it("el de siempre conserva el aviso", () => {
    const host = montar();
    expect(host.textContent).toContain("newChat.composer.disclaimer");
  });
});

// LAS URL EN AZUL MIENTRAS SE ESCRIBEN (24/10/2026), como en la caja de Claude.
describe("una URL en la caja", () => {
  it("se pinta de azul en la copia de detrás, y el texto de la caja se vuelve transparente", () => {
    const host = montar({ value: "una app como la de https://monkeytype.com/ para practicar" });
    expect(host.querySelector("[data-link]")?.textContent).toBe("https://monkeytype.com/");
    expect(host.querySelector("textarea")?.className).toContain("text-transparent");
  });

  it("BRAZO DE CONTROL: sin URL ni gente, una caja normal", () => {
    const host = montar({ value: "una app para practicar escritura" });
    expect(host.querySelector("[data-link]")).toBeNull();
    expect(host.querySelector("textarea")?.className).not.toContain("text-transparent");
  });
});

// LEN MINI (spec local 2026-12-18-len-mini): it runs at a fixed low effort, so the effort control has nothing
// to choose and is not drawn; Len and Odyssey keep it (Odyssey's locked, as before).
function WithMode({ mode, modes, withPicker = true, onOpenModes }: { mode: AgentMode; modes: readonly AgentMode[]; withPicker?: boolean; onOpenModes?: () => void }) {
  const ta = useRef<HTMLTextAreaElement | null>(null);
  return (
    <ChatComposer
      value=""
      onChange={() => {}}
      onSubmit={() => {}}
      onStop={() => {}}
      busy={false}
      textareaRef={ta}
      comments={[]}
      onRemoveComment={() => {}}
      scopedSelection={null}
      sectionSelectMode={false}
      attachedImage={null}
      onAttachImage={() => {}}
      onClearAttachedImage={() => {}}
      effort="auto"
      effortLevels={["low", "medium", "high"]}
      effortResolvesTo="medium"
      onEffortChange={() => {}}
      mode={mode}
      modes={modes}
      {...(withPicker ? { onModeChange: () => {} } : {})}
      {...(onOpenModes ? { onOpenModes } : {})}
    />
  );
}

function mountWithMode(props: Parameters<typeof WithMode>[0]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<WithMode {...props} />));
  return host;
}
const effortControl = (host: HTMLElement) => host.querySelector('[aria-label="composer.effort"]');
const modePicker = (host: HTMLElement) => host.querySelector('[aria-label="composer.mode"]');

describe("el mando de esfuerzo según el modo", () => {
  it("en Len mini no se pinta el mando de esfuerzo, y el selector de modo sí", () => {
    const host = mountWithMode({ mode: "mini", modes: ["len", "mini"] });
    expect(modePicker(host)).not.toBeNull();
    expect(effortControl(host)).toBeNull();
  });

  it("BRAZO DE CONTROL: en Len se pinta, junto al selector", () => {
    const host = mountWithMode({ mode: "len", modes: ["len", "mini"] });
    expect(modePicker(host)).not.toBeNull();
    expect(effortControl(host)).not.toBeNull();
  });

  it("en Odyssey el mando se queda, bloqueado (como hasta ahora)", () => {
    const host = mountWithMode({ mode: "dynamis", modes: ["len", "mini", "dynamis"] });
    const control = effortControl(host);
    expect(control).not.toBeNull();
    expect(control?.getAttribute("aria-disabled")).toBe("true");
  });

  it("sin selector de modo (el servidor no ofrece ninguno) el mando de esfuerzo se pinta aunque el modo fuera mini", () => {
    const host = mountWithMode({ mode: "mini", modes: ["len"], withPicker: false });
    expect(modePicker(host)).toBeNull();
    expect(effortControl(host)).not.toBeNull();
  });

  it("says when the picker opens, not when it closes", () => {
    const onOpenModes = vi.fn();
    const host = mountWithMode({ mode: "len", modes: ["len", "mini"], onOpenModes });
    pulsar(modePicker(host));
    expect(onOpenModes).toHaveBeenCalledTimes(1);
    pulsar(modePicker(host));
    expect(onOpenModes).toHaveBeenCalledTimes(1);
  });

  it("el menú del selector lista Len mini cuando el servidor lo ofrece", () => {
    const host = mountWithMode({ mode: "len", modes: ["len", "mini"] });
    pulsar(modePicker(host));
    const options = [...host.querySelectorAll('[role="menuitemradio"]')].map((b) => b.textContent ?? "");
    expect(options).toHaveLength(2);
    expect(options[1]).toContain("composer.modeMini");
  });
});
