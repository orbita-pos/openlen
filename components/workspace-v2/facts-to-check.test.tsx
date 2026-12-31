// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";

import modalsDomain from "@/messages/es/modalsDomain.json";
import panelsChat from "@/messages/es/panelsChat.json";
import wsPage from "@/messages/es/wsPage.json";
import { AgentConfirmCard, type AgentConfirm } from "./agent-confirm-card";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
afterEach(() => act(() => root.unmount()));

const draw = (extra: Partial<AgentConfirm>) => {
  const host = document.createElement("div");
  root = createRoot(host);
  const confirm: AgentConfirm = { action: "publish", subdominio: "luna", idiomas: [], republicar: true, ...extra };
  act(() =>
    root.render(
      <NextIntlClientProvider locale="es" messages={{ wsPage, modalsDomain, panelsChat }} timeZone="UTC">
        <AgentConfirmCard projectId="p1" confirm={confirm} onPublished={() => {}} />
      </NextIntlClientProvider>,
    ),
  );
  return host;
};

describe("the facts on the publish card", () => {
  it("🔴 lists them and still publishes in one tap", () => {
    const host = draw({ factsToCheck: { list: [{ kind: "phone", text: "33 1824 5937", page: null }, { kind: "price", text: "$95", page: null }, { kind: "price", text: "$140", page: "menu" }], more: 2 } });
    expect(host.textContent).toContain("Comprueba estos datos antes de publicar");
    expect(host.textContent).toContain("Teléfono: 33 1824 5937");
    expect(host.textContent).toContain("Precio: $95 · $140");
    expect(host.textContent).toContain("Y 2 más");
    expect([...host.querySelectorAll("button")].find((b) => b.textContent === "Publicar")?.disabled).toBe(false);
  });

  it("without any, the card is as always", () => {
    expect(draw({}).textContent).not.toContain("Comprueba estos datos");
  });
});
