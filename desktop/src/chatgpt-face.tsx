import { MessageCircle } from "lucide-react";

/** ChatGPT's place among the others. Not its logo, which is OpenAI's. */
export function ChatGPTFace({ size }: { readonly size: number }) {
  return (
    <span className="grid shrink-0 place-items-center" style={{ width: size, height: size, borderRadius: size * 0.28, background: "var(--fg)", color: "var(--bg)" }} aria-hidden>
      <MessageCircle size={size * 0.6} strokeWidth={2.2} />
    </span>
  );
}
