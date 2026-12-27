/** The request with its body cut where it is too much, whatever its headers say. */
export function atMost(req: Request, bytes: number): { readonly body: Response; readonly over: () => boolean } {
  let read = 0;
  const count = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, to) {
      read += chunk.byteLength;
      if (read > bytes) to.error(new Error("too big"));
      else to.enqueue(chunk);
    },
  });
  const type = req.headers.get("content-type") ?? "";
  return { body: new Response(req.body?.pipeThrough(count) ?? null, { headers: { "content-type": type } }), over: () => read > bytes };
}
