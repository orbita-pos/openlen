// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import JSZip from "jszip";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
import { transactionScope } from "@/lib/db/transaction-scope";
import { sha256, UPLOAD_PATH } from "@/lib/folder-upload/manifest";

const now = vi.hoisted(() => ({ user: "ana" as string | null, scope: null as unknown, access: "owner", installed: null as null | (() => Promise<void>), blobs: 0 }));
type Scope = ReturnType<typeof transactionScope>;
vi.mock("@/lib/db", async () => ({
  schema: await import("@/lib/db/schema"),
  get db() { return (now.scope as Scope).db; },
  inTransaction: (f: () => Promise<unknown>) => (now.scope as Scope).run(f),
  afterCommit: (f: () => void) => (now.scope as Scope).afterCommit(f),
}));
vi.mock("@/lib/movil/quien", () => ({ usuarioDeLaPeticion: async () => now.user }));
vi.mock("@/lib/ingestion/tope", () => ({ topeDeIngestion: async () => null }));
vi.mock("@/lib/projects/acceso", () => ({
  exigirAcceso: async () => (now.access === "owner" ? { duenoId: "ana", rol: "dueno" } : new Response(null, { status: now.access === "reader" ? 403 : 404 })),
}));
vi.mock("@/lib/files/blob", async () => ({
  putBlob: async (b: Uint8Array) => { now.blobs++; return { sha256: (await import("@/lib/folder-upload/manifest")).sha256(b), size: b.byteLength, gitOid: "b".repeat(40) }; },
}));
vi.mock("@/lib/agent/tools", async (real) => ({ ...(await real<object>()), realDeps: () => ({}) }));
vi.mock("@/lib/agent/herramientas-de-ficheros", async (real) => ({ ...(await real<object>()), installAfterTerminalSave: async () => { await now.installed?.(); } }));

const { POST, PUT } = await import("./route");

let pg: PGlite;
const create = (table: PgTable) => {
  const { name, columns, primaryKeys } = getTableConfig(table);
  const cols = columns.map((c) => `"${c.name}" ${c.getSQLType()}${c.primary ? " primary key" : ""}${/At$/.test(c.name) && c.notNull ? " default now()" : ""}`);
  return `create table "${name}" (${[...cols, ...primaryKeys.map((k) => `primary key (${k.columns.map((c) => `"${c.name}"`).join(",")})`)].join(",")});`;
};
const TABLES = [schema.projects, schema.projectFiles, schema.projectVersions, schema.projectFileVersions, schema.projectGitObjects] as PgTable[];
beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(TABLES.map(create).join("\n"));
});
beforeEach(async () => {
  Object.assign(now, { user: "ana", access: "owner", installed: null, blobs: 0 });
  vi.unstubAllEnvs();
  await pg.exec(`truncate ${TABLES.map((t) => `"${getTableConfig(t).name}"`).join(",")}`);
  now.scope = transactionScope(drizzle(pg, { schema }) as never);
});

type Files = Record<string, string | Uint8Array>;
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
async function send(files: Files, more: Record<string, string> = {}) {
  const zip = new JSZip();
  for (const [path, text] of Object.entries(files)) zip.file(path, text);
  const form = new FormData();
  form.set("file", new File([(await zip.generateAsync({ type: "uint8array" })) as BlobPart], "f.zip"));
  for (const [k, v] of Object.entries({ request: id(), title: "Mi café", ...more })) form.set(k, v);
  const res = await POST(new Request("https://openlen.test/api/projects/from-folder", { method: "POST", body: form }));
  return { status: res.status, ...((await res.json()) as { projectId: string; code?: string; errors: string[]; clash: string[]; suggested: string; title: string; subdomain: null; found: unknown }) };
}
const ask = async (project: string, files: Files, read = false) => {
  const body = JSON.stringify({ project, read, files: Object.fromEntries(Object.entries(files).map(([p, t]) => [`/${p}`, sha256(t)])) });
  return (await (await PUT(new Request("https://openlen.test/", { method: "PUT", body }))).json()) as Record<string, unknown>;
};
const data = async (project: string) => (await pg.query<{ data: Record<string, unknown> & { html: string; build?: object } }>(`select data from projects where id=$1`, [project])).rows[0]!.data;
const files = async (project: string) =>
  Object.fromEntries((await pg.query<{ path: string; content: string }>(`select path, content from "projectFiles" where "projectId"=$1`, [project])).rows.map((r) => [r.path, r.content]));
const edit = (project: string, path: string, text: string) => pg.query(`insert into "projectFiles" values ($1,$2,$3) on conflict ("projectId","path") do update set content=$3`, [project, path, text]);

const SITE: Files = { "index.html": "<h1>Café</h1>", "menu/index.html": "<h1>Menú</h1>", "css/a.css": "a{}", "img/ñ 1.png": new Uint8Array([137, 80, 0, 1]) };

describe("a folder, the first time", () => {
  it("becomes a project, as it is", async () => {
    const r = await send(SITE);
    expect(r).toMatchObject({ status: 200, title: "Mi café", suggested: "mi-cafe", subdomain: null, errors: [] });
    expect(await data(r.projectId)).toEqual({ html: "<h1>Café</h1>", pages: { menu: { html: "<h1>Menú</h1>" } } });
    expect(Object.keys(await files(r.projectId)).sort()).toEqual([UPLOAD_PATH, "/css/a.css", "/img/ñ 1.png"].sort());
    expect(await ask(r.projectId, SITE)).toMatchObject({ added: [], changed: [], gone: [], clash: {}, kept: [] });
  });

  it("🔴 sent again after a cut, it is the same project; under somebody else's id, it isn't", async () => {
    const request = id();
    const [a, b] = await Promise.all([send(SITE, { request }), send(SITE, { request })]);
    const c = await send(SITE, { request });
    expect([a, b, c].map((r) => [r.status, r.projectId])).toEqual(Array(3).fill([200, request]));
    expect((await pg.query(`select id from projects`)).rows).toHaveLength(1);
    now.user = "eva";
    expect(await send(SITE, { request })).toMatchObject({ status: 409, code: "taken" });
  });

  it("🔴 with a key written inside, nothing is kept, and the key isn't repeated", async () => {
    const key = "sk_live_" + "ABCDEF1234567890";
    const r = await send({ ...SITE, "app.js": `// one\nconst k = "${key}";` });
    expect(r).toMatchObject({ status: 400, code: "secrets", found: [{ path: "/app.js", line: 2, kind: "stripe" }] });
    expect(JSON.stringify(r)).not.toContain(key);
    expect((await pg.query(`select id from projects`)).rows).toHaveLength(0);
    expect(now.blobs).toBe(0);
  });

  it("one that is only a folder of a folder keeps it, and without a page there is no project", async () => {
    expect(await send({ "site/index.html": "x" })).toMatchObject({ status: 400, code: "no_page" });
  });

  it("an old page that isn't UTF-8 is read", async () => {
    const r = await send({ "index.html": new Uint8Array([60, 112, 62, 67, 97, 102, 0xe9]) });
    expect((await data(r.projectId)).html).toBe("<p>Café");
  });

  it("what is compiled first says where, and keeps its sources", async () => {
    const built = { "index.html": "<script type=module src=/src/main.jsx></script>", "package.json": '{"scripts":{"build":"vite build"}}', "src/main.jsx": "1", "build/index.html": "ok", "build/assets/a.js": "1" };
    const r = await send(built, { out: "/build" });
    expect(r.errors).toEqual([]);
    expect((await data(r.projectId)).build).toMatchObject({ outDir: "/build", command: "npm run build" });
    expect(await files(r.projectId)).toHaveProperty(["/build/assets/a.js"], "1");
    expect(await ask(r.projectId, built)).toMatchObject({ added: [], changed: [], gone: [], clash: {} });
  });

  it("🔴 an HTML site with a script of its own to build isn't taken for another thing", async () => {
    const r = await send({ ...SITE, "package.json": '{"scripts":{"build":"tailwindcss"},"devDependencies":{"vite":"5"}}', "vite.config.js": "" });
    expect((await data(r.projectId)).build).toBeUndefined();
  });

  it("says which files wouldn't be seen, and what doesn't compile", async () => {
    expect((await send({ ...SITE, "assets/a.css": "a{}" })).errors).toEqual([]);
    expect((await send({ ...SITE, "api/a.css": "a{}" })).errors).toEqual([expect.stringContaining("/api/ is reserved")]);
    const app = await send({ "index.html": '<div id="root"></div><script type="module" src="/src/main.jsx"></script>', "src/main.jsx": "const a = (" });
    expect(app.errors.join()).toContain("/src/main.jsx");
  });
});

describe("the next times", () => {
  it("🔴 writes what changed, removes only what it had put, and leaves OpenLen's as it is", async () => {
    const { projectId: project } = await send({ ...SITE, "old.js": "1" });
    await edit(project, "/chat.js", "of Len");
    await edit(project, "/css/a.css", "b{}");
    await pg.query(`update projects set data = jsonb_set(data, '{settings}', '{"x":1}') where id=$1`, [project]);
    const next = { ...SITE, "index.html": "<h1>Nuevo</h1>", "new.js": "2" };
    expect(await ask(project, next)).toMatchObject({ added: ["/new.js"], changed: ["/index.html"], gone: ["/old.js"], kept: ["/css/a.css"], clash: {} });
    expect((await send(next, { project })).status).toBe(200);
    const has = await files(project);
    expect(has).toMatchObject({ "/chat.js": "of Len", "/css/a.css": "b{}", "/new.js": "2" });
    expect(has).not.toHaveProperty(["/old.js"]);
    expect(await data(project)).toEqual({ html: "<h1>Nuevo</h1>", pages: { menu: { html: "<h1>Menú</h1>" } }, settings: { x: 1 } });
    // What there was can be brought back, and says whose change it was.
    expect((await pg.query(`select path, content, "autorId" from "projectFileVersions" order by path`)).rows).toEqual([
      { path: "/new.js", content: null, autorId: "ana" }, { path: "/old.js", content: "1", autorId: "ana" },
    ]);
    expect((await pg.query(`select html from "projectVersions" where page is null`)).rows).toHaveLength(2);
    // And what was kept is still known to be OpenLen's.
    expect(await ask(project, { ...next, "css/a.css": "c{}" })).toMatchObject({ clash: { "/css/a.css": sha256("b{}") } });
  });

  it("🔴 changed on both sides: nothing is written until the person says so, and only what they saw", async () => {
    const { projectId: project } = await send(SITE);
    await edit(project, "/css/a.css", "theirs");
    const next = { ...SITE, "css/a.css": "mine", "new.js": "2" };
    expect(await send(next, { project })).toMatchObject({ status: 409, code: "clash" });
    expect(await files(project)).not.toHaveProperty(["/new.js"]);
    expect(await send(next, { project, over: JSON.stringify({ "/css/a.css": sha256("before") }) })).toMatchObject({ status: 409, code: "clash" });
    const said = (await ask(project, next, true)) as { clash: object; texts: object };
    expect(said).toMatchObject({ clash: { "/css/a.css": sha256("theirs") }, texts: { "/css/a.css": "theirs" } });
    expect((await send(next, { project, over: JSON.stringify(said.clash) })).status).toBe(200);
    expect(await files(project)).toMatchObject({ "/css/a.css": "mine", "/new.js": "2" });
  });

  it("the same one twice changes nothing the second time", async () => {
    const { projectId: project } = await send(SITE);
    const request = id();
    await send({ ...SITE, "a.js": "1" }, { project, request });
    await edit(project, "/a.js", "theirs");
    expect((await send({ ...SITE, "a.js": "1" }, { project, request })).status).toBe(200);
    expect(await files(project)).toMatchObject({ "/a.js": "theirs" });
  });

  it("🔴 the same number with something else in it is written, not taken for done", async () => {
    const request = id();
    const { projectId: project } = await send(SITE, { request });
    expect(await send({ ...SITE, "css/a.css": "new{}" }, { request })).toMatchObject({ status: 200, projectId: project });
    expect(await files(project)).toMatchObject({ "/css/a.css": "new{}" });
    const again = id();
    await send({ ...SITE, "a.js": "1" }, { project, request: again });
    await send({ ...SITE, "a.js": "2" }, { project, request: again });
    expect(await files(project)).toMatchObject({ "/a.js": "2" });
    expect((await pg.query(`select id from projects`)).rows).toHaveLength(1);
  });

  it("🔴 a page is removed and one goes from being a page to being compiled", async () => {
    const { projectId: project } = await send(SITE);
    await send({ "index.html": "x" }, { project });
    expect(await data(project)).toEqual({ html: "x" });
    await send({ "index.html": "x", "dist/index.html": "y" }, { project, out: "dist" });
    expect(await data(project)).toMatchObject({ html: "x", build: { outDir: "/dist" } });
    await send({ "index.html": "x" }, { project });
    expect(await data(project)).toEqual({ html: "x" });
  });

  it("what installing writes in an app is no reason to ask", async () => {
    const app = { "index.html": '<div id="root"></div><script type="module" src="/src/main.jsx"></script>', "src/main.jsx": "1", "package.json": "{}" };
    let project = "";
    now.installed = async () => { const all = (await pg.query<{ id: string }>(`select id from projects`)).rows; project = all[0]!.id; await edit(project, "/package.json", '{"dependencies":{}}'); };
    await send(app);
    expect(await ask(project, { ...app, "package.json": '{"name":"x"}' })).toMatchObject({ clash: {}, changed: ["/package.json"] });
  });

  it("🔴 only who may write in it", async () => {
    const { projectId: project } = await send(SITE);
    now.access = "reader";
    expect(await send(SITE, { project })).toMatchObject({ status: 403, code: "read_only" });
    expect(await ask(project, SITE)).toMatchObject({ code: "read_only" });
    now.access = "none";
    expect(await send(SITE, { project })).toMatchObject({ status: 404, code: "gone" });
    now.access = "owner";
    await pg.query(`update projects set data = data || '{"theme":{}}' where id=$1`, [project]);
    expect(await send(SITE, { project })).toMatchObject({ status: 409, code: "not_a_site" });
    now.user = null;
    expect(await send(SITE)).toMatchObject({ status: 401 });
    now.user = "ana";
    vi.stubEnv("OPENLEN_FOLDER_UPLOAD", "0");
    expect(await send(SITE)).toMatchObject({ status: 404, code: "off" });
  });

  it("🔴 a small ZIP that grows when read isn't read, nor a body with no end", async () => {
    const zip = new JSZip().file("index.html", "x").file("big.css", "a".repeat(5_000_000));
    const form = new FormData();
    form.set("file", new File([(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })) as BlobPart], "f.zip"));
    form.set("request", id());
    const post = (body: BodyInit, headers = {}) => POST(new Request("https://openlen.test/", { method: "POST", body, headers, duplex: "half" } as RequestInit));
    expect(await (await post(form)).json()).toMatchObject({ code: "invalid" });
    let given = 0;
    const endless = new ReadableStream<Uint8Array>({ pull(to) { given += 1_000_000; to.enqueue(new Uint8Array(1_000_000)); } });
    expect(await (await post(endless, { "content-type": "multipart/form-data; boundary=x" })).json()).toMatchObject({ code: "too_big" });
    expect(given).toBeLessThan(60_000_000);
  });

  it("a file with a NUL far inside is kept as it is", async () => {
    const r = await send({ ...SITE, "js/a.js": "a".repeat(9000) + "\0" });
    expect(r.status).toBe(200);
  });

  it("doesn't take what isn't right", async () => {
    for (const more of [{ request: "x" }, { out: "../x" }, { out: "/api" }, { over: "{" }]) expect(await send(SITE, more as unknown as Record<string, string>)).toMatchObject({ status: 400, code: "invalid" });
    expect(await send({ "index.html": '<p data-slot-path="a">' })).toMatchObject({ code: "invalid" });
  });
});
