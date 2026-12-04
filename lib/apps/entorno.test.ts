// @vitest-environment node
// `import.meta.env` de una app por entorno (lib/apps/entorno.ts): las variables
// del dueño de ESE entorno, y lo de OpenLen encima.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/backend/registry", () => ({
  getBackendByProject: vi.fn(),
  projectUrl: (ref: string) => `https://${ref}.openlen.app`,
}));
vi.mock("@/lib/apps/env/store", () => ({ envVarsFor: vi.fn() }));

import { getBackendByProject } from "@/lib/backend/registry";
import { envVarsFor } from "@/lib/apps/env/store";
import { PLATFORM_ENV_NAMES } from "@/lib/apps/env/rules";
import { entornoPublicoDeLaApp, platformEnv } from "./entorno";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://openlen.com");
  vi.mocked(getBackendByProject).mockResolvedValue({ ref: "abc", publishableKey: "sb_publishable_x" } as never);
  vi.mocked(envVarsFor).mockReset();
  vi.mocked(envVarsFor).mockImplementation(
    async (_id, target): Promise<Record<string, string>> =>
      target === "draft" ? { VITE_STRIPE: "pk_test_1", VITE_SUPABASE_URL: "no-puede" } : { VITE_STRIPE: "pk_live_1" },
  );
});

describe("entornoPublicoDeLaApp", () => {
  it("cada entorno con lo suyo, y lo de OpenLen encima", async () => {
    expect(await entornoPublicoDeLaApp("p1", "draft")).toEqual({
      VITE_STRIPE: "pk_test_1",
      VITE_SUPABASE_URL: "https://abc.openlen.app",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
      VITE_SUPABASE_ANON_KEY: "sb_publishable_x",
      VITE_OPENLEN_FORM_URL: "https://openlen.com/api/f/_draft",
    });
    expect((await entornoPublicoDeLaApp("p1", "production")).VITE_STRIPE).toBe("pk_live_1");
    expect(envVarsFor).toHaveBeenCalledWith("p1", "production");
  });

  it("con las del dueño ya leídas, no vuelve a la base", async () => {
    expect((await entornoPublicoDeLaApp("p1", "production", { VITE_X: "1" })).VITE_X).toBe("1");
    expect(envVarsFor).not.toHaveBeenCalled();
  });

  it("sin backend, sólo las del dueño", async () => {
    vi.mocked(getBackendByProject).mockResolvedValue(null);
    expect(await entornoPublicoDeLaApp("p1", "production")).toEqual({ VITE_STRIPE: "pk_live_1", VITE_OPENLEN_FORM_URL: "https://openlen.com/api/f/_draft" });
  });

  // Los formularios de la app llegan a la bandeja SÓLO desde la publicada: el
  // lienzo y los ojos mandan al endpoint que no guarda nada (lib/apps/form-url.ts).
  it("el formulario va a la bandeja del subdominio sólo al publicarlo", async () => {
    expect((await entornoPublicoDeLaApp("p1", "production", undefined, { sub: "horno" })).VITE_OPENLEN_FORM_URL).toBe("https://openlen.com/api/f/horno");
    expect((await entornoPublicoDeLaApp("p1", "draft", undefined, { sub: "horno" })).VITE_OPENLEN_FORM_URL).toBe("https://openlen.com/api/f/_draft");
  });

  it("los nombres de OpenLen son los reservados", async () => {
    const keys = [...Object.keys(await platformEnv("p1")), "VITE_OPENLEN_FORM_URL"];
    expect(keys.sort()).toEqual([...PLATFORM_ENV_NAMES].sort());
  });
});
