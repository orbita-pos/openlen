// @vitest-environment node
// Who asks, for the team's chat: with the web's session or the app's key, and a bad key never falls back to the session.
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ auth: vi.fn(), byKey: vi.fn(), access: vi.fn(), people: vi.fn() }));
vi.mock("@/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/movil/llaves", () => ({ usuarioDeLaLlave: m.byKey }));
vi.mock("@/lib/projects/acceso", () => ({ accesoAlProyecto: m.access }));
vi.mock("@/lib/db", () => ({ db: { select: () => ({ from: () => ({ where: () => ({ limit: m.people }) }) }) }, schema: { users: { id: "id", name: "name", email: "email" } } }));
vi.mock("@/lib/projects/hilos", () => ({ MAX_TEXTO_DEL_HILO: 100 }));
vi.mock("@/lib/projects/correos-del-proyecto", () => ({}));
vi.mock("@/lib/agent/turnos-desde-el-servidor", () => ({}));
vi.mock("@/lib/notifications/dispatch", () => ({}));

import { llaveDeLaCabecera } from "@/lib/movil/secreto";
import { whoInProject } from "./_comun";

const KEY = `olm_${"a".repeat(43)}`;
const ask = (authorization?: string) => whoInProject(new Request("http://x/", authorization ? { headers: { authorization } } : {}), "p1");

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset();
  m.auth.mockResolvedValue({ user: { id: "web", name: "Web" } });
  m.access.mockResolvedValue({ rol: "lector", duenoId: "o" });
  m.people.mockResolvedValue([{ name: " Ana ", email: "a@x" }]);
});

it("the app's key says who it is, with the name of their account", async () => {
  expect(llaveDeLaCabecera(`Bearer ${KEY}`)).toBe(KEY);
  m.byKey.mockResolvedValue("ana");
  expect(await ask(`Bearer ${KEY}`)).toMatchObject({ ok: true, userId: "ana", nombre: "Ana" });
  expect(m.access).toHaveBeenCalledWith("p1", "ana");
  expect(m.auth).not.toHaveBeenCalled();
  m.access.mockResolvedValue(null);
  expect((await ask(`Bearer ${KEY}`)) as { respuesta: Response }).toMatchObject({ ok: false, respuesta: { status: 404 } });
});

it("🔴 a bad key is nobody, even beside a session", async () => {
  m.byKey.mockResolvedValue(null);
  for (const bad of [`Bearer ${KEY}`, "Bearer x"]) expect(await ask(bad)).toMatchObject({ ok: false, respuesta: { status: 401 } });
  expect(m.auth).not.toHaveBeenCalled();
});

it("without a key, the web's session as before", async () => {
  expect(await ask()).toMatchObject({ ok: true, userId: "web", nombre: "Web" });
});
