import { Gem, MessageCircle, Terminal, type LucideIcon } from "lucide-react";

/** The others' places in the list. Not their logos, which are their owners'. */
const face = (Icon: LucideIcon) => function Face({ size }: { readonly size: number }) {
  return (
    <span className="grid shrink-0 place-items-center" style={{ width: size, height: size, borderRadius: size * 0.28, background: "var(--fg)", color: "var(--bg)" }} aria-hidden>
      <Icon size={size * 0.6} strokeWidth={2.2} />
    </span>
  );
};

export const ChatGPTFace = face(MessageCircle);
export const GeminiFace = face(Gem);
export const OpenCodeFace = face(Terminal);
