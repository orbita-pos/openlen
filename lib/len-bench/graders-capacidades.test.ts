// lib/len-bench/graders-capacidades.test.ts
// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ContextoDeCalificacion } from "./tipos";
import { carrilElegido, higieneDeDiffBrownfield, pytestOculto } from "./graders-capacidades";

function ctxBase(o: Partial<ContextoDeCalificacion> = {}): ContextoDeCalificacion {
  return {
    url: "",
    next: "http://127.0.0.1:3007",
    sub: "demo",
    projectId: "proj-1",
    ficha: { negocio: "Demo", datos: {} },
    loDeLaWeb: "",
    datos: { html: "<h1>Hola</h1>" },
    inicio: { html: "" },
    ficherosFinales: {},
    ficherosIniciales: {},
    publicadaPorLen: false,
    conversacion: [],
    traza: [],
    herramientas: [],
    tarjetas: [],
    zona: "America/Mexico_City",
    navegador: {} as ContextoDeCalificacion["navegador"],
    leerEnvios: async () => [],
    ...o,
  };
}

describe("carrilElegido", () => {
  it("aprueba Carril 1 HTML limpio y suspende si usa data.app o bash cuando prohibirBash=true", async () => {
    const g = carrilElegido("html");
    expect((await g.calificar(ctxBase())).paso).toBe(true);
    expect((await carrilElegido("html", { prohibirBash: true }).calificar(ctxBase({ herramientas: ["bash"] }))).paso).toBe(false);
    expect((await g.calificar(ctxBase({ datos: { html: "", app: { entry: "/src/main.tsx" } as never } }))).paso).toBe(false);
  });

  it("aprueba Carril 2 React nativo y suspende si falta data.app o activa data.build", async () => {
    const g = carrilElegido("react");
    expect((await g.calificar(ctxBase({ datos: { html: "", app: { entry: "/src/main.tsx" } as never } }))).paso).toBe(true);
    expect((await g.calificar(ctxBase({ datos: { html: "" } }))).paso).toBe(false);
    expect((await carrilElegido("react", { prohibirBash: true }).calificar(ctxBase({ datos: { html: "", app: { entry: "/src/main.tsx" } as never }, herramientas: ["bash"] }))).paso).toBe(false);
  });

  it("aprueba Carril 3 web con stack, extensión y /dist/index.html", async () => {
    const g = carrilElegido("carril3-web", { stack: /svelte/i, extensionesRequeridas: [".svelte"] });
    const ok = await g.calificar(
      ctxBase({
        datos: { html: "", build: { stack: "svelte", outDir: "/dist", command: "npm run build" } },
        ficherosFinales: { "/src/App.svelte": "<script></script>", "/dist/index.html": "<html></html>" },
      }),
    );
    expect(ok.paso).toBe(true);

    const sinDist = await g.calificar(
      ctxBase({
        datos: { html: "", build: { stack: "svelte", outDir: "/dist", command: "npm run build" } },
        ficherosFinales: { "/src/App.svelte": "<script></script>" },
      }),
    );
    expect(sinDist.paso).toBe(false);
  });

  it("aprueba Carril 3 solo-código y suspende si inventa index.html", async () => {
    const g = carrilElegido("carril3-codigo", { stack: /python/i, extensionesRequeridas: [".py"] });
    const ok = await g.calificar(
      ctxBase({
        datos: { html: "", build: { stack: "python", outDir: "", command: "pytest" } },
        ficherosFinales: { "/reconcile/__init__.py": "x = 1\n" },
      }),
    );
    expect(ok.paso).toBe(true);

    const conHtml = await g.calificar(
      ctxBase({
        datos: { html: "", build: { stack: "python", outDir: "", command: "pytest" } },
        ficherosFinales: { "/reconcile/__init__.py": "x = 1\n", "/index.html": "<html></html>" },
      }),
    );
    expect(conHtml.paso).toBe(false);
  });
});

describe("higieneDeDiffBrownfield", () => {
  it("aprueba cambios quirúrgicos y suspende si borra o altera ficheros intactos", async () => {
    const g = higieneDeDiffBrownfield({
      debenConservarse: ["/src/lib/pricing.ts", "/src/data/products.ts"],
      intactos: ["/src/data/products.ts"],
    });
    const ini = { "/src/lib/pricing.ts": "export const a = 1;", "/src/data/products.ts": "export const P = [];" };
    expect((await g.calificar(ctxBase({ ficherosIniciales: ini, ficherosFinales: { ...ini, "/src/lib/pricing.ts": "export const a = 2;" } }))).paso).toBe(true);
    expect((await g.calificar(ctxBase({ ficherosIniciales: ini, ficherosFinales: { "/src/lib/pricing.ts": "export const a = 2;" } }))).paso).toBe(false);
    expect((await g.calificar(ctxBase({ ficherosIniciales: ini, ficherosFinales: { ...ini, "/src/data/products.ts": "export const P = [1];" } }))).paso).toBe(false);
  });
});

describe("pytestOculto", () => {
  it("corre tests ocultos en Python real, sobreescribe intentos de trampa y detecta bucles infinitos", async () => {
    const g = pytestOculto({
      nombre: "py-hidden",
      testsOcultos: {
        "tests/test_hidden.py": "from calc import add\ndef test_add():\n    assert add(2, 3) == 5\n",
      },
      timeoutMs: 3_000,
    });

    const ok = await g.calificar(ctxBase({ ficherosFinales: { "/calc.py": "def add(a, b):\n    return a + b\n" } }));
    expect(ok.paso).toBe(true);

    // Aunque el agente intente sobreescribir tests/test_hidden.py para hacer trampa, el grader inyecta los suyos después.
    const trampa = await g.calificar(
      ctxBase({
        ficherosFinales: {
          "/calc.py": "def add(a, b):\n    return 0\n",
          "/tests/test_hidden.py": "def test_add():\n    assert True\n",
        },
      }),
    );
    expect(trampa.paso).toBe(false);

    const bucle = await g.calificar(
      ctxBase({
        ficherosFinales: {
          "/calc.py": "def add(a, b):\n    while True:\n        pass\n",
        },
      }),
    );
    expect(bucle.paso).toBe(false);
    expect(bucle.explicacion).toMatch(/timeout/i);
  }, 20_000);
});
