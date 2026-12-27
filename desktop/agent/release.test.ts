import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { check, isNewer, isSigned, list } from "../scripts/release.mjs";

const at = (path: string) => new URL(`../src-tauri/${path}`, import.meta.url);
const cargo = '[package]\nname = "len-desktop"\nversion = "0.3.0"\n\n[dependencies]\nserde = { version = "1" }\n';
const pack = '{"version":"0.3.0"}';
const settings = JSON.stringify({ plugins: { updater: { pubkey: "a key", requireSignedVersion: true } } });

it("only a newer version is published, and only if everything says it", () => {
  const good = { cargo, pack, settings, published: '{"version":"0.2.9"}' };
  expect(check(good)).toBe("0.3.0");
  expect(check({ ...good, published: null })).toBe("0.3.0");
  expect(() => check({ ...good, pack: '{"version":"0.2.9"}' })).toThrow("package.json");
  for (const version of ["0.3.0", "0.10.0"]) expect(() => check({ ...good, published: JSON.stringify({ version }) })).toThrow("isn't newer");
  expect(() => check({ ...good, settings: settings.replace("a key", "") })).toThrow("no key");
  expect(() => check({ ...good, settings: settings.replace("true", "false") })).toThrow("requireSignedVersion");
  expect([isNewer("0.10.0", "0.9.9"), isNewer("1.0.0", "0.99.0"), isNewer("0.9.9", "0.10.0")]).toEqual([true, true, false]);
});

it("this app says the same version everywhere", () => {
  const read = (path: string) => readFileSync(at(path), "utf8");
  const own = JSON.parse(read("tauri.conf.json"));
  own.plugins.updater.pubkey ||= "none yet";
  const lock = JSON.parse(read("../package-lock.json"));
  const version = check({ cargo: read("Cargo.toml"), pack: read("../package.json"), settings: JSON.stringify(own), published: null });
  expect([lock.version, lock.packages[""].version]).toEqual([version, version]);
  expect(read("Cargo.lock")).toContain(`name = "len-desktop"\nversion = "${version}"`);
});

it("knows what the app would take, with the same files as its tests", () => {
  const read = (name: string) => readFileSync(at(`tests/updates/${name}`));
  const good = { file: read("new.bin"), signature: read("new.bin.sig").toString(), pubkey: read("key.pub").toString(), version: "9.0.0" };
  expect(isSigned(good)).toBe(true);
  expect(isSigned({ ...good, file: Buffer.from("another thing") })).toBe(false);
  expect(isSigned({ ...good, version: "9.9.9" })).toBe(false);
  const key = Buffer.from(good.pubkey, "base64").toString().split("\n");
  const other = Buffer.from(key[1]!, "base64");
  other[20]! ^= 1;
  expect(isSigned({ ...good, pubkey: Buffer.from([key[0], other.toString("base64")].join("\n")).toString("base64") })).toBe(false);
});

it("the list says where each version is", () => {
  const its = list({ version: "0.3.0", name: "Len-Desktop-0.3.0-setup.exe", signature: "abc\n", date: new Date(0) });
  expect(its.version).toBe("0.3.0");
  expect(its.platforms["windows-x86_64"]).toEqual({ url: "https://github.com/orbita-pos/openlen/releases/download/len-desktop-v0.3.0/Len-Desktop-0.3.0-setup.exe", signature: "abc" });
});
