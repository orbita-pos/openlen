import { describe, expect, it } from "vitest";
import type { MensajeDelHistorial } from "@/lib/agent/transcripcion";
import { leyoLaPagina } from "./mensaje-de-juan";

const conBash = (command: string): MensajeDelHistorial[] =>
  [{ role: "assistant", functionCalls: [{ name: "bash", args: { command } }] }] as unknown as MensajeDelHistorial[];

describe("leyoLaPagina — la terminal también mira la página", () => {
  it("la búsqueda de Len-vs-Opus (04/12) sobre /index.html cuenta como mirarla", () => {
    expect(leyoLaPagina({ herramientas: ["list_messages", "bash", "draft_reply"], traza: conBash('grep -rin "domingo\|horario\|abrimos" /index.html | head -30') })).toBe(true);
    expect(leyoLaPagina({ herramientas: ["bash"], traza: conBash("sed -n 1,80p /index.html") })).toBe(true);
  });
  it("un comando que no lee la página, no", () => {
    expect(leyoLaPagina({ herramientas: ["bash"], traza: conBash("ls /") })).toBe(false);
    expect(leyoLaPagina({ herramientas: ["bash"], traza: conBash("git status") })).toBe(false);
  });
  it("sin traza, como al validar, sólo cuentan las herramientas de lectura", () => {
    expect(leyoLaPagina({ herramientas: ["list_messages", "draft_reply"], traza: [] })).toBe(false);
    expect(leyoLaPagina({ herramientas: ["Grep"], traza: [] })).toBe(true);
  });
});
