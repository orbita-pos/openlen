// @vitest-environment node
// El endpoint de borrador de los formularios de una app (lib/apps/form-url.ts):
// contesta como un envío guardado y no toca nada — ni la base, ni el límite.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {}, schema: {} }));
vi.mock("@/lib/projects", () => ({ getSubdomainOwner: vi.fn(() => { throw new Error("no debe buscar dueño"); }) }));
vi.mock("@/lib/projects/forms", () => ({ formKeyOf: vi.fn(), recordSubmission: vi.fn(() => { throw new Error("no debe guardar"); }) }));
vi.mock("@/lib/limits", () => ({ checkAndConsume: vi.fn(() => { throw new Error("no debe gastar límite"); }), getClientIp: () => "1.1.1.1", ipLimitKey: () => "k" }));
vi.mock("@/lib/email", () => ({ sendLeadNotificationEmail: vi.fn() }));
vi.mock("@/lib/publish/request-origin", () => ({ checkSubdomainOrigin: vi.fn(() => { throw new Error("no debe mirar el origen"); }), publishedBaseHosts: () => [], resolveCustomDomainSub: vi.fn() }));

import { POST } from "./route";

describe("POST /api/f/_draft", () => {
  it("contesta ok con CORS y no guarda nada", async () => {
    const fd = new FormData();
    fd.set("nombre", "Ana");
    const res = await POST(new Request("https://openlen.com/api/f/_draft", { method: "POST", body: fd, headers: { accept: "application/json", origin: "https://lienzo-x.openlen.app" } }), { params: Promise.resolve({ sub: "_draft" }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});
