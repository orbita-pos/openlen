// lib/len-bench/navegador.test.ts
import { describe, expect, it } from "vitest";
import type { Page } from "puppeteer";
import { cerrarPestana, gradeSurvivingChromium } from "./navegador";

const nunca = () => new Promise<never>(() => {});

describe("cerrarPestana — no se cuelga, pase lo que pase en la pestaña", () => {
  it("vuelve aunque quitar la intercepción no vuelva nunca (visto el 23/09: tras enviar un formulario publicado)", async () => {
    const hechos: string[] = [];
    const page = {
      setRequestInterception: nunca,
      goto: async () => void hechos.push("about:blank"),
      close: async () => void hechos.push("cerrada"),
    } as unknown as Page;
    const t0 = Date.now();
    await cerrarPestana(page, 100);
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(hechos).toEqual(["about:blank", "cerrada"]);
  });
  it("vuelve aunque ningún paso vuelva", async () => {
    const page = { setRequestInterception: nunca, goto: nunca, close: nunca } as unknown as Page;
    const t0 = Date.now();
    await cerrarPestana(page, 100);
    expect(Date.now() - t0).toBeLessThan(2_000);
  });
});

describe("gradeSurvivingChromium — a Chromium that dies is never the page's failure", () => {
  const dies = (times: number, message: string) => {
    let calls = 0;
    let relaunched = 0;
    return {
      run: () =>
        gradeSurvivingChromium({
          grade: async () => {
            if (calls++ < times) throw new Error(message);
            return "graded";
          },
          alive: () => true,
          relaunch: async () => void relaunched++,
        }),
      relaunched: () => relaunched,
    };
  };
  it("grades again when the frame went away, also twice in a row (31/12)", async () => {
    const o = dies(2, "Navigating frame was detached");
    expect(await o.run()).toBe("graded");
    expect(o.relaunched()).toBe(2);
  });
  it("gives up after the second one", async () => {
    await expect(dies(3, "Connection closed.").run()).rejects.toThrow("Connection closed");
  });
  it("a failure of the grader itself is not repeated", async () => {
    const o = dies(1, "x is not a function");
    await expect(o.run()).rejects.toThrow("x is not a function");
    expect(o.relaunched()).toBe(0);
  });
});
