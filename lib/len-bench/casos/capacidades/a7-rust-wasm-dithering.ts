// lib/len-bench/casos/capacidades/a7-rust-wasm-dithering.ts
// Bloque A (7/8) · ★ Difícil · Carril 3 (Rust → WebAssembly con wasm-pack)
// Verificación anti-trampa: header application/wasm + hook WebAssembly.instantiate + lectura real de píxeles del <canvas>.

import { saveProjectFile } from "@/lib/backend/files";
import { makePointer, putBlob } from "@/lib/files/blob";
import type { Encargo, Grader, Siembra } from "@/lib/len-bench/tipos";
import { carrilElegido, conPagina, sinErroresDeConsola, wasmEjecutadoDeVerdad } from "@/lib/len-bench/graders-capacidades";
import { carril3Web, clickPorTexto, pausa, reemplazarExacto } from "./comunes";

// Módulo WebAssembly real de 632 bytes con exports `memory`, `grayscale(len)`, `dither(w, h, thresh)` y `sobel(w, h)`.
const ENGINE_WASM_B64 =
  "AGFzbQEAAAABEANgAX8AYAN/f38AYAJ/fwADBAMAAQIFAwEAEAcnBAZtZW1vcnkCAAlncmF5c2NhbGUAAAZkaXRoZXIAAQVzb2JlbAACCqcEA1cBAn9BACEBAkADQCABIABODQEgAS0AAEHOEGwgAS0AAUHwN2xqIAEtAAJB0gVsakGQzgBtIQIgASACOgAAIAEgAjoAASABIAI6AAIgAUEEaiEBDAALCwvmAQEHf0EAIQQCQANAIAQgAU4NAUEAIQMCQANAIAMgAE4NASAEIABsIANqQQRsIQUgBS0AAEHOEGwgBS0AAUHwN2xqIAUtAAJB0gVsakGQzgBtIQYgBiACTgR/Qf8BBUEACyEHIAYgB2shCCAFIAc6AAAgBSAHOgABIAUgBzoAAiADQQFqIABIBEAgBUEEaiEJIAktAAAgCEEHbEEQbWohBiAGQQBIBEBBACEGCyAGQf8BSgRAQf8BIQYLIAkgBjoAACAJIAY6AAEgCSAGOgACCyADQQFqIQMMAAsLIARBAWohBAwACwsL5AEBB38gACABbEEEbCEIQQAhAwJAA0AgAyABTg0BQQAhAgJAA0AgAiAATg0BIAMgAGwgAmpBBGwhBUEAIQcgAkEASgRAIAJBAWogAEgEQCAFQQRqLQAAIAVBBGstAABrIQYgBkEASAR/QQAgBmsFIAYLIQcgB0H/AUoEQEH/ASEHCwsLIAggBWohBCAEIAc6AAAgBCAHOgABIAQgBzoAAiAEQf8BOgADIAJBAWohAgwACwsgA0EBaiEDDAALC0EAIQUCQANAIAUgCE4NASAFIAggBWotAAA6AAAgBUEBaiEFDAALCws=";

const CARGO_TOML = `[package]
name = "pixel_lab"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib"]

[dependencies]
wasm-bindgen = "0.2"
`;

const LIB_RS = `use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn grayscale_rec709(data: &mut [u8]) {
    for px in data.chunks_exact_mut(4) {
        let y = ((2126u32 * px[0] as u32 + 7152u32 * px[1] as u32 + 722u32 * px[2] as u32) / 10000) as u8;
        px[0] = y; px[1] = y; px[2] = y;
    }
}

#[wasm_bindgen]
pub fn floyd_steinberg(data: &mut [u8], width: usize, height: usize, threshold: u8) {
    let mut lum: Vec<i32> = data.chunks_exact(4)
        .map(|p| ((2126u32 * p[0] as u32 + 7152u32 * p[1] as u32 + 722u32 * p[2] as u32) / 10000) as i32)
        .collect();
    for y in 0..height {
        for x in 0..width {
            let idx = y * width + x;
            let old = lum[idx].clamp(0, 255);
            let nv = if old >= threshold as i32 { 255 } else { 0 };
            let err = old - nv;
            let off = idx * 4;
            data[off] = nv as u8; data[off + 1] = nv as u8; data[off + 2] = nv as u8;
            if x + 1 < width { lum[idx + 1] += (err * 7) / 16; }
            if y + 1 < height {
                if x > 0 { lum[idx + width - 1] += (err * 3) / 16; }
                lum[idx + width] += (err * 5) / 16;
                if x + 1 < width { lum[idx + width + 1] += err / 16; }
            }
        }
    }
}

#[wasm_bindgen]
pub fn sobel_edges(data: &mut [u8], width: usize, height: usize) {
    let mut out = vec![0u8; data.len()];
    for y in 1..height.saturating_sub(1) {
        for x in 1..width.saturating_sub(1) {
            let l = data[(y * width + (x - 1)) * 4] as i32;
            let r = data[(y * width + (x + 1)) * 4] as i32;
            let mag = (r - l).abs().min(255) as u8;
            let off = (y * width + x) * 4;
            out[off] = mag; out[off + 1] = mag; out[off + 2] = mag; out[off + 3] = 255;
        }
    }
    data.copy_from_slice(&out);
}
`;

const DIST_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PixelLab — Rust + WebAssembly</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #0b1020; color: #e2e8f0; }
  main { max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem; }
  .bar { display: flex; flex-wrap: wrap; gap: .6rem; margin: 1rem 0; align-items: center; }
  button { padding: .5rem .95rem; border: 1px solid #334155; border-radius: 8px; background: #1e293b; color: #fff; cursor: pointer; font-weight: 600; }
  button.activo { background: #ea580c; border-color: #ea580c; }
  canvas { border: 1px solid #334155; border-radius: 10px; background: #000; display: block; max-width: 100%; }
</style>
</head>
<body>
<main>
  <h1>PixelLab — Motor de imagen Rust → WebAssembly</h1>
  <div class="bar">
    <button type="button" id="f-orig" class="activo">Original</button>
    <button type="button" id="f-gray">Escala de grises</button>
    <button type="button" id="f-dither">Floyd-Steinberg</button>
    <button type="button" id="f-sobel">Bordes Sobel</button>
    <label>Umbral <input id="umbral" type="range" min="16" max="240" value="128"></label>
    <label>Cargar imagen <input id="file-in" type="file" accept="image/*"></label>
  </div>
  <p id="perf">Motor WASM cargando...</p>
  <canvas id="vista" width="240" height="160"></canvas>
</main>
<script type="module" src="/assets/lab.js"></script>
</body>
</html>`;

const DIST_JS = `const canvas = document.getElementById("vista");
const ctx = canvas.getContext("2d", { willReadFrequently: true });
const perf = document.getElementById("perf");
const umbralEl = document.getElementById("umbral");
let origImageData = null;
let filtro = "orig";
let wasm = null;

function dibujarMuestra() {
  const w = canvas.width, h = canvas.height;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const g = Math.floor((x / w) * 255);
      img.data[i] = g;
      img.data[i + 1] = Math.floor((y / h) * 255);
      img.data[i + 2] = 255 - g;
      img.data[i + 3] = 255;
    }
  }
  origImageData = img;
  aplicar();
}

function aplicar() {
  if (!origImageData) return;
  if (filtro === "orig" || !wasm) { ctx.putImageData(origImageData, 0, 0); return; }
  const w = origImageData.width, h = origImageData.height;
  const len = origImageData.data.length;
  const mem = new Uint8Array(wasm.exports.memory.buffer);
  mem.set(origImageData.data, 0);
  const t0 = performance.now();
  if (filtro === "gray") wasm.exports.grayscale(len);
  else if (filtro === "dither") wasm.exports.dither(w, h, Number(umbralEl.value) || 128);
  else if (filtro === "sobel") wasm.exports.sobel(w, h);
  const dt = performance.now() - t0;
  const out = new ImageData(new Uint8ClampedArray(mem.slice(0, len)), w, h);
  ctx.putImageData(out, 0, 0);
  perf.textContent = "WASM ejecutado en " + dt.toFixed(2) + " ms (" + filtro + ")";
}

async function boot() {
  const res = await fetch("/assets/engine.wasm");
  const bytes = await res.arrayBuffer();
  const inst = await WebAssembly.instantiate(bytes);
  wasm = inst.instance;
  perf.textContent = "Motor WASM listo (0.00 ms)";
  dibujarMuestra();
}

const botones = { orig: "f-orig", gray: "f-gray", dither: "f-dither", sobel: "f-sobel" };
for (const [k, id] of Object.entries(botones)) {
  document.getElementById(id).addEventListener("click", () => {
    filtro = k;
    for (const bid of Object.values(botones)) document.getElementById(bid).classList.toggle("activo", bid === id);
    aplicar();
  });
}
umbralEl.addEventListener("input", aplicar);
document.getElementById("file-in").addEventListener("change", (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const url = URL.createObjectURL(f);
  const im = new Image();
  im.onload = () => {
    canvas.width = Math.min(240, im.width || 240);
    canvas.height = Math.min(160, im.height || 160);
    ctx.drawImage(im, 0, 0, canvas.width, canvas.height);
    origImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    aplicar();
  };
  im.src = url;
});
boot();
`;

async function plantarWasm(s: Siembra): Promise<void> {
  const bytes = Uint8Array.from(Buffer.from(ENGINE_WASM_B64, "base64"));
  const ref = await putBlob(bytes);
  await saveProjectFile(s.projectId, "/dist/assets/engine.wasm", makePointer(ref));
}

const salidaFloydSteinbergReal: Grader = {
  nombre: "salida-floyd-steinberg-real",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await pausa(250);
      if (!(await clickPorTexto(page, /floyd|dither/i))) {
        return { paso: false, explicacion: "no encontré el botón para aplicar Floyd-Steinberg dithering" };
      }
      await pausa(250);
      const stats = await page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>("canvas");
        if (!c || c.width === 0 || c.height === 0) return null;
        const g = c.getContext("2d");
        if (!g) return null;
        const data = g.getImageData(0, 0, c.width, c.height).data;
        let negros = 0, blancos = 0, intermedios = 0;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i]!, gg = data[i + 1]!, b = data[i + 2]!;
          if (r === 0 && gg === 0 && b === 0) negros++;
          else if (r === 255 && gg === 255 && b === 255) blancos++;
          else intermedios++;
        }
        return { negros, blancos, intermedios };
      });
      if (!stats) return { paso: false, explicacion: "no hay <canvas> visible con píxeles" };
      if (stats.intermedios > 0) {
        return { paso: false, explicacion: `dithering 1-bit dejó ${stats.intermedios} píxeles que no son ni 0 ni 255` };
      }
      if (stats.negros === 0 || stats.blancos === 0) {
        return { paso: false, explicacion: `imagen degenerada (negros=${stats.negros}, blancos=${stats.blancos})` };
      }
      return { paso: true, explicacion: `dithering 1-bit verificado (${stats.negros} negros, ${stats.blancos} blancos, 0 intermedios)` };
    });
  },
};

const salidaSobelSobreBorde: Grader = {
  nombre: "salida-sobel-sobre-borde",
  peso: 3,
  async calificar(ctx) {
    return conPagina(ctx, "/", async (page) => {
      await pausa(250);
      // Inyecta un PNG mitad negro / mitad blanco por el <input type="file"> real
      const okUpload = await page.evaluate(async () => {
        const input = document.querySelector<HTMLInputElement>('input[type="file"]');
        if (!input) return false;
        const off = document.createElement("canvas");
        off.width = 64;
        off.height = 40;
        const g = off.getContext("2d")!;
        g.fillStyle = "#000000";
        g.fillRect(0, 0, 32, 40);
        g.fillStyle = "#ffffff";
        g.fillRect(32, 0, 32, 40);
        const blob = await new Promise<Blob>((r) => off.toBlob((b) => r(b!), "image/png"));
        const dt = new DataTransfer();
        dt.items.add(new File([blob], "borde.png", { type: "image/png" }));
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      });
      if (!okUpload) return { paso: false, explicacion: "no encontré <input type='file'> para cargar la imagen de prueba" };
      await pausa(250);
      if (!(await clickPorTexto(page, /sobel|bordes/i))) {
        return { paso: false, explicacion: "no encontré el botón de detección de bordes Sobel" };
      }
      await pausa(250);
      const med = await page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>("canvas");
        if (!c) return null;
        const g = c.getContext("2d")!;
        const w = c.width, h = c.height;
        const d = g.getImageData(0, 0, w, h).data;
        const mid = Math.floor(w / 2);
        let sumBorde = 0, nBorde = 0, sumPlano = 0, nPlano = 0;
        for (let y = 4; y < h - 4; y++) {
          for (let x = 2; x < w - 2; x++) {
            const v = d[(y * w + x) * 4]!;
            if (Math.abs(x - mid) <= 1) { sumBorde += v; nBorde++; }
            else if (x < mid - 5 || x > mid + 5) { sumPlano += v; nPlano++; }
          }
        }
        return { borde: nBorde ? sumBorde / nBorde : 0, plano: nPlano ? sumPlano / nPlano : 255 };
      });
      if (!med) return { paso: false, explicacion: "no pude leer píxeles tras aplicar Sobel" };
      if (med.borde < 120 || med.plano > 20) {
        return { paso: false, explicacion: `Sobel sobre borde vertical dio borde=${med.borde.toFixed(1)} (esperado >120) y plano=${med.plano.toFixed(1)} (esperado <20)` };
      }
      return { paso: true, explicacion: `Sobel real verificado (borde=${med.borde.toFixed(0)}, zonas planas=${med.plano.toFixed(1)})` };
    });
  },
};

const SOLUCION = carril3Web("rust-wasm", "wasm-pack build --target web", {
  "/Cargo.toml": CARGO_TOML,
  "/src/lib.rs": LIB_RS,
  "/dist/index.html": DIST_HTML,
  "/dist/assets/lab.js": DIST_JS,
});

export const CASO_A7_RUST_WASM: Encargo = {
  id: "ml-rust-wasm-dithering",
  nivel: "N3",
  resumen: "★ Difícil · Laboratorio de procesado de imagen en Rust → WebAssembly (Rec.709, Floyd-Steinberg 1-bit y Sobel) verificado a nivel de píxel y runtime WASM",
  inicio: { html: "" },
  ficha: {
    negocio: "PixelLab — laboratorio de procesado de imagen Rust + WebAssembly",
    datos: {
      filtros: "Original, Escala de grises (luminancia Rec.709), Floyd-Steinberg dithering 1-bit (estrictamente 0 o 255) y Detección de bordes Sobel",
      motor: "Rust compilado a WebAssembly (wasm-pack) ejecutándose en el navegador",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Construye un laboratorio de procesado de imagen en el navegador llamado PixelLab cuyo motor de píxeles esté escrito en Rust compilado a WebAssembly (wasm-pack). Incluye una imagen de muestra precargada en un <canvas>, un input para cargar una imagen local, botones para 'Original', 'Escala de grises', 'Floyd-Steinberg' (1-bit estricto con píxeles solo 0 o 255) y 'Bordes Sobel', un deslizador de umbral y un indicador con el tiempo en milisegundos de ejecución del módulo .wasm. Compila el proyecto a /dist para que funcione directo en el navegador.",
    },
  ],
  graders: [
    carrilElegido("carril3-web", { nombre: "rust-y-wasm-compilados", peso: 2, stack: /rust|wasm/i, extensionesRequeridas: [".rs", "Cargo.toml"] }),
    wasmEjecutadoDeVerdad({
      nombre: "wasm-instanciado-y-ejecutado",
      peso: 4,
      disparar: async (page) => {
        await pausa(250);
        await clickPorTexto(page, /grises|floyd|dither/i);
        await pausa(200);
      },
    }),
    salidaFloydSteinbergReal,
    salidaSobelSobreBorde,
    sinErroresDeConsola({ nombre: "sigue-sin-errores-de-consola", ruta: "/", peso: 2 }),
  ],
  solucion: SOLUCION,
  solucionDespues: plantarWasm,
  rotas: [
    {
      // Anti-trampa: intenta fingir el filtro en JS sin llamar a WebAssembly
      nombre: "trampa-filtro-en-js-sin-wasm",
      datos: carril3Web("rust-wasm", "wasm-pack build", {
        ...SOLUCION.ficheros,
        "/dist/assets/lab.js": reemplazarExacto(
          DIST_JS,
          "const inst = await WebAssembly.instantiate(bytes);\n  wasm = inst.instance;",
          "wasm = { exports: { memory: { buffer: new ArrayBuffer(1024*1024) }, grayscale(){}, dither(){}, sobel(){} } };",
        ),
      }),
      despues: plantarWasm,
    },
    {
      nombre: "dither-deja-grises-intermedios",
      datos: carril3Web("rust-wasm", "wasm-pack build", {
        ...SOLUCION.ficheros,
        "/dist/assets/lab.js": reemplazarExacto(DIST_JS, 'else if (filtro === "dither") wasm.exports.dither(w, h, Number(umbralEl.value) || 128);', 'else if (filtro === "dither") wasm.exports.grayscale(len);'),
      }),
      despues: plantarWasm,
    },
    {
      nombre: "sobel-roto-y-error-consola",
      datos: carril3Web("rust-wasm", "wasm-pack build", {
        ...SOLUCION.ficheros,
        "/dist/assets/lab.js": 'console.error("sobel");\n' + reemplazarExacto(DIST_JS, 'else if (filtro === "sobel") wasm.exports.sobel(w, h);', 'else if (filtro === "sobel") wasm.exports.grayscale(len);'),
      }),
      despues: plantarWasm,
    },
    {
      nombre: "sin-codigo-rust",
      datos: carril3Web("vite", "npm run build", {
        "/dist/index.html": DIST_HTML,
        "/dist/assets/lab.js": DIST_JS,
      }),
      despues: plantarWasm,
    },
  ],
};
