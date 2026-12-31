"use client";

// EL COMPOSITOR DEL CHAT NUEVO (plans/new-chat/, la forma del mock). Hace TODO
// lo que hace el de hoy —fichas de comentarios de código, el elemento acotado y
// la imagen (las dos se van con el mensaje), Enter manda y Mayús+Enter salta,
// el botón que sigue a la caja (enviar / ■ / Dirigir), el modo Len / Len
// Dynamis y el esfuerzo— con otra piel: «+» abre imagen y acotar, la mira
// sigue a mano, y el modo y el esfuerzo son pastillas al final de la fila.
//
// Lo que hace cada botón lo decide `useAgentChat` (`submit`, `handleCancel`…):
// aquí no hay lógica de turno.

import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { useSkillSlash, type AgentCommands, type MenuSkill } from "./skill-menu";
import { ArrowUp, Box, Crosshair, FileText, Film, Flag, ImageIcon, KeyRound, ListChecks, Loader, MessageSquare, Plus, Quote, Square, X } from "lucide-react";

import { MandoEsfuerzo } from "../panels/mando-esfuerzo";
import { DEFAULT_MODES, ModePicker } from "../panels/mode-picker";
import { useMandoDesplegable } from "../use-mando-desplegable";
import type { ChosenMode } from "@/lib/agent/free-len/policy";
import type { FreeLeft } from "@/lib/agent/free-len/window";
import { parseBtwCommand } from "@/lib/agent/side-question";
import { findSecretsInText, type FoundSecret } from "@/lib/apps/env/secret-patterns";
import type { EsfuerzoAgente, NivelEsfuerzo } from "@/lib/agent/esfuerzo";
import type { ComentarioDeLinea } from "@/lib/workspace-v2/comentarios-de-lineas";
import type { AttachedImage, ScopedSelection } from "./use-agent-chat";
import { isModelFile, isVideoFile, kindLabel, type AttachedFile } from "@/lib/projects/chat-files";
import type { PendingUpload } from "./use-chat-attachments";
import { pastedFiles } from "@/lib/workspace-v2/classify-dropped-files";
import { CajaConMenciones, useArroba } from "../hilos-del-codigo";
import { useMentionMenu, type MentionIndex } from "./mention-menu";
import type { MentionRef } from "@/lib/mentions/types";
import type { PersonaMencionable } from "@/lib/workspace-v2/menciones";
import { hasLink } from "@/lib/chat/links";
import { workspaceSrc } from "@/lib/files/image-paths";

const NADIE: readonly PersonaMencionable[] = [];
const SIN_COLOR = () => "";

const SIN_SKILLS: readonly MenuSkill[] = [];
const NO_MENTIONS: readonly MentionRef[] = [];
const IGNORE_MENTIONS = () => {};

export function ChatComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
  textareaRef,
  comments,
  onRemoveComment,
  scopedSelection,
  onClearScope,
  sectionSelectMode,
  onToggleSectionSelect,
  attachedImage,
  onAttachImage,
  onClearAttachedImage,
  attachedFiles = [],
  onAttachPdf,
  onRemoveFile,
  attachedImages,
  onRemoveImage,
  projectId,
  pendingUploads = [],
  onCancelUpload,
  onPasteFiles,
  effort,
  effortLevels,
  effortResolvesTo,
  onEffortChange,
  mode,
  modes = DEFAULT_MODES,
  freeLeft,
  onOpenModes,
  onModeChange,
  dynamisUpgradeHref,
  planMode = false,
  onTogglePlan,
  goalChip = false,
  goalAvailable = true,
  onToggleGoal,
  debajo,
  etiquetaEnviar,
  placeholder,
  disclaimer,
  effortLabel,
  esApp = false,
  esJuego = false,
  mencionables,
  bloqueado = false,
  secretGuard,
  compacta = false,
  skills,
  agentCommands,
  mentionIndex = null,
  mentions = NO_MENTIONS,
  onMentionsChange,
  quotes = [],
  onRemoveQuote,
  canSteer = true,
  later,
  sideQuestions = true,
  plus: localPlus,
}: {
  /** What a local host's «+» opens, instead of the web's options. */
  plus?: (close: () => void) => ReactNode;
  /** What is written while a turn runs corrects it. Without it, it waits in the box and the button stays the stop. */
  canSteer?: boolean;
  /** Where what is written while a turn runs waits for its end instead: how the box and the button say it. */
  later?: { readonly placeholder: string; readonly send: string } | undefined;
  /** `/btw` asks aside; without it, it is text like any other. */
  sideQuestions?: boolean;
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  busy: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  comments: readonly ComentarioDeLinea[];
  onRemoveComment: (id: number) => void;
  scopedSelection: ScopedSelection | null;
  onClearScope?: () => void;
  sectionSelectMode: boolean;
  onToggleSectionSelect?: (active: boolean) => void;
  attachedImage: AttachedImage | null;
  onAttachImage?: () => void;
  onClearAttachedImage: () => void;
  /** Los PDF adjuntos (26/10): Len los lee con Read cuando decide. Sin
   *  `onAttachPdf` no se ofrece adjuntar uno. */
  attachedFiles?: readonly AttachedFile[];
  onAttachPdf?: () => void;
  onRemoveFile?: (url: string) => void;
  /** DROP AND PASTE (spec local 2026-10-27-chat-drop-and-images): the message's photos, one chip
   *  each (without it, the one `attachedImage`); the uploads still on their way, which hold the
   *  message until they land; and the files a paste brings, for whoever uploads them. */
  attachedImages?: readonly AttachedImage[];
  onRemoveImage?: (url: string) => void;
  /** The project of this chat: a photo that is a file of its folder is painted from the folder's route (`workspaceSrc`). */
  projectId?: string | null;
  pendingUploads?: readonly PendingUpload[];
  onCancelUpload?: (id: string) => void;
  onPasteFiles?: (files: File[]) => void;
  effort: EsfuerzoAgente;
  effortLevels: readonly NivelEsfuerzo[];
  effortResolvesTo: NivelEsfuerzo;
  /** Without it, no effort control. */
  onEffortChange?: (e: EsfuerzoAgente) => void;
  mode: ChosenMode;
  /** The modes the picker lists (Len, Len mini, Len Odyssey, whichever the server offers). Read only with `onModeChange`. */
  modes?: readonly ChosenMode[];
  /** What is left of the free Len, for its line in the picker. */
  freeLeft?: FreeLeft | null;
  /** The picker has just opened: what it says is read again. */
  onOpenModes?: () => void;
  /** Sin él no se ofrece ningún modo (Len mini ni Len Dynamis: el servidor no los ofrece). */
  onModeChange?: (m: ChosenMode) => void;
  /** En Gratis y Pro, enlace para subir al plan Max desde la opción «Len Odyssey». */
  dynamisUpgradeHref?: string;
  /** Pieza 7: el modo plan que se ve y quien lo cambia. Sin `onTogglePlan` no
   *  se ofrece (el chat clásico no lo tiene). */
  planMode?: boolean;
  onTogglePlan?: () => void;
  /** Pieza 8: la ficha «Encargo» (el mensaje será el objetivo), si se puede
   *  poner (sin un encargo vivo) y quien la cambia. Sin `onToggleGoal` no se
   *  ofrece. */
  goalChip?: boolean;
  goalAvailable?: boolean;
  onToggleGoal?: () => void;
  /** EL CHAT DEL EQUIPO: la línea de a quién va, debajo de la caja. */
  debajo?: ReactNode;
  /** «Enviar a Eli» cuando el mensaje es para una persona: también con Len
   *  trabajando, porque entonces el botón no dirige a Len. */
  etiquetaEnviar?: string;
  /** El texto de la caja vacía, si no es el de siempre (sin turno corriendo). */
  placeholder?: string;
  /** The line under the box, when it isn't Len's (the person's own assistant: it never publishes). */
  disclaimer?: string;
  /** The effort button's name, when it isn't Len's (the person's own assistant, phase 4E). */
  effortLabel?: string;
  /** El proyecto es una app: la caja vacía habla de la app, no de «tu página». */
  esApp?: boolean;
  /** The app is a game: the empty box and the line below talk about the game. */
  esJuego?: boolean;
  /** EL CHAT DEL EQUIPO: con gente, «@» sugiere a Len (si puede) y a cada
   *  persona, y las menciones se ven en su color dentro de la caja, como en los
   *  hilos del código. Sin esto, la caja de siempre. */
  mencionables?: { gente: readonly PersonaMencionable[]; colorDe: (userId: string) => string; conLen: boolean };
  /** No se puede enviar lo que hay en la caja (un mensaje al equipo en vuelo,
   *  o un lector que le pide algo a Len): ni el botón ni Enter envían. */
  bloqueado?: boolean;
  /** EDGE FUNCTIONS (spec local 2026-10-11, Parte 4): lo que parece una clave
   *  secreta no sale hacia Len sin preguntar. `available` dice si este
   *  servidor guarda secretos (sin funciones, se manda como siempre). */
  secretGuard?: { available(): Promise<boolean>; onSaveAsSecret(found: FoundSecret): void };
  /** EL CHAT FLOTANTE (2026-10-20): una sola fila fina —«+», la caja, la mira,
   *  las pastillas y enviar—, sin marco propio (lo pone la barra) ni el aviso
   *  de abajo. Los mismos botones, sólo otro orden. */
  compacta?: boolean;
  /** SKILLS (spec local 2026-10-26-len-skills): what the `/` menu offers. Without it, no menu. */
  skills?: readonly MenuSkill[];
  /** `skills` are the commands of a local agent. */
  agentCommands?: AgentCommands | undefined;
  /** THE CHAT'S «@» (spec local 2026-10-27): what can be pointed at, and the mentions
   *  in the box. Without an index and a handler, the team chat's own «@» runs as before. */
  mentionIndex?: MentionIndex | null;
  mentions?: readonly MentionRef[];
  onMentionsChange?: (m: MentionRef[]) => void;
  /** QUOTED CHAT SNIPPETS («Citar»): chips above the box, formatted as `> ` blockquotes on send. */
  quotes?: readonly { readonly id: number; readonly text: string }[];
  onRemoveQuote?: (id: number) => void;
}) {
  const t = useTranslations("panelsChat");
  const [plusOpen, setPlusOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const plus = useMandoDesplegable({ abierto: plusOpen, cerrar: () => setPlusOpen(false) });
  // Con comentarios esperando se puede mandar sin escribir nada más.
  const hasContent = value.trim().length > 0 || comments.length > 0;
  const typed = value.trim().length > 0;
  const isBtw = sideQuestions && parseBtwCommand(value) !== null;
  const onlyStop = busy && !canSteer;
  const hasPlus = Boolean(localPlus || onAttachImage || onAttachPdf || onTogglePlan || onToggleGoal || onToggleSectionSelect);
  const steer = later?.send ?? t("composer.steer");
  const sendOverrideLabel = etiquetaEnviar ?? (isBtw ? t("sideQuestion.ask") : undefined);
  const images = attachedImages ?? (attachedImage ? [attachedImage] : []);
  // A message waits for its uploads: what's still uploading would be left behind.
  const uploading = pendingUploads.length > 0;
  const tr = t as unknown as (k: string, v?: Record<string, string>) => string;
  // With the «@» of elements, its menu carries the people too; the team chat's
  // own «@» stays for the boxes that have no index.
  const withMentions = mentionIndex !== null && onMentionsChange !== undefined;
  const arroba = useArroba(
    value,
    onChange,
    textareaRef,
    withMentions ? NADIE : (mencionables?.gente ?? NADIE),
    withMentions ? false : (mencionables?.conLen ?? false),
    mencionables?.colorDe,
  );
  const mention = useMentionMenu({
    value,
    setValue: onChange,
    ref: textareaRef,
    people: mencionables?.gente ?? NADIE,
    withLen: mencionables?.conLen ?? false,
    ...(mencionables?.colorDe ? { colorOf: mencionables.colorDe } : {}),
    index: withMentions ? mentionIndex : null,
    mentions,
    onMentionsChange: onMentionsChange ?? IGNORE_MENTIONS,
    ...(onToggleSectionSelect ? { onPickOnCanvas: () => onToggleSectionSelect(true) } : {}),
  });
  const barra = useSkillSlash(value, onChange, textareaRef, skills ?? SIN_SKILLS, agentCommands);
  const alMoverElCursor = (e: { currentTarget: HTMLTextAreaElement }) => {
    arroba.onSeleccion(e);
    mention.onCursor(e);
    barra.onSeleccion(e);
  };
  // La clave que se iba a mandar, a la espera de «Guardar como secreto» o «Mandar igual».
  const [secretoPendiente, setSecretoPendiente] = useState<FoundSecret | null>(null);
  useEffect(() => setSecretoPendiente(null), [value]);
  /** Mandar (o dirigir), salvo que lleve una clave y el servidor guarde secretos. */
  const enviar = async () => {
    if (uploading || onlyStop) return;
    if (secretGuard) {
      const found = findSecretsInText(value);
      if (found.length > 0 && (await secretGuard.available())) {
        setSecretoPendiente(found[0]!);
        return;
      }
    }
    onSubmit();
  };

  return (
    <div>
      <div
        className={
          compacta
            ? "nc-composer nc-composer-compacta relative flex flex-wrap items-center gap-x-[3px] px-1.5 py-1.5"
            : "nc-composer nc-composer-box relative rounded-[26px] bg-elev px-3 pb-2.5 pt-3 transition-shadow"
        }
      >
        {secretoPendiente && secretGuard && (
          <div role="alert" className="nc-soft mb-2 flex basis-full flex-wrap items-center gap-2 px-3 py-2 text-[13px] fg">
            <KeyRound size={15} className="nc-warn shrink-0" />
            <span className="min-w-0 flex-1">{t("functionSecrets.composerFound")}</span>
            <button
              type="button"
              onClick={() => {
                secretGuard.onSaveAsSecret(secretoPendiente);
                setSecretoPendiente(null);
              }}
              className="nc-btn nc-btn-sm nc-btn-primary"
            >
              {t("functionSecrets.saveAsSecret")}
            </button>
            <button
              type="button"
              onClick={() => {
                setSecretoPendiente(null);
                onSubmit();
              }}
              className="nc-btn nc-btn-sm"
            >
              {t("functionSecrets.sendAnyway")}
            </button>
          </div>
        )}
        {(quotes.length > 0 || comments.length > 0 || scopedSelection || images.length > 0 || attachedFiles.length > 0 || uploading || (planMode && onTogglePlan) || (goalChip && onToggleGoal)) && (
          <div className="mb-1 flex basis-full flex-wrap gap-1.5">
            {quotes.map((q) => (
              <Chip
                key={q.id}
                title={q.text}
                {...(onRemoveQuote ? { onRemove: () => onRemoveQuote(q.id) } : {})}
                removeLabel={t("composer.removeQuote")}
              >
                <Quote size={12} className="shrink-0 fg-muted" />
                <span data-quote-chip="" className="min-w-0 max-w-[220px] truncate fg-muted">
                  {q.text.replace(/\s+/g, " ")}
                </span>
              </Chip>
            ))}
            {/* PIEZA 7 · LA FICHA «PLAN», la de DeepSeek: está mientras dura el
                modo plan y su ✕ lo apaga. Mientras Len trabaja no se toca (se
                elige al mandar, como el modo y el esfuerzo). */}
            {planMode && onTogglePlan && (
              <Chip title={t("newChat.plan.optionHint")} onRemove={busy ? undefined : onTogglePlan} removeLabel={t("newChat.plan.chipOff")}>
                <ListChecks size={12} className="shrink-0 fg-muted" />
                <b className="shrink-0 font-semibold">{t("newChat.plan.chip")}</b>
              </Chip>
            )}
            {/* PIEZA 8 · LA FICHA «ENCARGO», el `/goal <objetivo>` de DeepSeek:
                lo que mandes es el objetivo, y Len sigue solo hasta terminarlo. */}
            {goalChip && onToggleGoal && (
              <Chip title={t("newChat.goal.optionHint")} onRemove={busy ? undefined : onToggleGoal} removeLabel={t("newChat.goal.chipOff")}>
                <Flag size={12} className="shrink-0 fg-muted" />
                <b className="shrink-0 font-semibold">{t("newChat.goal.chip")}</b>
              </Chip>
            )}
            {comments.map((c) => (
              <Chip key={c.id} title={c.texto} onRemove={() => onRemoveComment(c.id)} removeLabel={t("comentarios.quitar")}>
                <MessageSquare size={12} className="shrink-0 fg-muted" />
                <b className="shrink-0 font-mono text-[11px] font-semibold">
                  {c.ruta.replace(/^\/+/, "")}:{c.linea}
                </b>
                <span className="min-w-0 truncate fg-muted">{c.texto}</span>
              </Chip>
            ))}
            {scopedSelection && (
              <Chip onRemove={onClearScope} removeLabel={t("composer.clearScope")}>
                <Crosshair size={12} className="shrink-0 fg-muted" />
                <b className="shrink-0 font-semibold">{t("composer.scoped")}</b>
                <span className="min-w-0 truncate font-mono text-[11px]">{scopedSelection.hint}</span>
              </Chip>
            )}
            {images.map((img) => (
              <Chip key={img.url} onRemove={onRemoveImage ? () => onRemoveImage(img.url) : onClearAttachedImage} removeLabel={t("composer.removeImage")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={workspaceSrc(projectId, img.url)} alt="" className="h-[18px] w-[18px] rounded object-cover" />
                <b className="shrink-0 font-semibold">{t("composer.image")}</b>
                <span className="min-w-0 truncate">{img.alt || hostOf(img.url)}</span>
              </Chip>
            ))}
            {attachedFiles.map((f) => (
              <Chip key={f.url} title={f.name} {...(onRemoveFile ? { onRemove: () => onRemoveFile(f.url) } : {})} removeLabel={t("composer.removeFile")}>
                {isVideoFile(f) ? (
                  <Film size={12} className="shrink-0 fg-muted" />
                ) : isModelFile(f) ? (
                  <Box size={12} className="shrink-0 fg-muted" />
                ) : (
                  <FileText size={12} className="shrink-0 fg-muted" />
                )}
                <b className="shrink-0 font-semibold">{kindLabel(f)}</b>
                <span className="min-w-0 max-w-[200px] truncate">{f.name}</span>
              </Chip>
            ))}
            {pendingUploads.map((u) => (
              <Chip key={u.id} title={u.name} {...(onCancelUpload ? { onRemove: () => onCancelUpload(u.id) } : {})} removeLabel={t("composer.cancelUpload")}>
                <span role="status" className="inline-flex min-w-0 items-center gap-1.5">
                  <Loader size={12} className="shrink-0 animate-spin fg-muted motion-reduce:animate-none" aria-label={t("composer.uploading")} />
                  <span className="min-w-0 max-w-[200px] truncate">{u.name}</span>
                </span>
              </Chip>
            ))}
          </div>
        )}
        {(() => {
          const caja = {
            value,
            onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
              onChange(e.target.value);
              alMoverElCursor(e);
            },
            onSelect: alMoverElCursor,
            onClick: alMoverElCursor,
            onKeyUp: alMoverElCursor,
            // A screenshot or a copied photo is attached; the text, if any, still pastes.
            ...(onPasteFiles
              ? {
                  onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
                    const { files, text } = pastedFiles(e.clipboardData);
                    if (files.length > 0) onPasteFiles(files);
                    if (files.length > 0 && !text) e.preventDefault();
                  },
                }
              : {}),
            onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
              // Con el desplegable del @ abierto, Enter/Tab/flechas son suyos.
              if (mention.key(e)) return;
              if (arroba.tecla(e)) return;
              // And with the `/` one, its keys are its own too.
              if (barra.tecla(e)) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!bloqueado && !uploading) void enviar();
              }
            },
            rows: 1,
            placeholder: busy && canSteer
              ? (later?.placeholder ?? t("composer.placeholderRunning"))
              : goalChip && onToggleGoal
                ? t("newChat.goal.placeholder")
                : scopedSelection
                ? t("composer.placeholderScoped", { target: scopedSelection.hint.split(" ")[0] ?? "" })
                : (placeholder ?? t(esJuego ? "composer.placeholderGame" : esApp ? "composer.placeholderApp" : "composer.placeholder")),
            style: { minHeight: compacta ? 36 : 46 },
          };
          // UNA sola caja, con o sin gente: si la gente llega mientras se
          // escribe, se encienden los colores sin desmontarla ni quitarle el foco.
          // Lo mismo al escribir una URL, que se pinta de azul (como la caja de Claude).
          return (
            <div className={compacta ? "order-2 min-w-0 flex-1 pt-[7px]" : "px-1.5"}>
              {(mention.menu ?? arroba.menu ?? barra.menu) && <div className="absolute bottom-full left-0 right-0 z-20 mb-1.5">{mention.menu ?? arroba.menu ?? barra.menu}</div>}
              <CajaConMenciones
                {...caja}
                cajaRef={textareaRef}
                pintar={!!mencionables || hasLink(value) || mention.labels.length > 0}
                etiquetas={mention.labels}
                gente={mencionables?.gente ?? NADIE}
                colorDe={mencionables?.colorDe ?? SIN_COLOR}
                medida={compacta ? "text-[14px] leading-normal" : "text-[15px] leading-normal"}
                className="outline-none placeholder:fg-faint nice-scroll"
              />
            </div>
          );
        })()}
        <div className={compacta ? "contents" : "nc-tools relative mt-1 flex items-center gap-1"}>
          {hasPlus && <div className="relative order-1" ref={plus.refContenedor} onKeyDown={plus.alPulsarTecla}>
            <button
              type="button"
              ref={plus.refDisparador}
              aria-label={t("newChat.composer.plus")}
              title={t("newChat.composer.plus")}
              aria-haspopup="menu"
              aria-expanded={plusOpen}
              onClick={() => setPlusOpen((x) => !x)}
              disabled={busy && !(localPlus && canSteer)}
              className={`grid place-items-center rounded-full transition disabled:opacity-40 ${compacta ? "h-[30px] w-[30px]" : "h-9 w-9"} ${
                attachedImage || scopedSelection ? "fg" : "fg-muted"
              } hover:bg-hover hover:fg`}
            >
              <Plus size={compacta ? 16 : 19} className={`transition-transform duration-200 ${plusOpen ? "rotate-45" : ""}`} />
            </button>
            {plusOpen && (
              <div
                role="menu"
                aria-label={t("newChat.composer.plus")}
                className="nc-pop nc-card-in absolute bottom-[calc(100%+8px)] left-0 z-20 w-[290px] max-w-[calc(100vw-3rem)]"
              >
                {localPlus?.(() => setPlusOpen(false))}
                {onAttachImage && <PlusOption
                  icon={<ImageIcon size={15} />}
                  title={t("composer.attachImage")}
                  hint={t("composer.attachImageTitle")}
                  on={attachedImage !== null}
                  onLabel={t("newChat.composer.on")}
                  onClick={() => {
                    setPlusOpen(false);
                    onAttachImage();
                  }}
                />}
                {onAttachPdf && (
                  <PlusOption
                    icon={<FileText size={15} />}
                    title={t("composer.attachFile")}
                    hint={t("composer.attachFileHint")}
                    on={attachedFiles.length > 0}
                    onLabel={t("newChat.composer.on")}
                    onClick={() => {
                      setPlusOpen(false);
                      onAttachPdf();
                    }}
                  />
                )}
                {onTogglePlan && (
                  <PlusOption
                    icon={<ListChecks size={15} />}
                    title={t("newChat.plan.option")}
                    hint={t("newChat.plan.optionHint")}
                    on={planMode}
                    onLabel={t("newChat.composer.on")}
                    onClick={() => {
                      setPlusOpen(false);
                      onTogglePlan();
                    }}
                  />
                )}
                {onToggleGoal && (
                  <PlusOption
                    icon={<Flag size={15} />}
                    title={t("newChat.goal.option")}
                    hint={goalAvailable ? t("newChat.goal.optionHint") : t("newChat.goal.optionTaken")}
                    on={goalChip}
                    onLabel={t("newChat.composer.on")}
                    disabled={!goalAvailable}
                    onClick={() => {
                      setPlusOpen(false);
                      onToggleGoal();
                    }}
                  />
                )}
                {onToggleSectionSelect && (
                  <PlusOption
                    icon={<Crosshair size={15} />}
                    title={t("composer.selectSection")}
                    hint={t("composer.selectSectionTitle")}
                    on={sectionSelectMode || scopedSelection !== null}
                    onLabel={t("newChat.composer.on")}
                    onClick={() => {
                      setPlusOpen(false);
                      onToggleSectionSelect(!sectionSelectMode);
                    }}
                  />
                )}
              </div>
            )}
          </div>}
          {onToggleSectionSelect && (
            <button
              type="button"
              aria-label={sectionSelectMode ? t("composer.cancelSelection") : t("composer.selectSection")}
              title={sectionSelectMode ? t("composer.cancelSelectionTitle") : t("composer.selectSectionTitle")}
              aria-pressed={sectionSelectMode}
              onClick={() => onToggleSectionSelect(!sectionSelectMode)}
              disabled={busy}
              className={`order-3 inline-flex h-[30px] items-center gap-1.5 rounded-full transition hover:bg-hover disabled:opacity-40 ${
                compacta ? "w-[30px] justify-center" : "px-2 text-[13px]"
              } ${sectionSelectMode ? "bg-hover fg" : "fg-muted hover:fg"}`}
            >
              <Crosshair size={16} />
              {/* Its name on it, not only in the tooltip (spec local 2026-10-27); the
                  floating one-row box keeps the icon alone, it has no room. */}
              {!compacta && <span className="nc-tools-label">{t("composer.pointLabel")}</span>}
            </button>
          )}
          <div className="order-3 ml-auto flex min-w-0 items-center gap-0.5">
            {onModeChange && (
              <ModePicker
                mode={mode}
                modes={modes}
                free={freeLeft ?? null}
                onChange={onModeChange}
                {...(dynamisUpgradeHref ? { dynamisUpgradeHref } : {})}
                abierto={modeOpen}
                onAbrir={(v) => {
                  setModeOpen(v);
                  if (v) {
                    setEffortOpen(false);
                    onOpenModes?.();
                  }
                }}
                variant="pill"
                t={tr}
              />
            )}
            {/* Len mini thinks at one fixed low effort (the server sets it): there is nothing to choose, so no control. */}
            {onEffortChange && !(onModeChange !== undefined && (mode === "mini" || mode === "free")) && (
              <MandoEsfuerzo
                esfuerzo={effort}
                niveles={effortLevels}
                resuelveA={effortResolvesTo}
                onChange={onEffortChange}
                abierto={effortOpen}
                onAbrir={(v) => {
                  setEffortOpen(v);
                  if (v) setModeOpen(false);
                }}
                locked={onModeChange !== undefined && mode === "dynamis"}
                {...(effortLabel ? { label: effortLabel } : {})}
                variant="pill"
                t={tr}
              />
            )}
          </div>
          {/* EL BOTÓN SIGUE A LA CAJA: vacía y corriendo = ■; con texto y
              corriendo = «Dirigir», que corrige sin parar (salvo `/btw` o un
              mensaje al equipo); parado = enviar. */}
          <button
            type="button"
            onClick={busy && (!typed || onlyStop) ? onStop : () => void enviar()}
            // Sending, as opposed to stopping or waiting: what her place tints with her color (tokens.css).
            data-send={hasContent && !(bloqueado && typed) && !(busy && !typed) && !onlyStop ? "send" : "other"}
            disabled={(!busy && !hasContent) || (bloqueado && typed) || (uploading && typed)}
            aria-label={sendOverrideLabel && typed ? sendOverrideLabel : busy ? (typed && !onlyStop ? steer : t("composer.stop")) : t("composer.send")}
            title={sendOverrideLabel && typed ? sendOverrideLabel : busy ? (typed && !onlyStop ? steer : t("composer.stop")) : t("composer.send")}
            className={`order-4 ml-1 flex shrink-0 items-center justify-center gap-1.5 rounded-full transition active:scale-95 disabled:cursor-default disabled:active:scale-100 motion-reduce:active:scale-100 ${
              compacta ? "h-8 min-w-8" : "h-9 min-w-9"
            } ${
              bloqueado && typed
                ? "bg-[var(--nc-soft-2)] fg-faint"
                : busy && typed && !sendOverrideLabel && !onlyStop
                  ? "bg-[var(--fg)] px-3 text-[13px] font-medium text-[color:var(--bg-elev)]"
                  : busy || hasContent
                    ? "bg-[var(--fg)] text-[color:var(--bg-elev)]"
                    : "bg-[var(--nc-soft-2)] fg-faint"
            }`}
          >
            {busy && (!typed || onlyStop) ? (
              <Square size={12} className="fill-current" />
            ) : (
              <>
                <ArrowUp size={18} />
                {busy && !sendOverrideLabel && <span>{steer}</span>}
              </>
            )}
          </button>
        </div>
      </div>
      {debajo}
      {!compacta && <p className="mb-[-2px] mt-2 text-center text-[12px] fg-faint">{disclaimer ?? t(esJuego ? "newChat.composer.disclaimerGame" : esApp ? "newChat.composer.disclaimerApp" : "newChat.composer.disclaimer")}</p>}
    </div>
  );
}

function Chip({
  children,
  title,
  onRemove,
  removeLabel,
}: {
  children: ReactNode;
  title?: string;
  onRemove?: () => void;
  removeLabel: string;
}) {
  return (
    <span
      title={title}
      className="inline-flex max-w-full items-center gap-1.5 rounded-[10px] bg-[var(--nc-soft)] py-1 pl-2.5 pr-1 text-[12.5px] fg"
    >
      {children}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel}
          className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full fg-muted hover:bg-[var(--nc-soft-2)] hover:fg"
        >
          <X size={10} />
        </button>
      )}
    </span>
  );
}

function PlusOption({
  icon,
  title,
  hint,
  on,
  onLabel,
  onClick,
  disabled = false,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  on: boolean;
  onLabel: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      disabled={disabled}
      className="nc-pop-row disabled:cursor-default disabled:opacity-50"
    >
      <span className="grid w-6 shrink-0 place-items-center fg-muted">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block text-[14px] font-medium">{title}</b>
        <small className="block text-[12.5px] leading-snug fg-muted">{hint}</small>
      </span>
      {on && <span className="shrink-0 text-[12px] font-medium fg">{onLabel}</span>}
    </button>
  );
}

function hostOf(raw: string): string {
  try {
    const u = new URL(raw);
    const path = u.pathname + (u.search || "");
    return u.host + (path.length > 24 ? `${path.slice(0, 24)}…` : path);
  } catch {
    return raw.length > 40 ? `${raw.slice(0, 40)}…` : raw;
  }
}
