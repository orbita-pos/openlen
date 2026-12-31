import { describe, expect, it } from "vitest";
import {
  CWD,
  ficherosDelSitio,
  leerFichero,
  pageOfAddress,
  paginaDeRuta,
  resolverRuta,
  rutaDePagina,
  rutaRelativa,
  sugerirRuta,
} from "./sitio";

describe("pageOfAddress", () => {
  const site = { html: "<p>home</p>", pages: { property: { html: "<p>p</p>" } } } as unknown as Parameters<typeof pageOfAddress>[0];
  it("🔴 the address a visitor opens names its file, and keeps what follows it", () => {
    const file = "/property/index.html";
    expect(pageOfAddress(site, "/property/?id=3#rooms")).toEqual({ filePath: file, address: "?id=3#rooms" });
    expect(pageOfAddress(site, "/property?id=3")).toEqual({ filePath: file, address: "?id=3" });
    expect(pageOfAddress(site, "/property/index.html?id=3")).toEqual({ filePath: file, address: "?id=3" });
    expect(pageOfAddress(site, "/property/")).toEqual({ filePath: file, address: "" });
    expect(pageOfAddress(site, "/?q=teddy")).toEqual({ filePath: "/index.html", address: "?q=teddy" });
    // With no path, the page is the caller's; and what doesn't exist comes back as asked, to be told.
    expect(pageOfAddress(site, "?id=3")).toEqual({ filePath: "", address: "?id=3" });
    expect(pageOfAddress(site, "/nope/")).toEqual({ filePath: "/nope/", address: "" });
  });
});

// Phase 4B: as Claude Code shows a file outside its working directory (Glob and Grep on another folder, measured
// 09/11): by its absolute path. The person's home is not the project's folder.
describe("rutaRelativa", () => {
  it("a path outside the working directory stays absolute, as Claude Code shows it", () => {
    expect(rutaRelativa("/home/user/.assistant/projects/p2/index.html")).toBe("/home/user/.assistant/projects/p2/index.html");
    expect(rutaRelativa("/menu/index.html")).toBe("menu/index.html");
  });
});

// El sitio, visto como ficheros: el MISMO árbol que escribe `publishToDir`
// (`index.html` y `<slug>/index.html`). Los ficheros viven en Postgres; esto es
// sólo la forma de nombrarlos.

const DATA = {
  html: "<html><body>home</body></html>",
  pages: {
    menu: { html: "<html><body>menu</body></html>" },
    contacto: { html: "<html><body>contacto</body></html>" },
  },
};

describe("rutas del sitio", () => {
  it("la home es /index.html y cada página su <slug>/index.html", () => {
    expect(rutaDePagina(null)).toBe("/index.html");
    expect(rutaDePagina("menu")).toBe("/menu/index.html");
  });

  it("la carpeta de trabajo es la raíz del sitio", () => {
    expect(CWD).toBe("/");
  });

  it("resuelve rutas relativas contra la raíz, como Claude Code", () => {
    expect(resolverRuta("index.html")).toBe("/index.html");
    expect(resolverRuta("./menu/index.html")).toBe("/menu/index.html");
    expect(resolverRuta("/menu//index.html")).toBe("/menu/index.html");
    expect(resolverRuta("menu\\index.html")).toBe("/menu/index.html");
    expect(resolverRuta("/menu/../index.html")).toBe("/index.html");
  });

  it("de una ruta sale su página, y lo que no es una página no es un fichero del sitio", () => {
    expect(paginaDeRuta("/index.html")).toEqual({ page: null });
    expect(paginaDeRuta("/menu/index.html")).toEqual({ page: "menu" });
    expect(paginaDeRuta("/menu.html")).toBeNull();
    expect(paginaDeRuta("/a/b/index.html")).toBeNull();
    expect(paginaDeRuta("/styles.css")).toBeNull();
  });

  it("lista los ficheros que existen: la home primero y las páginas por orden", () => {
    expect(ficherosDelSitio(DATA)).toEqual([
      "/index.html",
      "/contacto/index.html",
      "/menu/index.html",
    ]);
  });

  it("un proyecto sin home no tiene /index.html", () => {
    expect(ficherosDelSitio({ pages: { menu: { html: "x" } } })).toEqual(["/menu/index.html"]);
  });

  it("lee el contenido de un fichero, o null si no existe", () => {
    expect(leerFichero(DATA, "/index.html")).toBe(DATA.html);
    expect(leerFichero(DATA, "/menu/index.html")).toBe(DATA.pages.menu.html);
    expect(leerFichero(DATA, "/nosotros/index.html")).toBeNull();
    expect(leerFichero(DATA, "/menu.html")).toBeNull();
  });

  it("sugiere el fichero que seguramente quiso decir (el «Did you mean» de Claude Code)", () => {
    const ficheros = ficherosDelSitio(DATA);
    expect(sugerirRuta("/menu.html", ficheros)).toBe("/menu/index.html");
    expect(sugerirRuta("/menu", ficheros)).toBe("/menu/index.html");
    expect(sugerirRuta("/menu/", ficheros)).toBe("/menu/index.html");
    expect(sugerirRuta("/Menu/index.html", ficheros)).toBe("/menu/index.html");
    expect(sugerirRuta("/home/index.html", ficheros)).toBe("/index.html");
    expect(sugerirRuta("/nosotros/index.html", ficheros)).toBeUndefined();
  });
});
