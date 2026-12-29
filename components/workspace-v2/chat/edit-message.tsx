"use client";

// EDITING A SENT MESSAGE in Len's and the assistants' chats, as Claude Code's /rewind and as the app does with the local
// agents (`desktop/src/rewind.tsx`): a new chat that goes on from before it, with the message in its box. Nothing is
// sent, and this chat stays as it is. What Len changed since can go back too.
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { roundOfTurn } from "./goal-state";
import { notifyFolderChanged } from "@/lib/lienzo/carpeta-cambiada";

import { useMandoDesplegable } from "../use-mando-desplegable";
import { ejecutarUndo } from "../panels/undo-turn";
import { splitCorrections } from "./chat-turn";
import { isPublishNote } from "./publish-note";
import { handOver } from "./unsent";
import type { DesignTurn } from "./use-agent-chat";

interface Look {
  readonly files?: readonly { readonly path: string; readonly gone: boolean }[];
  readonly stays?: readonly string[];
  readonly cant?: "nothing" | "unknown" | "gone" | "raced" | "clash";
  readonly names?: readonly string[];
}
interface Answer extends Look {
  readonly id?: string;
  readonly error?: string;
  readonly undone?: { readonly pages: readonly { readonly page: string | null; readonly html: string }[]; readonly folder: boolean; readonly undoId: string };
}
type Paint = (html: string, page: string | null) => void;

const FEW = 3;
const namesOf = (all: readonly string[]) => all.slice(0, FEW).join(", ") + (all.length > FEW ? ` +${all.length - FEW}` : "");
/** The chats that began by putting things back, until the person has seen it: how to undo that. */
const wentBack = new Map<string, string>();

/** Whether the person wrote it, to Len, and it is over. */
export function canEdit(turn: DesignTurn): boolean {
  if (turn.tipo || turn.origen || turn.enServidor || turn.status === "streaming" || isPublishNote(turn)) return false;
  const { text } = splitCorrections(turn.userText);
  if ((roundOfTurn(text)?.round ?? 1) > 1) return false;
  return Boolean(text.trim() || turn.attachedFiles?.length || turn.attachedImages?.length || turn.attachedImage);
}

export interface EditMessageProps {
  readonly chat: string;
  /** Whose box it goes to: `useUnsent`'s owner. */
  readonly owner: string;
  readonly projectId: string;
  readonly turn: DesignTurn;
  /** An assistant changes nothing: there is only the conversation. */
  readonly onlyChat: boolean;
  readonly paint: Paint;
  readonly onWent: (chat: string) => void;
}

export function EditMessage(props: EditMessageProps) {
  const t = useTranslations("panelsChat.rewind");
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: close });
  return (
    <div ref={refContenedor} onKeyDown={alPulsarTecla} className="flex w-full flex-col items-end gap-1.5">
      <button
        ref={refDisparador}
        type="button"
        data-edit-message={props.turn.id}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`rounded-lg px-1.5 py-px text-[12.5px] fg-muted transition-opacity hover:fg focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--fg)] group-hover/said:opacity-100 [@media(hover:none)]:opacity-100 ${open ? "opacity-100" : "opacity-0"}`}
      >
        {t("edit")}
      </button>
      {open && <Card {...props} onClose={() => { close(); refDisparador.current?.focus(); }} />}
    </div>
  );
}

function Card({ chat, owner, projectId, turn, onlyChat, paint, onWent, onClose }: EditMessageProps & { readonly onClose: () => void }) {
  const t = useTranslations("panelsChat.rewind");
  const [look, setLook] = useState<Look | null>(null);
  const [withFiles, setWithFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const url = `/api/chats/${encodeURIComponent(chat)}/rewind`;
  useEffect(() => {
    if (onlyChat) return;
    let here = true;
    fetch(`${url}?turn=${encodeURIComponent(turn.id)}`, { cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()) as Look) : { cant: "raced" as const }))
      .catch(() => ({ cant: "raced" as const }))
      .then((its) => { if (here) setLook(its); });
    return () => { here = false; };
  }, [url, turn.id, onlyChat]);
  // Under the last message there is no room for it.
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { card.current?.scrollIntoView?.({ block: "nearest" }); }, [look, withFiles, failed]);

  const why = (its: Look) => (its.cant === "clash" ? t("clash", { names: namesOf(its.names ?? []) }) : its.cant === "unknown" ? t("unknown") : its.cant === "nothing" ? t("none") : t("failed"));
  const files = look?.files ?? [];
  const go = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ turnId: turn.id, files: withFiles }) });
      const its = (await res.json().catch(() => ({}))) as Answer;
      if (!res.ok || !its.id) {
        setFailed(its.error === "cant" ? why(its) : its.error === "turn_in_progress" ? t("busy") : t("failed"));
        setBusy(false);
        return;
      }
      const { text, corrections } = splitCorrections(turn.userText);
      handOver(owner, its.id, {
        draft: [roundOfTurn(text)?.objective ?? text, ...corrections].join("\n"),
        files: turn.attachedFiles ?? [],
        images: turn.attachedImages ?? (turn.attachedImage ? [turn.attachedImage] : []),
        mentions: turn.mentions ?? [],
      });
      if (its.undone) {
        wentBack.set(its.id, its.undone.undoId);
        for (const p of its.undone.pages) paint(p.html, p.page);
        if (its.undone.folder) notifyFolderChanged(projectId);
      }
      onWent(its.id);
    } catch {
      setFailed(t("failed"));
      setBusy(false);
    }
  };
  return (
    <div ref={card} role="dialog" aria-label={t("title")} data-edit-card="" className="nc-pop w-[min(440px,100%)] scroll-m-3 !p-3.5 text-[14px] leading-[1.45] fg">
      <strong className="mb-2 block font-semibold">{t("title")}</strong>
      {!onlyChat && (
        <>
          <label className="flex items-start gap-2 py-[3px]">
            <input type="radio" name={`edit-${turn.id}`} checked={!withFiles} disabled={busy} onChange={() => setWithFiles(false)} className="mt-1 shrink-0 accent-[color:var(--fg)]" />
            <span>{t("only")}</span>
          </label>
          <label className={`flex items-start gap-2 py-[3px] ${files.length === 0 ? "fg-muted" : ""}`}>
            <input type="radio" name={`edit-${turn.id}`} checked={withFiles} disabled={busy || files.length === 0} onChange={() => setWithFiles(true)} className="mt-1 shrink-0 accent-[color:var(--fg)]" />
            <span>{t("files")}</span>
          </label>
          {look === null ? (
            <p role="status" className="mt-1.5 text-[13px] fg-muted">{t("looking")}</p>
          ) : files.length === 0 ? (
            <p className="mt-1.5 text-[13px] fg-muted">{why(look.cant ? look : { cant: "nothing" })}</p>
          ) : (
            <ul className={`nice-scroll mb-1 ml-[22px] mt-0.5 max-h-[180px] overflow-y-auto text-[13px] ${withFiles ? "" : "opacity-60"}`}>
              {files.map((f) => (
                <li key={f.path} className="py-px [overflow-wrap:anywhere]">
                  {f.path}
                  {f.gone && <span className="fg-muted"> · {t("removed")}</span>}
                </li>
              ))}
              {(look.stays ?? []).map((path) => (
                <li key={path} className="py-px fg-muted [overflow-wrap:anywhere]">{path} · {t("stays")}</li>
              ))}
            </ul>
          )}
          {withFiles && <p className="mt-1.5 text-[13px] fg-muted">{t("beyond")}</p>}
        </>
      )}
      <p className="mt-1.5 text-[13px] fg-muted">{t("keeps")}</p>
      {failed && <p role="alert" className="mt-1.5 text-[13px] fg">{failed}</p>}
      <div className="mt-3 flex justify-end gap-1.5">
        <button type="button" className="nc-btn nc-btn-sm" onClick={onClose}>{t("cancel")}</button>
        <button type="button" data-edit-go="" className="nc-btn nc-btn-sm nc-btn-primary" disabled={busy} onClick={() => void go()}>{t("go")}</button>
      </div>
    </div>
  );
}

/** Over a chat that put things back when it began. */
export function WentBackNote({ chat, projectId, paint, onChanged }: { readonly chat: string | null; readonly projectId: string; readonly paint: Paint; readonly onChanged: () => void }) {
  const t = useTranslations("panelsChat.rewind");
  const [undoId, setUndoId] = useState(() => (chat ? wentBack.get(chat) : undefined));
  const [state, setState] = useState<"done" | "busy" | "undone" | "undoFailed">("done");
  if (!chat || !undoId) return null;
  const undo = async () => {
    setState("busy");
    const ok = await ejecutarUndo({ kind: "servidor", turnId: undoId, respaldo: { kind: "imposible", motivo: "sin-version" } }, {
      projectId,
      fetchImpl: (...args) => fetch(...args),
      pintar: paint,
      ficherosRestaurados: () => notifyFolderChanged(projectId),
      noSeDeshizo: () => {},
      marcarRevertido: () => {},
      marcarFallo: () => {},
    });
    setState(ok ? "undone" : "undoFailed");
    if (ok) onChanged();
  };
  return (
    <div role="status" data-went-back="" className="nc-soft mx-3 mt-3 flex shrink-0 flex-wrap items-center gap-2 px-3.5 py-2 text-[13.5px] fg">
      <span className="min-w-0 flex-1">{t(state === "busy" ? "done" : state)}</span>
      {(state === "done" || state === "busy") && <button type="button" data-went-back-undo="" className="nc-btn nc-btn-sm" disabled={state === "busy"} onClick={() => void undo()}>{t("undo")}</button>}
      <button type="button" className="nc-btn nc-btn-sm" onClick={() => { wentBack.delete(chat); setUndoId(undefined); }}>{t("ok")}</button>
    </div>
  );
}
