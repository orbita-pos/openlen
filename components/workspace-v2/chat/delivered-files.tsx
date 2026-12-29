"use client";

/**
 * THE FILES LEN DELIVERED with `present` (spec local 2026-10-26-len-skills, §4.9): one card per file
 * of the turn. DeepSeek's host shows presented files after the turn the same way. Tapping the card
 * opens the shared viewer (spec local 2026-10-31-len-movil, §5.1), the one the phone uses too; the
 * download stays one tap away, on the card and in the viewer.
 */
import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileText, FolderOpen } from "lucide-react";
import { useTranslations } from "next-intl";

import { viewKindOf } from "@/components/viewer/view-kind";
import { Viewer, type ViewerFile } from "@/components/viewer/viewer";

import type { AgentAction } from "../agent-action-card";
import { useChatHost } from "./chat-host";
import { LOCAL_FILES } from "./local-steps";

function size(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 1) return `${bytes} B`;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0).replace(/\.0$/, "")} KB`;
  return `${(kb / 1024).toFixed(1).replace(/\.0$/, "")} MB`;
}

/** The web fetches with its cookie; an HTML opens on the canvas host (`…/view`). */
const loadBytes = async (url: string): Promise<Blob> => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return res.blob();
};
const openHtml = async (url: string): Promise<string> => {
  const res = await fetch(`${url}/view`, { method: "POST" });
  const body = (await res.json().catch(() => null)) as { url?: unknown } | null;
  if (!res.ok || typeof body?.url !== "string") throw new Error(String(res.status));
  return body.url;
};

/** What a local host can show by itself: a page or an Office file is opened from its folder. */
const SEEN_HERE = new Set(["image", "video", "pdf", "text"]);

export function DeliveredFiles({ actions }: { actions: readonly AgentAction[] | undefined }) {
  const t = useTranslations("panelsChat");
  const host = useChatHost();
  const local = host?.kind === "local" ? host.delivered : undefined;
  const [open, setOpen] = useState<ViewerFile | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const load = local?.load;
  const loadLocal = useCallback(async (url: string) => {
    try {
      return await load!(url);
    } catch (why) {
      setOpen(null);
      setTrouble(String(why));
      throw why;
    }
  }, [load]);
  const show = (f: ViewerFile) => {
    setTrouble(null);
    local?.show(f.url).catch((why: unknown) => { setOpen(null); setTrouble(String(why)); });
  };
  const close = useCallback(() => setOpen(null), []);
  const files = (actions ?? []).filter((a) => a.tool === "present" || (local && a.tool === LOCAL_FILES)).flatMap((a) => a.delivered ?? []);
  if (files.length === 0) return null;
  const download = (f: ViewerFile, className: string) => local ? (
    <button type="button" onClick={() => show(f)} title={local.word} aria-label={`${local.word}: ${f.name}`} className={className}>
      <FolderOpen size={16} className="shrink-0" />
    </button>
  ) : (
    <a href={f.url} target="_blank" rel="noopener noreferrer" download={f.name} title={t("turn.download")} aria-label={t("turn.download")} className={className}>
      <Download size={16} className="shrink-0" />
    </a>
  );
  return (
    <div className="nc-list mt-1" aria-label={t("turn.deliveredFiles")}>
      <span className="block text-[13px] fg-muted">{t("turn.deliveredFiles")}</span>
      {files.map((f) => (
        <div key={f.url} className="nc-item !gap-1">
          <button type="button" data-delivered-open="" onClick={() => (local && !SEEN_HERE.has(viewKindOf(f.name)) ? show(f) : setOpen(f))} className="flex min-w-0 flex-1 items-center gap-3 rounded-[11px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--fg)]">
            <span className="nc-tile">
              <FileText size={18} />
            </span>
            <span className="nc-item-body">
              <span className="block truncate fg">{f.name}</span>
              <span className="nc-item-sub truncate">
                {f.description ? `${f.description} · ` : ""}
                {size(f.size)}
              </span>
            </span>
          </button>
          {download(f, "nc-icon-btn !h-[34px] !w-[34px] shrink-0")}
        </div>
      ))}
      {trouble && <p role="alert" className="text-[13px] fg-muted">{trouble}</p>}
      {open &&
        createPortal(
          <Viewer
            file={open}
            loadBytes={local ? loadLocal : loadBytes}
            openHtml={openHtml}
            onClose={close}
            actions={local ? <button type="button" onClick={() => show(open)}>{local.word}</button> :
              <a href={open.url} target="_blank" rel="noopener noreferrer" download={open.name}>
                {t("viewer.download")}
              </a>
            }
            labels={{
              close: t("viewer.close"),
              download: t("viewer.download"),
              noPreview: t("viewer.noPreview"),
              loading: t("viewer.loading"),
              failed: t("viewer.failed"),
              page: (n, total) => `${n} / ${total}`,
            }}
          />,
          document.body,
        )}
    </div>
  );
}
