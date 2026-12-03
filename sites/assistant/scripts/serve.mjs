// Vista previa local de sites/assistant/site: `node scripts/serve.mjs` → http://127.0.0.1:4325
// Igual que Caddy en la caja: sin caer a /index.html; lo que no existe es el 404.html con 404.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "site");
const port = Number(process.env.PORT) || 4325;
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8",
};
const send = (res, status, file) => {
  res.writeHead(status, { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-cache" });
  res.end(fs.readFileSync(file));
};
http.createServer((req, res) => {
  const clean = decodeURIComponent((req.url || "/").split("?")[0]);
  let full = path.resolve(root, "." + clean);
  if (full.startsWith(root) && fs.existsSync(full) && fs.statSync(full).isDirectory()) full = path.join(full, "index.html");
  if (!full.startsWith(root) || !fs.existsSync(full)) return send(res, 404, path.join(root, "404.html"));
  send(res, 200, full);
}).listen(port, "127.0.0.1", () => console.log(`Los asistentes en http://127.0.0.1:${port}`));
