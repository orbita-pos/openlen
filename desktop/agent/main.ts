// `len.mjs`: what the app starts, with its own Node. `--home`: where this person's conversations are kept.
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { fallo, type Resultado } from "@/lib/agent/ficheros/resultado";
import { pdfReader } from "./pdf";
import { search, SEARCH_MS, type Search } from "./search";
import { serve } from "./server";
import { findShell } from "./shell";

declare const LEN_VERSION: string;

/** In a thread of its own: an expression that never ends is ended with it. */
function apart(asked: Search, signal?: AbortSignal): Promise<Resultado> {
  return new Promise((done) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: asked, stdout: true, stderr: true });
    const end = (said: Resultado) => {
      clearTimeout(clock);
      signal?.removeEventListener("abort", stop);
      void worker.terminate();
      done(said);
    };
    const stop = () => end(fallo("Stopped by the user."));
    const clock = setTimeout(() => end(fallo(`The search took more than ${SEARCH_MS / 1000} seconds. Look in a smaller folder, or for something simpler.`)), SEARCH_MS);
    signal?.addEventListener("abort", stop);
    if (signal?.aborted) stop();
    worker.once("message", end);
    worker.once("error", (err) => end(fallo(`The search failed: ${err instanceof Error ? err.message : "error"}`)));
    worker.once("exit", () => end(fallo("The search ended by itself.")));
  });
}

if (!isMainThread) {
  parentPort!.postMessage(search(workerData as Search));
} else if (process.argv.includes("--version")) {
  console.log(LEN_VERSION);
} else {
  const home = process.argv[process.argv.indexOf("--home") + 1];
  if (!process.argv.includes("--home") || !home) throw new Error("--home is missing");
  // Only the protocol goes out by there.
  console.log = console.info = console.debug = console.warn = console.error;
  // By its name at run time: it goes beside, and is only read if there is a PDF.
  const pdfjs = new URL("./pdf.min.mjs", import.meta.url).href;
  const computer = { shell: findShell(), search: apart, readPdf: pdfReader(() => import(pdfjs)) };
  serve({ input: process.stdin, output: process.stdout, home, version: LEN_VERSION, computer, closed: () => process.exit(0) });
}
