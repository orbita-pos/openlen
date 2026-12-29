// @vitest-environment node
// The published app's screens in a real Chromium: a shell with no text whose script paints them, its links followed as a
// stranger, the login it is sent to read once, and nothing pressed.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { learnAppScreens, readAppScreens } from "./app-screens";

const APP = `<!doctype html><html><head><title>Agenda Lucas</title></head><body><div id="root"></div><script>
var S = {
  "": '<h1>Barbería Lucas</h1><p>Cortes desde $120</p><a href="#/horarios">Horarios</a> <a href="#/panel">Panel</a> <a href="#/oculta" style="display:none">x</a> <a href="https://example.com/#/fuera">Fuera</a><button onclick="document.title=\\'PRESSED\\'">Reservar</button>',
  "#/horarios": '<p>Lunes cerrado</p><a href="#/">Inicio</a><a href="#/login">Entrar</a>',
  "#/login": '<p>Entra con tu correo</p>'
};
function paint() { if (location.hash === "#/panel") { location.hash = "#/login"; return; } document.getElementById("root").innerHTML = S[location.hash === "#/" ? "" : location.hash] || "No existe"; }
addEventListener("hashchange", paint); setTimeout(paint, 100);
var host = document.createElement("div"); document.body.append(host); host.attachShadow({ mode: "open" }).innerHTML = "<p>Lucía AI</p>";
</script></body></html>`;

let server: http.Server;
let hostPort: string;
beforeAll(async () => {
  server = http.createServer((req, res) => {
    res.writeHead(req.url?.startsWith("/500") ? 500 : 200, { "content-type": "text/html; charset=utf-8" });
    res.end(APP);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  hostPort = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

const read = (path: string) => readAppScreens(`http://${hostPort}${path}`, { allowOrigins: [hostPort], settleMs: 200 });

describe("readAppScreens", () => {
  it("🔴 reads the first screen and the ones it links to, as a stranger; the login once, hidden and foreign links never", async () => {
    const screens = await read("/");
    expect(screens.map((s) => s.path)).toEqual(["/", "/#/horarios", "/#/login"]);
    expect(screens[0]).toMatchObject({ title: "Agenda Lucas", text: expect.stringContaining("Cortes desde $120") });
    expect(screens[1]!.text).toContain("Lunes cerrado");
    expect(JSON.stringify(screens)).not.toMatch(/PRESSED|No existe|Lucía AI/);
  }, 60_000);

  it("a site that doesn't answer says nothing", async () => {
    expect(await read("/500")).toEqual([]);
  }, 60_000);
});

describe("learnAppScreens", () => {
  it("🔴 saves what it read; a read that found nothing or failed keeps what she had, and never throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const save = vi.fn(async () => {});
    const one = [{ path: "/", title: "", text: "Hola" }];
    await learnAppScreens({ url: "u", save, read: async () => { throw new Error("no browser"); } });
    await learnAppScreens({ url: "u", save, read: async () => [] });
    expect(save).not.toHaveBeenCalled();
    await learnAppScreens({ url: "u", save, read: async () => one });
    expect(save).toHaveBeenCalledWith(one);
  });
});
