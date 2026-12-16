import { describe, expect, it } from "vitest";
import { coercerEntradaWrite, planearWrite } from "./write";
import type { Leidos } from "./read";
import { MANUAL_SOLO_LECTURA } from "./manual";

// El contrato de Write de Claude Code: ver plans/len-2/ficheros-plan.md §A.

const NOTA_ESTADO = " (what you sent is exactly what was saved: no need to Read it again)";

function sitio(ficheros: Record<string, string>) {
  return { contenido: (ruta: string) => ficheros[ruta] ?? null, ficheros: Object.keys(ficheros) };
}

function leido(ruta: string, contenido: string): Leidos {
  return new Map([[ruta, { instantanea: contenido, offset: 1, limit: undefined }]]);
}

describe("Write", () => {
  it("🔴 /AGENTS.md es de solo lectura, aunque se haya leído", () => {
    const r = planearWrite({ file_path: "/AGENTS.md", content: "otra cosa" }, sitio({ "/AGENTS.md": "# manual" }), leido("/AGENTS.md", "# manual"));
    expect(r).toMatchObject({ ok: false, resultado: { error: MANUAL_SOLO_LECTURA } });
  });

  // 27/10: the same refusal guards OpenLen's skills; it says so, and where the user's own skill goes.
  it("🔴 /.openlen/skills is read-only too, and the refusal names it", () => {
    const r = planearWrite({ file_path: "/.openlen/skills/pdf/forms.md", content: "x" }, sitio({ "/index.html": "x" }), new Map());
    expect(r).toMatchObject({ ok: false, resultado: { error: MANUAL_SOLO_LECTURA } });
    expect(MANUAL_SOLO_LECTURA).toContain("/.openlen/skills");
    expect(MANUAL_SOLO_LECTURA).toContain("/.len/skills/<name>/SKILL.md");
  });

  it("un fichero nuevo se crea sin haber leído nada", () => {
    const r = planearWrite({ file_path: "/nosotros/index.html", content: "<h1>Nosotros</h1>" }, sitio({ "/index.html": "x" }), new Map());
    if (!r.ok) throw new Error(r.resultado.texto);
    expect(r).toMatchObject({ ruta: "/nosotros/index.html", contenido: "<h1>Nosotros</h1>", crea: true });
    expect(r.respuesta({ guardadoIgual: true })).toBe(`Created /nosotros/index.html.${NOTA_ESTADO}`);
  });

  it("🔴 uno que existe no se sobrescribe sin haberlo leído", () => {
    const r = planearWrite({ file_path: "/index.html", content: "nuevo" }, sitio({ "/index.html": "viejo" }), new Map());
    expect(r).toMatchObject({
      ok: false,
      resultado: { texto: "<tool_use_error>You have not read this file in this conversation. Read it before changing it.</tool_use_error>" },
    });
  });

  it("ni con una vista parcial", () => {
    const leidos: Leidos = new Map([["/index.html", { instantanea: "viejo", offset: 1, limit: 1, vistaParcial: true }]]);
    const r = planearWrite({ file_path: "/index.html", content: "nuevo" }, sitio({ "/index.html": "viejo" }), leidos);
    expect(r).toMatchObject({ ok: false, resultado: { error: "You have not read this file in this conversation. Read it before changing it." } });
  });

  it("🔴 ni si cambió desde que lo leyó (aquí no hay recuperación, a diferencia de Edit)", () => {
    const r = planearWrite({ file_path: "/index.html", content: "nuevo" }, sitio({ "/index.html": "lo del dueño" }), leido("/index.html", "viejo"));
    expect(r).toMatchObject({
      ok: false,
      resultado: { error: "This file changed after you read it (the user may have edited it). Read it again before changing it." },
    });
  });

  it("leído y sin cambios: lo reescribe entero", () => {
    const r = planearWrite({ file_path: "/index.html", content: "nuevo" }, sitio({ "/index.html": "viejo" }), leido("/index.html", "viejo"));
    if (!r.ok) throw new Error(r.resultado.texto);
    expect(r).toMatchObject({ contenido: "nuevo", crea: false });
    expect(r.respuesta({ guardadoIgual: true })).toBe(`Replaced the whole content of /index.html.${NOTA_ESTADO}`);
    expect(r.respuesta({ guardadoIgual: false })).toBe("Replaced the whole content of /index.html.");
  });

  it("los CRLF del fichero no cuentan como un cambio del dueño", () => {
    const r = planearWrite({ file_path: "/index.html", content: "nuevo" }, sitio({ "/index.html": "a\r\nb" }), leido("/index.html", "a\nb"));
    expect(r.ok).toBe(true);
  });

  // LA CARPETA (pieza 9 de Len 2.5): además de las páginas, el proyecto lleva
  // ficheros de texto como cualquier proyecto de Vercel. Lo que no cabe en ella
  // se dice con su motivo.
  it("🔴 un fichero de la carpeta (/styles.css, /js/app.js) sí se crea", () => {
    for (const file_path of ["/styles.css", "/js/app.js", "/data/menu.json"]) {
      const r = planearWrite({ file_path, content: "x" }, sitio({ "/index.html": "x" }), new Map());
      expect(r, file_path).toMatchObject({ ok: true, ruta: file_path, crea: true });
    }
  });

  // Como en un disco (spec local 2026-10-28-ficheros-al-nivel-de-claude-code): Write escribe texto en
  // cualquier ruta que no sea reservada, como el de Claude Code. Antes la carpeta sólo admitía texto web.
  it("cualquier ruta del proyecto se crea, como en un disco", () => {
    for (const ruta of ["/logo.png", "/scripts/build.py", "/.well-known/security.txt"]) {
      const r = planearWrite({ file_path: ruta, content: "x" }, sitio({ "/index.html": "x" }), new Map());
      expect(r, ruta).toMatchObject({ ok: true, ruta, crea: true });
    }
  });

  it("lo que no es del proyecto no se crea y dice por qué", () => {
    const r = planearWrite({ file_path: "/.git/config", content: "x" }, sitio({ "/index.html": "x" }), new Map());
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.resultado.texto.startsWith("<tool_use_error>Cannot create /.git/config: ")).toBe(true);
    expect(r.resultado.texto).toContain("it is git's own folder");
  });

  // El backend del proyecto (plans/pages-backend/design.md): sus migraciones son
  // ficheros como en cualquier proyecto con la CLI de Supabase.
  it("🔴 una migración de Supabase sí se crea", () => {
    const r = planearWrite(
      { file_path: "/supabase/migrations/20261004120000_init.sql", content: "create table t (id int);" },
      sitio({ "/index.html": "x" }),
      new Map(),
    );
    expect(r).toMatchObject({ ok: true, ruta: "/supabase/migrations/20261004120000_init.sql", crea: true });
  });

  it("BRAZO DE CONTROL: fuera de /supabase/, un .sql es un fichero más (no una migración)", () => {
    const r = planearWrite({ file_path: "/migrations/x.sql", content: "x" }, sitio({ "/index.html": "x" }), new Map());
    expect(r).toMatchObject({ ok: true, ruta: "/migrations/x.sql", crea: true });
  });

  it("un .html suelto es un fichero que se publica tal cual, no una página", () => {
    const r = planearWrite({ file_path: "/menu.html", content: "x" }, sitio({ "/index.html": "x" }), new Map());
    expect(r).toMatchObject({ ok: true, ruta: "/menu.html", crea: true });
  });

  it("en /ajustes/proyecto.json devuelve aviso accionable indicando editarlo por bash", () => {
    const r = planearWrite(
      { file_path: "/ajustes/proyecto.json", content: '{"titulo":"Mi App"}' },
      sitio({ "/index.html": "x" }),
      new Map(),
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.resultado.texto).toContain("virtual project settings file");
    expect(r.resultado.texto).toContain("through bash");
  });
});

describe("Write: los nombres de parámetro de otros modelos", () => {
  it("path y file_text, con la nota que lo explica", () => {
    expect(coercerEntradaWrite({ path: "/a/index.html", file_text: "x", description: "d" })).toEqual({
      entrada: { file_path: "/a/index.html", content: "x" },
      nota:
        "Note: Write takes `file_path` and `content`. `path` was taken as `file_path`. `file_text` was taken as `content`. `description` is not a parameter and was left out.",
    });
  });

  it("con los nombres buenos, sin nota", () => {
    expect(coercerEntradaWrite({ file_path: "/index.html", content: "x" })).toEqual({
      entrada: { file_path: "/index.html", content: "x" },
    });
  });

  it("si vienen file_text Y file_content no adivina cuál era el contenido", () => {
    expect(coercerEntradaWrite({ file_path: "/index.html", file_text: "a", file_content: "b" }).entrada.content).toBe("");
  });
});
