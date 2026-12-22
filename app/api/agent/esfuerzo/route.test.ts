import { describe, expect, it, vi, beforeEach } from "vitest";

// LA RUTA QUE LE FALTABA A LA COLUMNA. `users.agentEffort` nació con lector
// (`esfuerzo-guardado.ts`) y sin ESCRITOR — la forma exacta de
// [[la-palanca-que-no-vuelve-a-ningun-sitio]]. Lo que estas pruebas sujetan es
// lo que hace que la columna signifique algo: que valide contra el MISMO
// vocabulario que lee el turno, y que `auto` se guarde como NULL en vez de
// como la cadena "auto" (dos valores para un solo estado).

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  guardado: vi.fn(),
  plan: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("drizzle-orm", () => ({ eq: (l: unknown, r: unknown) => ({ op: "eq", l, r }) }));
vi.mock("@/lib/agent/esfuerzo-guardado", () => ({ getEsfuerzoGuardado: mocks.guardado }));
vi.mock("@/lib/limits", () => ({ getUserPlan: mocks.plan }));
vi.mock("@/lib/db", () => ({
  db: { update: () => ({ set: mocks.set }) },
  schema: { users: { id: "users.id", agentEffort: "users.agentEffort" } },
}));

import { GET, PUT } from "./route";
import { NIVEL_POR_DEFECTO } from "@/lib/agent/esfuerzo";

const pide = (body: unknown) =>
  new Request("http://x/api/agent/esfuerzo", { method: "PUT", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "u1" } });
  mocks.set.mockImplementation(() => ({ where: mocks.where }));
  mocks.where.mockResolvedValue(undefined);
  mocks.guardado.mockResolvedValue(null);
  mocks.plan.mockResolvedValue("max");
});

const read = () => GET(new Request("http://x/api/agent/esfuerzo"));

describe("PUT /api/agent/esfuerzo", () => {
  it("guarda un nivel del vocabulario", async () => {
    const res = await PUT(pide({ esfuerzo: "xhigh" }));
    expect(res.status).toBe(200);
    expect(mocks.set).toHaveBeenCalledWith({ agentEffort: "xhigh" });
  });

  // `auto` es «no eligió», que es lo que NULL ya significa en esa columna.
  // Guardar la cadena obligaría al lector a tratar dos valores como un estado.
  it("`auto` se guarda como NULL, no como la cadena", async () => {
    await PUT(pide({ esfuerzo: "auto" }));
    expect(mocks.set).toHaveBeenCalledWith({ agentEffort: null });
  });

  it("un valor fuera del vocabulario se RECHAZA y no escribe", async () => {
    const res = await PUT(pide({ esfuerzo: "none" }));
    expect(res.status).toBe(400);
    expect(mocks.set).not.toHaveBeenCalled();
  });

  // BRAZO DE CONTROL del de arriba: que rechace `none` no puede ser porque
  // rechace todo. `max` es el nivel NUEVO de la escalera y tiene que entrar.
  it("BRAZO DE CONTROL: `max` sí entra", async () => {
    const res = await PUT(pide({ esfuerzo: "max" }));
    expect(res.status).toBe(200);
    expect(mocks.set).toHaveBeenCalledWith({ agentEffort: "max" });
  });

  it("sin sesión no escribe nada", async () => {
    mocks.auth.mockResolvedValue(null);
    const res = await PUT(pide({ esfuerzo: "low" }));
    expect(res.status).toBe(401);
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("un cuerpo que no es JSON da 400 en vez de reventar", async () => {
    const res = await PUT(
      new Request("http://x/api/agent/esfuerzo", { method: "PUT", body: "{no" }),
    );
    expect(res.status).toBe(400);
  });
});

describe("GET /api/agent/esfuerzo", () => {
  it("sin preferencia contesta `auto` y dice a qué resuelve", async () => {
    const res = await read();
    expect(await res.json()).toMatchObject({ esfuerzo: "auto", resuelveA: NIVEL_POR_DEFECTO });
  });

  it("con preferencia guardada, la devuelve", async () => {
    mocks.guardado.mockResolvedValue("low");
    expect(await (await read()).json()).toMatchObject({ esfuerzo: "low" });
  });

  // El selector «Len / Len Dynamis» sólo se pinta si esto dice que sí: con la
  // terminal apagada la ruta convertiría Dynamis en Len, y ofrecerlo mentiría.
  it("ofrece Len Dynamis sólo con la terminal encendida, desbloqueado desde Max y bloqueado en Gratis/Pro", async () => {
    vi.stubEnv("OPENLEN_TERMINAL", "1");
    vi.stubEnv("OPENLEN_DYNAMIS", "1");
    vi.stubEnv("OPENLEN_SANDBOX_ONLY_USERS", "");
    vi.stubEnv("OPENLEN_ODYSSEY_ONLY_USERS", "");
    mocks.plan.mockResolvedValueOnce("max");
    expect(await (await read()).json()).toMatchObject({ dynamis: true, dynamisLocked: false });
    mocks.plan.mockResolvedValueOnce("ultra");
    expect(await (await read()).json()).toMatchObject({ dynamis: true, dynamisLocked: false });
    mocks.plan.mockResolvedValueOnce("pro");
    expect(await (await read()).json()).toMatchObject({ dynamis: true, dynamisLocked: true });
    mocks.plan.mockResolvedValueOnce("free");
    expect(await (await read()).json()).toMatchObject({ dynamis: true, dynamisLocked: true });
    // Encendida por defecto desde N45: apagarla es el literal "0".
    vi.stubEnv("OPENLEN_TERMINAL", "0");
    expect(await (await read()).json()).toMatchObject({ dynamis: false, dynamisLocked: false });
    vi.unstubAllEnvs();
  });

  // 🔴 APARCADO (03/10/2026): la terminal de Len 2.5 en producción no puede
  // pintar el selector de Odyssey en el chat de todos.
  it("aparcado: con la terminal encendida pero sin OPENLEN_DYNAMIS=1, no lo ofrece", async () => {
    vi.stubEnv("OPENLEN_TERMINAL", "1");
    vi.stubEnv("OPENLEN_DYNAMIS", "");
    expect(await (await read()).json()).toMatchObject({ dynamis: false });
    vi.unstubAllEnvs();
  });

  // Len mini is born off (`lib/agent/len-mini.ts`): the picker may list it only where the server would
  // run it, so this answer and `modeOfTurn` read the same `miniAvailable`.
  describe("Len mini", () => {
    it("is offered to the account the deployment lists, and to nobody else", async () => {
      vi.stubEnv("OPENLEN_LEN_MINI", "");
      vi.stubEnv("OPENLEN_LEN_MINI_ONLY_USERS", "u0, u1");
      expect(await (await read()).json()).toMatchObject({ mini: true });
      mocks.auth.mockResolvedValue({ user: { id: "u2" } });
      expect(await (await read()).json()).toMatchObject({ mini: false });
      vi.unstubAllEnvs();
    });

    it("is not offered when the deployment has not switched it on", async () => {
      vi.stubEnv("OPENLEN_LEN_MINI", "");
      vi.stubEnv("OPENLEN_LEN_MINI_ONLY_USERS", "");
      expect(await (await read()).json()).toMatchObject({ mini: false });
      vi.unstubAllEnvs();
    });

    it("is offered to every account with OPENLEN_LEN_MINI=1, whatever the plan", async () => {
      vi.stubEnv("OPENLEN_LEN_MINI", "1");
      vi.stubEnv("OPENLEN_LEN_MINI_ONLY_USERS", "");
      mocks.plan.mockResolvedValueOnce("free");
      expect(await (await read()).json()).toMatchObject({ mini: true });
      vi.unstubAllEnvs();
    });

    it("OPENLEN_LEN_MINI=0 is off for everyone, the list included", async () => {
      vi.stubEnv("OPENLEN_LEN_MINI", "0");
      vi.stubEnv("OPENLEN_LEN_MINI_ONLY_USERS", "u1");
      expect(await (await read()).json()).toMatchObject({ mini: false });
      vi.unstubAllEnvs();
    });
  });
});
