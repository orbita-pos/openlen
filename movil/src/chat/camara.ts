// THE CAMERA THAT SURVIVES ANDROID (28/11): the camera is another app, and on a phone with little memory (seen in the
// log of a Galaxy A07, 4 GB: opening the camera closed about twenty apps in two seconds) Android may close OpenLen while
// it is open. With the WebView's `<input capture>` the photo was then lost and the app started from zero — «se cierra
// la app». Capacitor's Camera keeps the call across that (`getPhoto`, its flow that saves the pending call; the newer
// `takePhoto` does not) and hands the photo back through `appRestoredResult` of @capacitor/app, as its README asks.
// It also shrinks the photo natively (≤ 2048 px a side), so the WebView never decodes a 50 MP image.
import { App } from "@capacitor/app";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Capacitor } from "@capacitor/core";

import { LADO_MAXIMO } from "./foto";

const CUANDO = "len-foto-en-camara";
/** A photo restored after this long is not the one you are waiting for. */
const VIGENCIA_MS = 15 * 60_000;

export const camaraNativa = (): boolean => Capacitor.isNativePlatform();

async function blobDe(webPath: string): Promise<Blob> {
  const r = await fetch(webPath);
  if (!r.ok) throw new Error(`foto ${r.status}`);
  return r.blob();
}

/** The camera's photo, already shrunk. `null`: you closed the camera without one. Throws when the camera can't open
 *  (the caller falls back to the WebView's own picker). */
export async function tomarFoto(): Promise<Blob | null> {
  try { localStorage.setItem(CUANDO, String(Date.now())); } catch { /* sin almacenamiento: sólo no se recupera */ }
  try {
    const p = await Camera.getPhoto({
      source: CameraSource.Camera,
      resultType: CameraResultType.Uri,
      quality: 85,
      width: LADO_MAXIMO,
      height: LADO_MAXIMO,
      correctOrientation: true,
      saveToGallery: false,
    });
    return p.webPath ? await blobDe(p.webPath) : null;
  } catch (e) {
    if (/cancel/i.test(String((e as { message?: unknown })?.message ?? e))) return null;
    throw e;
  } finally {
    try { localStorage.removeItem(CUANDO); } catch { /* nada */ }
  }
}

// The photo Android handed back after closing the app: kept until a chat takes it.
let restaurada: Blob | null = null;
const oyentes = new Set<() => void>();

/** Registered at start (main.tsx): the App plugin keeps the result until someone listens. */
export function escucharFotoRestaurada(): void {
  if (!camaraNativa()) return;
  void App.addListener("appRestoredResult", (e) => {
    if (e.pluginId !== "Camera" || e.methodName !== "getPhoto") return;
    let desde = 0;
    try { desde = Number(localStorage.getItem(CUANDO)) || 0; localStorage.removeItem(CUANDO); } catch { /* nada */ }
    const webPath = (e.data as { webPath?: unknown } | undefined)?.webPath;
    if (!e.success || typeof webPath !== "string" || Date.now() - desde > VIGENCIA_MS) return;
    void blobDe(webPath).then((b) => { restaurada = b; for (const f of oyentes) f(); }, () => {});
  });
}

/** Someone waiting for it: the main screen (to open the chat) and the chat (to put it above the field). */
export function alRestaurarFoto(f: () => void): () => void {
  oyentes.add(f);
  if (restaurada) queueMicrotask(f);
  return () => oyentes.delete(f);
}

export const hayFotoRestaurada = (): boolean => restaurada !== null;

/** The chat takes it, once. */
export function tomarFotoRestaurada(): Blob | null {
  const b = restaurada;
  restaurada = null;
  return b;
}
