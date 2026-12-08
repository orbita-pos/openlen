// El chat de la app (escena 6 del prototipo): la conversación de esa página
// con Len, como escribirle a alguien. Sin pasos ni herramientas — eso es el
// chat de la web. Entra desde la derecha; se va con la flecha, deslizando a la
// derecha o con atrás. El estado vive en `useChat` (en la principal): Len
// sigue trabajando aunque lo cierres.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { AssistantFigure } from "@/components/workspace-v2/assistant/figure";
import { lookOfRow } from "@/lib/assistants/look";
import type { ClienteDeOpenLen } from "@/components/llamada/cliente";
import { Cara } from "../cara";
import { Icono } from "../iconos";
import { useDeslizar } from "../deslizar";
import { devolverFoco } from "../foco";
import { useAtras } from "../atras";
import { TarjetaDeLaApp } from "../llamada/tarjetas";
import { claveDeAvance, cualDia, diaLocal, type ElementoDelHilo } from "./hilo";
import { conGesto, type Gesto, type Micro } from "./grabadora";
import { useNota } from "./use-nota";
import type { Chat } from "./use-chat";
import { ElegirAdjunto } from "./elegir-adjunto";
import { achicarFoto, MAX_FOTOS } from "./foto";
import { alRestaurarFoto, tomarFotoRestaurada } from "./camara";
import type { AgentToCreate } from "../asistente/welcome-creator";
import { tamanoArchivo } from "./archivos";
import { useSeguirChat } from "./use-seguir-chat";
import { DeliveredCards } from "./delivered-cards";
import { SourcesCard } from "./sources-card";
import { useSubagentes } from "./use-subagentes";
import { SubagentesLineas } from "./subagentes-lineas";
import { LenRequestCard } from "../asistente/len-request-card";
import { BotonHerramientasDeAgente } from "../asistente/agent-tools";
import { listLenArtifacts, type LenArtifactItem } from "../api/len-artifacts";
import "../asistente/her-chat.css";
import type { LenRequestRef } from "@/lib/assistants/len-request-ref";
import type { LenRequestView } from "@/lib/assistants/len-requests";
import { AvisosDeLen } from "./avisos";
import { TarjetasDeHerramientas } from "../herramientas/tool-cards";
import { VisualDelChat } from "./visual";
import { TextoDeLen } from "./texto-de-len";

const reloj = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const ladoDe = (e: ElementoDelHilo): "me" | "len" | null =>
  e.tipo === "tu" || e.tipo === "voz" ? "me" : e.tipo === "len" || e.tipo === "visual" || e.tipo === "verEnTuPagina" || e.tipo === "fallo" || e.tipo === "tarjeta" || e.tipo === "crearAgente" ? "len" : null;

interface Props {
  abierto: boolean;
  chat: Chat;
  cliente: ClienteDeOpenLen;
  projectId: string;
  idioma: string;
  /** La llamada pequeña flota encima: el hilo le deja sitio (.has-pip del prototipo). */
  conPip: boolean;
  onCerrar: () => void;
  /** Absent: no call button (Len's chat in your space). */
  onLlamar?: () => void;
  /** Absent: there is no page to look at (no pages, only your agents): a turn that changed something doesn't offer it. */
  onVerPagina?: () => void;
  onEquipo?: () => void;
  /** Desde «Entregado»: la clave del elemento del hilo que hay que traer a la vista (el turno que entregó). */
  enfocar?: string | null;
  onEnfocado?: () => void;
  /** An event task's push: the card to bring into view over the conversation. */
  resaltarAviso?: string | null;
  /** A project tool's `sendPrompt` (spec local 2026-11-04-herramientas-hechas-por-len, §4.4, §4.14): each new `n`
   *  REPLACES the composer's text, as the web's `pendingDraft` does; the person sends it, never the app. */
  borrador?: { texto: string; n: number } | null;
  /** The «Crear» cards (§4.10): «Abrir» an installed tool, «Abrir proyecto» a tool's project, and the person's tools changed. */
  onAbrirHerramienta?: (installationId: string) => void;
  onAbrirProyecto?: (projectId: string) => void;
  onHerramientasCambiaron?: () => void;
  /** Talking with the person's own assistant, not Len (phase 5): her name and colour in the header, and none of Len's
   *  own (the call, Equipo, his event and tool cards). `id` lets her chat list and open her own tools. */
  asistente?: { readonly id?: string; readonly name: string; readonly color: string; readonly look?: unknown };
  /** The signed-in person (her chat): what her tools are told in their context. */
  persona?: { readonly name: string };
  /** Her chat on the phone (spec local 2026-11-16-movil-es-tu-asistente, §5.5): the project on the screen, whose event
   *  and tool cards show here, as in Len's chat. Her own `projectId` is her home. */
  cardsProjectId?: string | null;
  /** Her chat (spec local 2026-11-16-movil-es-tu-asistente, §5.4): Len's cards — how each is going (the main screen
   *  follows them: her sheet shows Len working too) and where they lead. */
  lenCards?: {
    readonly byFila: ReadonlyMap<string, LenRequestView>;
    readonly onStop: (turnoId: string) => void;
    readonly projectTitle: (projectId: string) => string;
    /** No longer in your list (deleted, no longer shared): its card offers nothing to open. */
    readonly projectGone?: (projectId: string) => boolean;
    readonly onCompare: (ref: LenRequestRef) => void;
    readonly onPublish: (ref: LenRequestRef) => void;
    readonly onOpen?: (ref: LenRequestRef) => void;
  };
  /** Len's chat in your space (28/11): his `create_assistant` card opens the creator here. */
  onCrearAgente?: (a: AgentToCreate) => void;
  /** Shown while the conversation is empty (your space: what to ask Len for). */
  pista?: string;
  /** THE HOME SCREEN (spec local 2026-11-28-movil-como-gemini): the chat is the app, always open — no swipe or back to
   *  close it, no back button, not a modal. */
  inicio?: boolean;
  /** Home: the top bar (☰ · «Nombre ▾» · account) in place of the face, the name and the back button. Her tools and
   *  Len's call button stay after it. */
  cabecera?: ReactNode;
  /** Home: what an empty conversation shows (greeting and suggestions); wins over `pista`. */
  vacio?: ReactNode;
}

export function PantallaChat({ abierto, chat, cliente, projectId, idioma, conPip, onCerrar, onLlamar, onVerPagina, onEquipo, enfocar, onEnfocado, resaltarAviso, borrador, onAbrirHerramienta, onAbrirProyecto, onHerramientasCambiaron, asistente, persona, cardsProjectId, lenCards, onCrearAgente, pista, inicio = false, cabecera, vacio }: Props) {
  // Whose cards: Len's chat, its project's; her chat, the project on the phone's screen (none: no cards).
  const proyectoDeLasTarjetas = asistente ? cardsProjectId ?? null : projectId;
  const t = useTranslations("movil.chat");
  const tp = useTranslations("movil.principal");
  const tl = useTranslations("movil.llamada");
  const tq = useTranslations("movil.equipo");
  const ta = useTranslations("movil.adjuntos");
  const [texto, setTexto] = useState("");
  const subagentes = useSubagentes(cliente, projectId, chat.elementos);
  // Las fotos elegidas esperan arriba del campo (como WhatsApp) hasta que las
  // mandas con tu mensaje (Jesús, 01/10: mandarla al elegirla «no le gustará
  // a la gente»). Hasta MAX_FOTOS, ya achicadas: la vista previa nunca decodifica
  // la foto entera de la cámara (28/11, un teléfono de 4 GB).
  const [adjuntas, setAdjuntas] = useState<readonly { foto: Blob; url: string }[]>([]);
  const [micro, setMicro] = useState<Micro>({ fase: "quieto" });
  const microRef = useRef<Micro>({ fase: "quieto" });
  const [arrastre, setArrastre] = useState(0);
  const { log, contenido, puedeBajar, alFinal } = useSeguirChat(abierto, projectId, chat.elementos, enfocar, onEnfocado);
  const campo = useRef<HTMLTextAreaElement>(null);
  const volver = useRef<HTMLButtonElement>(null);
  const [archivos,setArchivos] = useState<File[]>([]);
  const [errorAdjunto,setErrorAdjunto] = useState<string|null>(null);
  const [lenArtifacts, setLenArtifacts] = useState<{ id: string; items: LenArtifactItem[] } | null>(null);
  const lenArtifactsSeq = useRef(0);
  const wasWorking = useRef(chat.trabajando);
  const asistenteId = asistente?.id ?? null;
  const visibleLenArtifacts = asistenteId && lenArtifacts?.id === asistenteId ? lenArtifacts.items : [];
  useEffect(() => {
    const seq = ++lenArtifactsSeq.current;
    if (!abierto || !asistenteId) {
      if (!asistenteId) setLenArtifacts(null);
      return;
    }
    const ctrl = new AbortController();
    void listLenArtifacts(cliente, asistenteId, ctrl.signal).then((items) => {
      if (!ctrl.signal.aborted && lenArtifactsSeq.current === seq && items !== null) {
        setLenArtifacts({ id: asistenteId, items });
      }
    });
    return () => ctrl.abort();
  }, [abierto, asistenteId, cliente]);
  useEffect(() => {
    const prev = wasWorking.current;
    wasWorking.current = chat.trabajando;
    if (!prev || chat.trabajando || !abierto || !asistenteId) return;
    const seq = ++lenArtifactsSeq.current;
    const ctrl = new AbortController();
    void listLenArtifacts(cliente, asistenteId, ctrl.signal).then((items) => {
      if (!ctrl.signal.aborted && lenArtifactsSeq.current === seq && items !== null) {
        setLenArtifacts({ id: asistenteId, items });
      }
    });
    return () => ctrl.abort();
  }, [chat.trabajando, abierto, asistenteId, cliente]);
  useEffect(()=>{setArchivos([]);setAdjuntas(xs=>{for(const x of xs){URL.revokeObjectURL(x.url);vistas.current.delete(x.url)}return []});setTexto("");setErrorAdjunto(null)},[projectId]);
  const borradorN = borrador?.n;
  useEffect(() => {
    if (borradorN === undefined || !borrador) return;
    setTexto(borrador.texto);
    campo.current?.focus({ preventScroll: true });
    // Only a new draft (its `n`) replaces what is written.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [borradorN]);
  const vistos = useRef(chat.elementos.length);
  const deslizar = useDeslizar({ hacia: "derecha", rapido: true, activo: abierto && !inicio, clave: projectId, alSoltar: onCerrar });
  useAtras(abierto && !inicio, onCerrar);
  useEffect(() => {
    if (!abierto) return;
    const antes = document.activeElement as HTMLElement | null;
    volver.current?.focus({ preventScroll: true });
    return () => devolverFoco(antes);
  }, [abierto, projectId]);

  const limite = useRef<() => void>(() => {});
  const nota = useNota(() => limite.current());
  const enviarNota = async () => {
    const n = await nota.terminar();
    if (n) { alFinal(); chat.mandarNota(n); }
  };
  useEffect(() => {
    // A los 2 minutos la nota se envía sola.
    limite.current = () => {
      microRef.current = { fase: "quieto" };
      setMicro(microRef.current);
      void enviarNota();
    };
  });

  useEffect(() => { vistos.current = chat.elementos.length; });
  useLayoutEffect(() => {
    const el = campo.current;
    if (!el) return;
    const ajustar = () => { el.style.height = "44px"; el.style.height = `${Math.min(132, Math.max(44, el.scrollHeight))}px`; };
    ajustar();
    let ancho = el.clientWidth;
    const observador = new ResizeObserver(() => {
      // El ancho cambia al girar o redimensionar; el alto lo ajusta el texto.
      if (el.clientWidth !== ancho) { ancho = el.clientWidth; ajustar(); }
    });
    observador.observe(el);
    return () => observador.disconnect();
  }, [texto, abierto]);
  // Las vistas previas se liberan al quitarlas, mandarlas o salir.
  const vistas = useRef(new Set<string>());
  useEffect(() => () => { for (const u of vistas.current) URL.revokeObjectURL(u); vistas.current.clear(); }, []);
  const ponerFotos = (fs: Blob[]) => {
    void Promise.all(fs.map((f) => achicarFoto(f).catch(() => f))).then((chicas) => {
      setAdjuntas((xs) => {
        const nuevas = chicas.slice(0, Math.max(0, MAX_FOTOS - xs.length)).map((foto) => {
          const url = URL.createObjectURL(foto);
          vistas.current.add(url);
          return { foto, url };
        });
        return [...xs, ...nuevas];
      });
    });
  };
  // The camera's photo when Android closed the app while the camera was open (camara.ts): above the field, to send.
  useEffect(() => alRestaurarFoto(() => { const b = tomarFotoRestaurada(); if (b) ponerFotos([b]); }), []);
  const soltarVista = (url: string) => { URL.revokeObjectURL(url); vistas.current.delete(url); };

  const gesto = (g: Gesto) => {
    const r = conGesto(microRef.current, g);
    microRef.current = r.micro;
    setMicro(r.micro);
    setArrastre(r.arrastre);
    if (r.efecto === "empezar") {
      void nota.empezar().then((x) => {
        if (x !== "sinMicro") return;
        microRef.current = { fase: "quieto" };
        setMicro(microRef.current);
        chat.avisar("sinMicro");
      });
    } else if (r.efecto === "cancelar") nota.cancelar();
    else if (r.efecto === "enviar") void enviarNota();
  };

  const quitarAdjunta = (url: string) => {
    soltarVista(url);
    setAdjuntas((xs) => xs.filter((x) => x.url !== url));
  };
  const mandarTexto = () => {
    const x = texto.trim();
    if (!x && !adjuntas.length && !archivos.length) return;
    alFinal();
    setTexto("");
    chat.mandar(x, adjuntas.map((a) => a.foto), archivos);
    setArchivos([]);setErrorAdjunto(null);
    for (const a of adjuntas) soltarVista(a.url);
    setAdjuntas([]);
  };
  // Con texto o con una foto puesta, el botón envía (no graba).
  const hayTexto = texto.trim().length > 0 || adjuntas.length > 0 || archivos.length > 0;
  const grabando = micro.fase === "grabando";
  const fija = micro.fase === "grabando" && micro.fijo;
  const avance = claveDeAvance(chat.avance);
  const linea = chat.trabajando ? t(`avance.${avance ?? "trabajando"}`) : subagentes.trabajando > 0 ? t("subagentes.trabajando", { n: subagentes.trabajando }) : chat.pregunta ? t("tienePregunta") : "";
  const cara = grabando ? "escuchando" : chat.trabajando ? "pensando" : chat.pregunta ? "avisando" : "reposo";

  const ultimoMio = chat.elementos.map(ladoDe).lastIndexOf("me");
  const hoy = diaLocal(Date.now());
  // `as`: si no, TypeScript lo deja en `null` tras el map (no sigue asignaciones dentro de callbacks).
  let previo = null as "me" | "len" | null;
  const filas = chat.elementos.map((e, i) => {
    if (e.tipo === "verEnTuPagina" && !onVerPagina) return null;
    if (e.tipo === "subagentes") return <div className="ch-row is-len is-cont" key={e.clave} data-clave={e.clave}>
      <SubagentesLineas runs={subagentes.porFila.get(e.fila) ?? []} parar={subagentes.parar} />
    </div>;
    if (e.tipo === "lenPedidos") return <div className="ch-row is-len is-cont" key={e.clave} data-clave={e.clave}>
      {e.refs.map((r) => <LenRequestCard key={r.filaId} view={lenCards?.byFila.get(r.filaId)} lenRef={r} projectTitle={lenCards?.projectTitle(r.projectId) ?? ""} gone={lenCards?.projectGone?.(r.projectId) ?? false} name={asistente?.name ?? ""}
        onStop={(turno) => lenCards?.onStop(turno)} onCompare={() => lenCards?.onCompare(r)} onPublish={() => lenCards?.onPublish(r)} onOpen={() => lenCards?.onOpen?.(r)} />)}
    </div>;
    if (e.tipo === "origen") return <div className="ch-day" key={e.clave}>{e.origen === "len" ? t("deLen", { project: e.proyecto }) : t("subagentes.origen")}</div>;
    if (e.tipo === "dia") {
      previo = null;
      const c = cualDia(e.dia, hoy);
      const etiqueta = c === "hoy" ? t("hoy") : c === "ayer" ? t("ayer") : new Date(`${e.dia}T12:00:00`).toLocaleDateString(idioma, { weekday: "long", day: "numeric", month: "long" });
      // Como el prototipo («Hoy 9:41»): el día y la hora del primer mensaje de ese día.
      const hora = new Date(e.t).toLocaleTimeString(idioma, { hour: "numeric", minute: "2-digit" });
      return (
        <div key={e.clave} className="ch-day">
          {etiqueta} {hora}
        </div>
      );
    }
    if (e.tipo === "llamada") {
      previo = null;
      return (
        <div key={e.clave} className="ch-call">
          <Icono nombre="phone" />
          {t("llamada", { dur: reloj(e.segundos) })}
        </div>
      );
    }
    if (e.tipo === "aviso") {
      previo = null;
      return (
        <p key={e.clave} className="ch-day">
          {e.aviso === "sinMicro" ? `${t("sinMicro")} ${tl("microAjustes")}` : t("tope")}
        </p>
      );
    }
    const quien = ladoDe(e) ?? "len";
    const cls = ["ch-row", `is-${quien}`, previo === quien && "is-cont", i >= vistos.current && "is-new", (e.tipo === "verEnTuPagina" || e.tipo === "tarjeta" || e.tipo === "crearAgente") && "is-card", e.tipo === "visual" && "is-visual"]
      .filter(Boolean)
      .join(" ");
    previo = quien;
    const recibido = (e.tipo === "tu" || e.tipo === "voz") && e.estado === "ok";
    const leido = i === ultimoMio && recibido && (!!chat.turnoId || chat.elementos.slice(i + 1).some(x => x.tipo === "len" || x.tipo === "visual" || x.tipo === "verEnTuPagina"));
    return (
      <div key={e.clave} className={cls} data-clave={e.clave}>
        <Burbuja e={e} chat={chat} cliente={cliente} projectId={projectId} idioma={idioma} onVerPagina={onVerPagina} onCrearAgente={onCrearAgente} onInstalada={() => onHerramientasCambiaron?.()} onPromptVisual={(text) => { alFinal(); chat.mandar(text); }} />
        {leido && <span className="ch-rcpt">{t("leido")}</span>}
      </div>
    );
  });

  return (
    <section ref={deslizar} className={`lm-layer lm-chat${asistente ? " is-ella" : ""}${abierto ? " is-on" : ""}${conPip ? " has-pip" : ""}${adjuntas.length || archivos.length ? " con-adjunta" : ""}${errorAdjunto ? " con-adjuntos-error" : ""}`} aria-hidden={!abierto} inert={!abierto} role="dialog" aria-label={asistente?.name ?? "Len"} aria-modal={(abierto && !inicio) || undefined} onKeyDown={e => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === "Escape" && !inicio) { e.preventDefault(); e.stopPropagation(); onCerrar(); }
      if (e.key === "Tab" && !inicio) {
        const bs = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),textarea:not(:disabled),a[href]')];
        if (e.shiftKey && document.activeElement === bs[0]) { e.preventDefault(); bs.at(-1)?.focus(); }
        if (!e.shiftKey && document.activeElement === bs.at(-1)) { e.preventDefault(); bs[0]?.focus(); }
      }
    }}>
      <header className={`ch-top${cabecera ? " ch-top-inicio" : ""}`}>
        {cabecera ?? <>
        <button ref={volver} type="button" className="ch-btn" aria-label={t("volver")} onClick={onCerrar}>
          <Icono nombre="back" />
        </button>
        <div className="ch-who">
          {asistente ? <span className="ch-face ch-face-asistente"><AssistantFigure look={lookOfRow(asistente)} size={60} /></span> : <Cara estado={cara} className="ch-face" />}
          <b className="ch-name">{asistente?.name ?? "Len"}</b>
          <span className={`ch-st${linea ? " is-on" : ""}${chat.trabajando ? " ch-live" : ""}`}>{linea}</span>
        </div>
        </>}
        {!asistente && onLlamar && (
          <button type="button" className="ch-btn" aria-label={tp("llamar")} onClick={onLlamar}>
            <Icono nombre="phone" />
          </button>
        )}
        {onEquipo && !asistente && !cabecera && <button type="button" className="ch-equipo" onClick={onEquipo}>@ {tq("titulo")}</button>}
        {asistenteId && (
          <BotonHerramientasDeAgente
            key={asistenteId}
            abierto={abierto}
            cliente={cliente}
            tools={visibleLenArtifacts}
            idioma={idioma}
            persona={persona}
            onPrompt={(text) => {
              setTexto(text);
              campo.current?.focus({ preventScroll: true });
            }}
            onRemoved={(toolId) =>
              setLenArtifacts((cur) => (cur && cur.id === asistenteId ? { ...cur, items: cur.items.filter((x) => x.id !== toolId) } : cur))
            }
          />
        )}
      </header>

      <div className="ch-historial">
      {/* «Len que avisa» (spec local 2026-11-03-len-que-avisa, §8): an event task's cards, over the conversation. */}
      {proyectoDeLasTarjetas && <AvisosDeLen cliente={cliente} projectId={proyectoDeLasTarjetas} abierto={abierto} resaltar={resaltarAviso ?? null} />}
      {proyectoDeLasTarjetas && <TarjetasDeHerramientas
        cliente={cliente}
        projectId={proyectoDeLasTarjetas}
        abierto={abierto}
        idioma={idioma}
        onAbrirHerramienta={(id) => onAbrirHerramienta?.(id)}
        onAbrirProyecto={(id) => onAbrirProyecto?.(id)}
        onHerramientasCambiaron={() => onHerramientasCambiaron?.()}
      />}
      <div className="ch-log" ref={log} role="log" aria-live="polite" aria-relevant="additions text">
        <div className="ch-contenido" ref={contenido}>
        {chat.elementos.length === 0 && !chat.trabajando && (vacio ?? (pista && <p className="ch-pista">{pista}</p>))}
        {filas}
        {chat.trabajando && (
          <div className={`ch-row is-len${previo === "len" ? " is-cont" : ""}`}>
            <div className="ch-b ch-typing" aria-label={t("avance.trabajando")}>
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
        </div>
      </div>
      {puedeBajar && <button className="ch-volver-final" type="button" aria-label={t("irAlUltimo")} onClick={alFinal}><Icono nombre="arrowR" /></button>}
      </div>

      <div className="ch-foot" data-no-deslizar>
        {errorAdjunto && <p className="app-adjuntos-error" role="alert">{ta(errorAdjunto)}</p>}
        {(adjuntas.length>0 || archivos.length>0) && <div className="app-pendientes" data-no-deslizar>
          {adjuntas.map((a) => <div className="app-adjunta" key={a.url}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.url} alt=""/>
            <button type="button" onClick={() => quitarAdjunta(a.url)} aria-label={t("quitarFoto")}><Icono nombre="x"/></button>
          </div>)}
          {archivos.map((f,i)=><div className="app-archivo-pendiente" key={`${i}:${f.name}`}><b>{f.name}</b><small>{tamanoArchivo(f.size)}</small><button type="button" aria-label={ta("quitar",{nombre:f.name})} onClick={()=>setArchivos(fs=>fs.filter((_,j)=>j!==i))}>×</button></div>)}
        </div>}
        <div className="lm-comp">
          <ElegirAdjunto key={projectId} cantidad={archivos.length} fotosPuestas={adjuntas.length} disabled={chat.trabajando || grabando} onError={setErrorAdjunto} onArchivos={fs=>setArchivos(xs=>[...xs,...fs])} onFotos={ponerFotos}/>
          <div className={`lm-field${grabando ? " is-rec" : ""}`}>
            {/* textarea y no input: en un <input> Chrome pone encima del
                teclado su barra negra de autocompletar (contraseñas,
                direcciones), que se comía el poco sitio que deja el teclado. */}
            <textarea
              ref={campo}
              rows={1}
              placeholder={t("mensaje")}
              autoComplete="off"
              enterKeyHint="send"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  mandarTexto();
                }
              }}
            />
            <div className="lm-rec">
              <i className="lm-rec-dot" />
              <span className="lm-rec-t">{reloj(nota.segundos)}</span>
              <div className="lm-rec-wave">
                {Array.from({ length: 22 }, (_, k) => {
                  const n = nota.niveles[k - (22 - nota.niveles.length)];
                  return <i key={k} style={{ height: n === undefined ? "12%" : `${Math.round(16 + n * 84)}%` }} />;
                })}
              </div>
              <span className="lm-rec-hint" style={fija ? undefined : { transform: `translateX(${arrastre * 0.6}px)`, opacity: Math.max(0, 1 + arrastre / 140) }}>
                {fija ? (
                  <button type="button" className="lm-link" onClick={() => gesto({ tipo: "cancelar" })}>
                    {t("cancelar")}
                  </button>
                ) : (
                  t("deslizaCancelar")
                )}
              </span>
            </div>
          </div>
          <button
            type="button"
            className={`lm-mic${grabando ? " is-rec" : ""}`}
            aria-label={hayTexto || fija ? t("enviar") : t("grabar")}
            onPointerDown={(e) => {
              if (hayTexto) return;
              e.preventDefault();
              if (microRef.current.fase === "quieto") e.currentTarget.setPointerCapture(e.pointerId);
              gesto({ tipo: "bajar", t: performance.now(), x: e.clientX });
            }}
            onPointerMove={(e) => {
              if (microRef.current.fase !== "grabando") return;
              const b = e.currentTarget;
              gesto({ tipo: "mover", x: e.clientX, escala: b.getBoundingClientRect().width / b.offsetWidth || 1 });
            }}
            onPointerUp={() => {
              if (!hayTexto) gesto({ tipo: "subir", t: performance.now() });
            }}
            onClick={() => {
              if (hayTexto) mandarTexto();
            }}
          >
            <Icono nombre={hayTexto || fija ? "send" : "mic"} />
          </button>
        </div>
      </div>
    </section>
  );
}

function Burbuja({ e, chat, cliente, projectId, idioma, onVerPagina, onCrearAgente, onInstalada, onPromptVisual }: {
  e: ElementoDelHilo;
  chat: Chat;
  cliente: ClienteDeOpenLen;
  projectId: string;
  idioma: string;
  onVerPagina?: () => void;
  onCrearAgente?: (a: AgentToCreate) => void;
  /** A tool installed from a card here: the app reads the person's tools again. */
  onInstalada: () => void;
  /** A visual's `sendPrompt`: goes as the person's message (or correction while a turn runs). */
  onPromptVisual: (text: string) => void;
}) {
  const t = useTranslations("movil.chat");
  const ta = useTranslations("movil.adjuntos");
  const estado = useTranslations("movil.tarjetas");
  const tas = useTranslations("movil.asistente");
  const otraVez = (
    <>
      {" "}
      <button type="button" className="lm-link" onClick={() => chat.reintentar(e.clave)}>
        {t("reintentar")}
      </button>
      {" · "}
      <button type="button" className="lm-link" onClick={() => chat.borrar(e.clave)}>
        {t("borrar")}
      </button>
    </>
  );
  switch (e.tipo) {
    case "tu":
      return (
        <>
          {e.fotos?.map((foto, i) => (
            <div className="ch-b ch-photo" key={`${i}:${foto}`}>
              {/* La app es Vite, no Next: aquí no hay next/image. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={foto} alt="" />
            </div>
          ))}
          {e.archivos?.map((f,i)=><div className="ch-b ch-file" key={`${i}:${f.name}`}><b>{f.name}</b><small>{(f.kind??"pdf").toUpperCase()} · {tamanoArchivo(f.size)}</small></div>)}
          {e.texto && <div className="ch-b">{e.texto}</div>}
          {e.estado === "enviando" && <span className="ch-rcpt" role="status">{estado("enviando")}</span>}
          {(e.estado === "noSeEnvio" || e.estado === "noSeSubio") && (
            <span className="ch-rcpt">
              {e.estado === "noSeSubio" ? ta("subida") : t(e.estado)}
              {otraVez}
            </span>
          )}
        </>
      );
    case "voz":
      return (
        <>
          <div className="ch-b lm-vn">
            <button type="button" className="lm-vn-play" aria-label={t("escuchar")} onClick={() => void new Audio(e.url).play().catch(() => {})}>
              <Icono nombre="play" />
            </button>
            <div className="lm-vn-bars">
              {e.barras.map((h, k) => (
                <i key={k} style={{ height: `${h}%` }} />
              ))}
            </div>
            <span className="lm-vn-d">{reloj(e.segundos)}</span>
          </div>
          <div className="ch-tr">
            {e.transcripcion ? `«${e.transcripcion}»` : e.estado === "transcribiendo" ? <span className="ch-live">{t("transcribiendo")}</span> : t("noSeEntendio")}
            {e.estado === "enviando" && <span role="status"> {estado("enviando")}</span>}
            {e.estado === "noSeEnvio" && ` ${t("noSeEnvio")}`}
            {(e.estado === "noSeEntendio" || e.estado === "noSeEnvio") && otraVez}
          </div>
        </>
      );
    case "len":
      // Markdown, drawn as the web does (texto-de-len.tsx); what the person wrote ("tu") stays literal.
      return (
        <div className="ch-b ch-md">
          <TextoDeLen texto={e.texto} />
        </div>
      );
    case "fallo":
      return <div className="ch-b">{t("fallo")}</div>;
    case "verEnTuPagina":
      return (
        <div className="ch-card">
          <button type="button" className="ch-card-act" onClick={onVerPagina}>
            {t("verEnTuPagina")}
            <Icono nombre="arrowR" />
          </button>
        </div>
      );
    case "tarjeta":
      return (
        <div className="ch-card">
          <TarjetaDeLaApp x={e.tarjeta} cliente={cliente} projectId={projectId} idioma={idioma} onInstalada={onInstalada} />
        </div>
      );
    case "crearAgente":
      return (
        <div className="ch-card">
          <p className="ch-card-txt">{tas("agenteListo")}</p>
          {onCrearAgente && (
            <button type="button" className="ch-card-act" data-crear-este-agente="" onClick={() => onCrearAgente({ agent: e.agent, ...(e.look ? { look: e.look } : {}) })}>
              {tas("crearElAgente")}
              <Icono nombre="arrowR" />
            </button>
          )}
        </div>
      );
    case "entregado":
      return <DeliveredCards cliente={cliente} archivos={e.archivos} />;
    case "fuentes":
      return <SourcesCard cliente={cliente} sources={e.fuentes} />;
    case "visual":
      return <VisualDelChat widgetId={e.widgetId} widget={e.widget} final={e.final} cliente={cliente} onPrompt={onPromptVisual} onState={chat.reportVisualState} />;
    default:
      return null;
  }
}
