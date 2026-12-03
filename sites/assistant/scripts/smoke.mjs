// Lo que ve un visitante de verdad, por Cloudflare. `node scripts/smoke.mjs` (o BASE=http://127.0.0.1:4325).
const B = process.env.BASE || "https://assistant.openlen.com";
let fallo = 0;
const ok = (cond, que, visto) => { console.log(`${cond ? "✔" : "✘"} ${que} (${visto})`); if (!cond) fallo = 1; };

const home = await fetch(B + "/", { redirect: "manual" });
const html = await home.text();
ok(home.status === 200, "portada 200", home.status);
ok(html.includes('id="asistentes"'), "la portada es la de los asistentes", html.includes('id="asistentes"') ? "sí" : "no");
ok(!html.includes('id="openlen"') && !html.includes('id="len"'), "sin las secciones de OpenLen y Len", "");
for (const f of ["/styles.css", "/js/app.js", "/js/figure-kit.js", "/img/margot.webp", "/fonts/instrument-sans.woff2", "/favicon.svg", "/robots.txt", "/sitemap.xml"]) {
  const r = await fetch(B + f, { method: "HEAD" });
  ok(r.status === 200, f, r.status);
}
const nf = await fetch(B + "/no-existe-" + Date.now(), { redirect: "manual" });
const nfBody = await nf.text();
ok(nf.status === 404, "ruta inventada da 404", nf.status);
ok(nfBody.includes("No está aquí"), "y es el 404 propio, no la portada", "");
if (B.startsWith("https://")) {
  ok(/href="styles\.css\?v=[0-9a-f]{8}"/.test(html) && /src="js\/app\.js\?v=[0-9a-f]{8}"/.test(html), "CSS y JS versionados (?v=)", "");
  ok((home.headers.get("strict-transport-security") || "").includes("max-age"), "HSTS", home.headers.get("strict-transport-security"));
  ok(home.headers.get("x-content-type-options") === "nosniff", "nosniff", home.headers.get("x-content-type-options"));
}
process.exitCode = fallo;
