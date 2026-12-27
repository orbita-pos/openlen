// What a new version of the app has to be before anybody receives it, and the list that the app reads to know of it.
//   node scripts/release.mjs check <the list that is published, or a file that isn't there>
//   node scripts/release.mjs list <the installer> <its signature> <where to write the list>
import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const RELEASES = "https://github.com/orbita-pos/openlen/releases/download";
const numbers = (version) => {
  const found = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!found) throw new Error(`Not a version: ${version}`);
  return found.slice(1).map(Number);
};
export const isNewer = (one, other) => {
  const [a, b] = [numbers(one), numbers(other)];
  const at = a.findIndex((n, i) => n !== b[i]);
  return at !== -1 && a[at] > b[at];
};

/** The version to publish. Cargo.toml has it, and the rest must say the same. */
export function check({ cargo, pack, settings, published }) {
  const version = /^\[package\][^[]*?^version = "([^"]+)"/ms.exec(cargo)?.[1];
  numbers(version ?? "");
  if (JSON.parse(pack).version !== version) throw new Error(`package.json doesn't say ${version}, as Cargo.toml does`);
  const { pubkey, requireSignedVersion } = JSON.parse(settings).plugins.updater;
  if (!pubkey) throw new Error("tauri.conf.json has no key: see RELEASE.md");
  if (requireSignedVersion !== true) throw new Error("tauri.conf.json must have requireSignedVersion");
  if (published) {
    const last = JSON.parse(published).version;
    if (!isNewer(version, last)) throw new Error(`${version} isn't newer than ${last}, which is published`);
  }
  return version;
}

/** As the app does it: signed with that key, for that version. An app that has another key would never change again. */
export function isSigned({ file, signature, pubkey, version }) {
  const lines = (text) => Buffer.from(text.trim(), "base64").toString("utf8").split(/\r?\n/);
  const key = Buffer.from(lines(pubkey)[1] ?? "", "base64");
  const [, own, comment = "", all] = lines(signature);
  const sign = Buffer.from(own ?? "", "base64");
  if (key.length !== 42 || sign.length !== 74 || !key.subarray(2, 10).equals(sign.subarray(2, 10))) return false;
  const what = sign.subarray(0, 2).toString() === "ED" ? createHash("blake2b512").update(file).digest() : file;
  const said = comment.replace(/^trusted comment: /, "");
  const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), key.subarray(10)]);
  const good = createPublicKey({ key: spki, format: "der", type: "spki" });
  return verify(null, what, good, sign.subarray(10))
    && verify(null, Buffer.concat([sign.subarray(10), Buffer.from(said)]), good, Buffer.from(all ?? "", "base64"))
    && said.split("\t").includes(`version:${version}`);
}

export const list = ({ version, name, signature, date }) => ({
  version,
  pub_date: date.toISOString(),
  platforms: { "windows-x86_64": { url: `${RELEASES}/len-desktop-v${version}/${name}`, signature: signature.trim() } },
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [what, ...args] = process.argv.slice(2);
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const settings = read("src-tauri/tauri.conf.json");
  const own = { cargo: read("src-tauri/Cargo.toml"), pack: read("package.json"), settings };
  if (what === "check") {
    process.stdout.write(check({ ...own, published: args[0] && existsSync(args[0]) ? readFileSync(args[0], "utf8") : null }));
  } else if (what === "list") {
    const [installer, sig, out] = args;
    const version = check({ ...own, published: null });
    const signature = readFileSync(sig, "utf8");
    if (!isSigned({ file: readFileSync(installer), signature, pubkey: JSON.parse(settings).plugins.updater.pubkey, version })) {
      throw new Error("It isn't signed with the key that the app has, or not for this version");
    }
    writeFileSync(out, `${JSON.stringify(list({ version, name: basename(installer), signature, date: new Date() }), null, 2)}\n`);
  } else throw new Error("check, or list");
}
