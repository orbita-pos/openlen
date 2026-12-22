export type WebFrame = { evName: string; payload: unknown };

/** Preserve /api/agent framing. An incomplete last frame is not a successful turn. */
export async function* readWebFrames(body: ReadableStream<Uint8Array>): AsyncGenerator<WebFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        let evName = "message";
        let data = "";
        for (const line of block.split("\n")) {
          if (line.startsWith("event: ")) evName = line.slice(7).trim();
          else if (line.startsWith("data: ")) data += line.slice(6);
        }
        if (!data) continue;
        let payload: unknown;
        try {
          payload = JSON.parse(data);
        } catch {
          continue;
        }
        yield { evName, payload };
      }
    }
  } finally {
    reader.releaseLock();
  }
}
