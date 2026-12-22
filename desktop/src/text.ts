import type { AbstractIntlMessages } from "next-intl";

/** What only the desktop says; everything else is the web's own catalog. */
const OWN = {
  en: {
    agent: "Claude",
    asks: "Claude asks for your permission",
    placeholder: "Write to Claude…",
    disclaimer: "Your Claude Code, on this computer. It can make mistakes. The chats are kept on this computer.",
    disclaimerApart: "Your Claude Code, on this computer. What you use may be charged apart from your Claude plan. It can make mistakes.",
    title: "What are we doing today?",
    subtitle: "It follows your Claude Code permissions and asks you about the rest.",
    /** Why a turn ended badly: one line per code of `src-tauri/src/runs.rs`, `claude.rs` and `billing.rs`. */
    ends: {
      notInstalled: "Claude Code wasn't found on this computer. Install it, then send your message again.",
      signedOut: "Claude Code isn't signed in. Sign in above, then send your message again.",
      unknownAccount: "Couldn't check which account Claude Code uses, so nothing was sent. Updating Claude Code may fix it.",
      paidApart: "Your Claude Code uses an API key or another account that may be charged apart from your Claude plan. Nothing has been sent.",
      startFailed: "Claude Code didn't start. Send your message again to retry.",
      resumeFailed: "The conversation with Claude couldn't be recovered. Your next message starts a new one.",
      exited: "Claude Code closed before finishing. Send another message to reconnect and go on.",
      refused: "Claude declined to go on with this request.",
      limit: "Claude reached the limit of one answer. Ask it to go on.",
      choiceRefused: "Claude couldn't use that model, effort or mode, so nothing was sent. Your account may not include it, or it may need extra credits. Choose another below the box.",
      folderGone: "This chat's folder is no longer where it was, so nothing was sent. Put it back, or open a new chat.",
      fileGone: "An attached file can't be read any more, so nothing was sent. Attach it again.",
      busy: "Claude is still finishing the previous message.",
      closing: "The app is closing.",
      otherAccount: "This chat belongs to another Claude account. Open a new one.",
      unreadable: "This chat's file can't be read. Open a new one.",
      interrupted: "Len Desktop closed before Claude finished. What it had written is here; send a message to go on.",
      unknown: "Claude couldn't finish. Send your message again to retry.",
    },
    signIn: {
      title: "Claude Code isn't signed in on this computer.",
      start: "Sign in to Claude Code",
      api: "Use Anthropic's API (paid apart)",
      accept: "Use it",
      waiting: "Finish signing in in your browser.",
      cancel: "Cancel",
      failed: "Couldn't sign in. Try again.",
      install: "Install Claude Code",
      retry: "Check again",
    },
    openlen: {
      suggestion: "My OpenLen projects",
      suggestionText: "Show me my OpenLen projects.",
      signIn: "Connect OpenLen so Claude can see and edit your projects.",
      connect: "Connect",
      waiting: "Finish connecting OpenLen in your browser.",
      skip: "Not now",
      failed: "That request to connect is over. Start a new chat to get another.",
      untitled: "OpenLen project",
      draft: "Draft",
      open: "Open in OpenLen",
      look: "See how it looks",
      lookText: "Show me how the draft of «{title}» looks now with OpenLen's view_page.",
      measured: "What OpenLen measured",
      capture: "How the draft of {title} looks",
      approve: "Review in OpenLen",
      visit: "Open the site",
      states: {
        open: "There is no picture of it yet.",
        saving: "Saving the change…",
        saved: "The change is saved in the draft. The published site is the same.",
        looking: "Looking at the page…",
        seen: "This is the saved draft, not the published site.",
        unseen: "OpenLen couldn't take the picture. You can see the draft on the web.",
        conflict: "Somebody changed this file meanwhile, so nothing was overwritten. Claude has to read it again.",
        readOnly: "You can view this project but not edit it.",
        unknown: "It was cut short, so the change may or may not be saved. Look at the draft before going on.",
        approval: "Nothing has changed on the web yet. OpenLen is waiting for your approval.",
        published: "It is published.",
      },
      other: "This is not the project of this chat.",
      was: "Before",
      becomes: "After",
      steps: {
        list_projects: "See your OpenLen projects",
        get_project: "Open an OpenLen project",
        create_project: "Create an OpenLen project",
        read_file: "Read a file of the project",
        search_files: "Search in the project",
        edit_file: "Change the draft",
        write_file: "Write a file of the draft",
        delete_file: "Delete a file of the draft",
        view_page: "Look at the draft",
        get_diagnostics: "Check the app for errors",
        get_docs: "Read OpenLen's guide",
        publish: "Ask to publish",
        unpublish: "Ask to take the site offline",
      },
    },
    len: {
      choose: "Who you talk to",
      back: "Back to Claude",
      about: { claude: "With your Claude Code", chatgpt: "With your Codex", gemini: "With your Antigravity", len: "Your pages and apps" },
      title: "Talk to Len",
      says: "Len builds your pages and apps on OpenLen, with your account and your credits. Sign in once in your browser.",
      signIn: "Sign in to OpenLen",
      waiting: "Finish signing in in your browser.",
      again: "Open the browser again",
      cancel: "Cancel",
      failed: "Couldn't sign in. Try again.",
      signOut: "Sign out",
      projects: "Your projects",
      newProject: "New project",
      loading: "Loading…",
      unreachable: "OpenLen can't be reached.",
      retry: "Try again",
      browser: "Open in the browser",
      noPage: "The page can't be shown here yet. You can open it in the browser.",
    },
    models: { model: "Model", effort: "Effort", more: "More models", credits: "Requires usage credits", levels: { low: "Low", medium: "Medium", high: "High", xhigh: "Very high", max: "Max", ultra: "Ultra" } },
    modes: {
      title: "Permission mode",
      auto: { name: "Automatic", says: "It does what it sees as low risk, blocks the rest and rarely asks." },
      default: { name: "Manual", says: "It asks before changing files or running commands your settings don't already allow." },
      acceptEdits: { name: "Accept edits", says: "It changes and deletes files in its folders without asking. It still asks for the other commands." },
      plan: { name: "Plan", says: "It looks and proposes a plan. It changes nothing until you accept it." },
    },
    plus: {
      files: "Add files or photos",
      folder: "Add folder",
      choose: "Choose another folder",
      leave: "Remove",
      trust: "Choose a folder you trust: Claude will follow its settings",
    },
    terminal: {
      title: "Terminal",
      add: "New terminal",
      hide: "Hide the terminal",
      end: "Close",
      size: "Width of the terminal",
      failed: "The terminal could not be opened. Check that this chat's folder is still there.",
    },
    changes: {
      title: "Changed files",
      close: "Close changes",
      none: "Claude hasn't changed any files in this chat.",
      fresh: "new",
      long: "This change is too long to show here.",
      only: "Only what Claude edits itself. Files changed by a command it ran don't show here.",
    },
    window: {
      chats: "Chats",
      newChat: "New chat",
      search: "Search chats",
      nothing: "No chat with that name.",
      project: "Project page",
      changes: "Changed files",
      folder: "Claude's folder",
      theme: "Theme",
      noTheme: "No theme",
      minimize: "Minimize",
      maximize: "Maximize",
      restore: "Restore",
      close: "Close",
    },
    chats: {
      busy: "Claude is working in this chat. Wait until it finishes.",
      deleteConfirm: "Delete this chat from Len Desktop? This can't be undone. Claude Code keeps its own copy.",
    },
  },
  es: {
    agent: "Claude",
    asks: "Claude te pide permiso",
    placeholder: "Escribe a Claude…",
    disclaimer: "Tu Claude Code, en este ordenador. Puede equivocarse. Los chats se guardan en este ordenador.",
    disclaimerApart: "Tu Claude Code, en este ordenador. Lo que uses puede cobrarse aparte de tu plan de Claude. Puede equivocarse.",
    title: "¿Qué hacemos hoy?",
    subtitle: "Sigue tus permisos de Claude Code y te pregunta lo demás.",
    ends: {
      notInstalled: "No se encontró Claude Code en este ordenador. Instálalo y vuelve a enviar tu mensaje.",
      signedOut: "Claude Code no tiene la sesión iniciada. Iníciala arriba y vuelve a enviar tu mensaje.",
      unknownAccount: "No se pudo comprobar qué cuenta usa Claude Code, así que no se envió nada. Quizá haya que actualizar Claude Code.",
      paidApart: "Tu Claude Code usa una clave de API u otra cuenta que puede cobrarse aparte de tu plan de Claude. No se ha enviado nada.",
      startFailed: "Claude Code no arrancó. Vuelve a enviar tu mensaje para reintentarlo.",
      resumeFailed: "No se pudo recuperar la conversación con Claude. Tu próximo mensaje empieza una nueva.",
      exited: "Claude Code se cerró antes de terminar. Envía otro mensaje para reconectar y seguir.",
      refused: "Claude no quiso seguir con esta petición.",
      limit: "Claude llegó al límite de una respuesta. Pídele que siga.",
      choiceRefused: "Claude no pudo usar ese modelo, esfuerzo o modo, así que no se envió nada. Quizá tu cuenta no lo incluya o pida créditos aparte. Elige otro debajo de la caja.",
      folderGone: "La carpeta de este chat ya no está donde estaba, así que no se envió nada. Vuelve a ponerla en su sitio o abre un chat nuevo.",
      fileGone: "Ya no se puede leer un archivo adjunto, así que no se envió nada. Adjúntalo otra vez.",
      busy: "Claude todavía está terminando el mensaje anterior.",
      closing: "La aplicación se está cerrando.",
      otherAccount: "Este chat es de otra cuenta de Claude. Abre uno nuevo.",
      unreadable: "No se puede leer el archivo de este chat. Abre uno nuevo.",
      interrupted: "Len Desktop se cerró antes de que Claude terminara. Lo que llevaba escrito está aquí; envía un mensaje para seguir.",
      unknown: "Claude no pudo terminar. Vuelve a enviar tu mensaje para reintentarlo.",
    },
    signIn: {
      title: "Claude Code no tiene la sesión iniciada en este ordenador.",
      start: "Iniciar sesión en Claude Code",
      api: "Usar la API de Anthropic (se paga aparte)",
      accept: "Usarla",
      waiting: "Termina de iniciar sesión en tu navegador.",
      cancel: "Cancelar",
      failed: "No se pudo iniciar sesión. Inténtalo de nuevo.",
      install: "Instalar Claude Code",
      retry: "Comprobar de nuevo",
    },
    openlen: {
      suggestion: "Mis proyectos de OpenLen",
      suggestionText: "Enséñame mis proyectos de OpenLen.",
      signIn: "Conecta OpenLen para que Claude pueda ver y editar tus proyectos.",
      connect: "Conectar",
      waiting: "Termina de conectar OpenLen en tu navegador.",
      skip: "Ahora no",
      failed: "Esa petición de conexión ya terminó. Abre un chat nuevo para tener otra.",
      untitled: "Proyecto de OpenLen",
      draft: "Borrador",
      open: "Abrir en OpenLen",
      look: "Ver cómo queda",
      lookText: "Enséñame cómo queda ahora el borrador de «{title}» con view_page de OpenLen.",
      measured: "Lo que midió OpenLen",
      capture: "Así queda el borrador de {title}",
      approve: "Revisar en OpenLen",
      visit: "Abrir el sitio",
      states: {
        open: "Todavía no hay una imagen.",
        saving: "Guardando el cambio…",
        saved: "El cambio está guardado en el borrador. El sitio publicado sigue igual.",
        looking: "Mirando la página…",
        seen: "Es el borrador guardado, no el sitio publicado.",
        unseen: "OpenLen no pudo sacar la imagen. Puedes ver el borrador en la web.",
        conflict: "Alguien cambió este archivo mientras tanto, así que no se sobrescribió nada. Claude tiene que volver a leerlo.",
        readOnly: "Puedes ver este proyecto, pero no editarlo.",
        unknown: "Se cortó a medias: el cambio puede estar guardado o no. Mira el borrador antes de seguir.",
        approval: "En la web todavía no ha cambiado nada. OpenLen espera tu aprobación.",
        published: "Está publicado.",
      },
      other: "No es el proyecto de este chat.",
      was: "Antes",
      becomes: "Después",
      steps: {
        list_projects: "Ver tus proyectos de OpenLen",
        get_project: "Abrir un proyecto de OpenLen",
        create_project: "Crear un proyecto de OpenLen",
        read_file: "Leer un archivo del proyecto",
        search_files: "Buscar en el proyecto",
        edit_file: "Cambiar el borrador",
        write_file: "Escribir un archivo del borrador",
        delete_file: "Borrar un archivo del borrador",
        view_page: "Mirar el borrador",
        get_diagnostics: "Buscar errores en la app",
        get_docs: "Leer la guía de OpenLen",
        publish: "Pedir la publicación",
        unpublish: "Pedir que se retire el sitio",
      },
    },
    len: {
      choose: "Con quién hablas",
      back: "Volver a Claude",
      about: { claude: "Con tu Claude Code", chatgpt: "Con tu Codex", gemini: "Con tu Antigravity", len: "Tus páginas y apps" },
      title: "Habla con Len",
      says: "Len construye tus páginas y apps en OpenLen, con tu cuenta y tus créditos. Entra una vez desde tu navegador.",
      signIn: "Entrar en OpenLen",
      waiting: "Termina de entrar en tu navegador.",
      again: "Abrir otra vez el navegador",
      cancel: "Cancelar",
      failed: "No se pudo entrar. Inténtalo de nuevo.",
      signOut: "Cerrar sesión",
      projects: "Tus proyectos",
      newProject: "Proyecto nuevo",
      loading: "Cargando…",
      unreachable: "No se puede conectar con OpenLen.",
      retry: "Reintentar",
      browser: "Abrir en el navegador",
      noPage: "La página todavía no se puede ver aquí. Puedes abrirla en el navegador.",
    },
    models: { model: "Modelo", effort: "Esfuerzo", more: "Más modelos", credits: "Requiere créditos de uso", levels: { low: "Bajo", medium: "Medio", high: "Alto", xhigh: "Muy alto", max: "Máximo", ultra: "Ultra" } },
    modes: {
      title: "Modo de permisos",
      auto: { name: "Automático", says: "Hace lo que ve de poco riesgo, bloquea lo demás y casi nunca pregunta." },
      default: { name: "Manual", says: "Pregunta antes de cambiar archivos o ejecutar comandos que tus ajustes no permitan ya." },
      acceptEdits: { name: "Aceptar ediciones", says: "Cambia y borra archivos de sus carpetas sin preguntar. Para los demás comandos sigue preguntando." },
      plan: { name: "Planificación", says: "Mira y propone un plan. No cambia nada hasta que lo aceptes." },
    },
    plus: {
      files: "Agregar archivos o fotos",
      folder: "Agregar carpeta",
      choose: "Elegir otra carpeta",
      leave: "Quitar",
      trust: "Elige una carpeta de confianza: Claude seguirá sus ajustes",
    },
    terminal: {
      title: "Terminal",
      add: "Terminal nueva",
      hide: "Ocultar la terminal",
      end: "Cerrar",
      size: "Ancho de la terminal",
      failed: "No se pudo abrir la terminal. Comprueba que la carpeta de este chat sigue en su sitio.",
    },
    changes: {
      title: "Archivos cambiados",
      close: "Cerrar cambios",
      none: "Claude no ha cambiado ningún archivo en este chat.",
      fresh: "nuevo",
      long: "Este cambio es demasiado largo para verlo aquí.",
      only: "Sólo lo que edita Claude directamente. Lo que cambie un comando que ejecute no sale aquí.",
    },
    window: {
      chats: "Chats",
      newChat: "Chat nuevo",
      search: "Buscar chats",
      nothing: "Ningún chat con ese nombre.",
      project: "Página del proyecto",
      changes: "Archivos cambiados",
      folder: "Carpeta de Claude",
      theme: "Tema",
      noTheme: "Sin tema",
      minimize: "Minimizar",
      maximize: "Maximizar",
      restore: "Restaurar",
      close: "Cerrar",
    },
    chats: {
      busy: "Claude está trabajando en este chat. Espera a que termine.",
      deleteConfirm: "¿Borrar este chat de Len Desktop? No se puede deshacer. Claude Code conserva su propia copia.",
    },
  },
} as const;

export interface DesktopText {
  readonly locale: keyof typeof OWN;
  readonly messages: AbstractIntlMessages;
  /** The web's own, as they are: Len speaks there too. */
  readonly lenMessages: AbstractIntlMessages;
  readonly own: Said<(typeof OWN)[keyof typeof OWN]>;
}
type Said<T> = { readonly [K in keyof T]: T[K] extends string ? string : Said<T[K]> };
type Partly<T> = { readonly [K in keyof T]?: T[K] extends string ? string : Partly<T[K]> };

/** What is not the same with their Codex as with their Claude Code. */
const CODEX: Readonly<Record<keyof typeof OWN, Partly<DesktopText["own"]>>> = {
  en: {
    subtitle: "It works on this computer and asks before changing your files.",
    ends: { notInstalled: "Codex wasn't found on this computer. It comes with the ChatGPT app: install it, then send your message again." },
    signIn: { title: "Codex isn't signed in to ChatGPT on this computer.", start: "Sign in to ChatGPT" },
    modes: {
      auto: { says: "It works in its folders. Codex reviews the rest by itself and only asks about what may be risky." },
      default: { says: "It looks without asking, and asks before changing files or using the internet." },
      acceptEdits: { says: "It changes files in its folders without asking. It asks before leaving them or using the internet." },
    },
  },
  es: {
    subtitle: "Trabaja en este ordenador y te pregunta antes de cambiar tus archivos.",
    ends: { notInstalled: "No se encontró Codex en este ordenador. Viene con la app de ChatGPT: instálala y vuelve a enviar tu mensaje." },
    signIn: { title: "Codex no tiene la sesión de ChatGPT iniciada en este ordenador.", start: "Iniciar sesión en ChatGPT" },
    modes: {
      auto: { says: "Trabaja en sus carpetas. Lo demás lo revisa el propio Codex y sólo pregunta lo que puede ser arriesgado." },
      default: { says: "Mira sin preguntar, y pregunta antes de cambiar archivos o usar internet." },
      acceptEdits: { says: "Cambia archivos de sus carpetas sin preguntar. Pregunta antes de salir de ellas o usar internet." },
    },
  },
};

/** The same with Antigravity, Google's program, and their Google account. */
const GEMINI: typeof CODEX = {
  en: {
    subtitle: "It works on this computer and asks before changing your files.",
    disclaimer: "Your Antigravity, on this computer, with your Google plan. It can make mistakes. The chats are kept on this computer.",
    disclaimerApart: "Your Antigravity, on this computer. What you use may be charged apart from your Google plan. It can make mistakes.",
    ends: {
      notInstalled: "Antigravity CLI, Google's program, wasn't found on this computer. The Antigravity app doesn't include it: install it, then send your message again.",
      paidApart: "Your Antigravity uses an account that may be charged apart from your Google plan. Nothing has been sent.",
      choiceRefused: "Gemini couldn't use that model, effort or mode, so nothing was sent. Your plan may not include it. Choose another below the box.",
      otherAccount: "This chat belongs to another Google account. Open a new one.",
    },
    signIn: { title: "Antigravity isn't signed in to Google on this computer.", start: "Sign in to Google" },
    modes: {
      auto: { says: "It works in its folders. Antigravity reviews the rest by itself and only asks about what may be risky." },
      default: { says: "It looks without asking, and asks before changing files or running commands." },
      acceptEdits: { says: "It changes files in its folders without asking. It asks before leaving them or running commands." },
    },
  },
  es: {
    subtitle: "Trabaja en este ordenador y te pregunta antes de cambiar tus archivos.",
    disclaimer: "Tu Antigravity, en este ordenador, con tu plan de Google. Puede equivocarse. Los chats se guardan en este ordenador.",
    disclaimerApart: "Tu Antigravity, en este ordenador. Lo que uses puede cobrarse aparte de tu plan de Google. Puede equivocarse.",
    ends: {
      notInstalled: "No se encontró Antigravity CLI, el programa de Google, en este ordenador. La app de Antigravity no lo trae: instálalo y vuelve a enviar tu mensaje.",
      paidApart: "Tu Antigravity usa una cuenta que puede cobrarse aparte de tu plan de Google. No se ha enviado nada.",
      choiceRefused: "Gemini no pudo usar ese modelo, esfuerzo o modo, así que no se envió nada. Quizá tu plan no lo incluya. Elige otro debajo de la caja.",
      otherAccount: "Este chat es de otra cuenta de Google. Abre uno nuevo.",
    },
    signIn: { title: "Antigravity no tiene la sesión de Google iniciada en este ordenador.", start: "Iniciar sesión en Google" },
    modes: {
      auto: { says: "Trabaja en sus carpetas. Lo demás lo revisa el propio Antigravity y sólo pregunta lo que puede ser arriesgado." },
      default: { says: "Mira sin preguntar, y pregunta antes de cambiar archivos o ejecutar comandos." },
      acceptEdits: { says: "Cambia archivos de sus carpetas sin preguntar. Pregunta antes de salir de ellas o ejecutar comandos." },
    },
  },
};

/** The same words, about their ChatGPT. */
export const aboutChatGPT = (text: DesktopText) => about(text, "ChatGPT", "Codex", CODEX);
/** The same words, about their Gemini. */
export const aboutGemini = (text: DesktopText) => about(text, "Gemini", "Antigravity", GEMINI);

function about(text: DesktopText, name: string, program: string, own: typeof CODEX): DesktopText {
  const said = <T,>(value: T, apart: unknown = {}): T => {
    if (typeof value === "string") return (typeof apart === "string" ? apart : value.replaceAll("Claude Code", program).replaceAll("Claude", name)) as T;
    return Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, said(v, (apart as Record<string, unknown>)[k])])) as T;
  };
  const panel = text.messages.panelsChat as { chats: Record<string, string> };
  return {
    ...text,
    own: said(text.own, own[text.locale]),
    messages: { ...text.messages, panelsChat: { ...panel, chats: { ...panel.chats, ...said(OWN[text.locale].chats) } } },
  };
}

// The web's catalogs, one file per namespace; only the reader's language is loaded.
const FILES = import.meta.glob<{ default: AbstractIntlMessages }>("../../messages/{en,es}/*.json");

export async function loadText(language: string): Promise<DesktopText> {
  const locale = language.toLowerCase().startsWith("es") ? "es" : "en";
  const own = Object.entries(FILES).filter(([path]) => path.includes(`/messages/${locale}/`));
  const messages = Object.fromEntries(
    await Promise.all(own.map(async ([path, load]) => [path.replace(/^.*\/|\.json$/g, ""), (await load()).default] as const)),
  );
  // The chats' list speaks of Len on the web; here somebody else answers and keeps them.
  const panel = messages.panelsChat as { chats: Record<string, string> };
  const claudes = { ...messages, panelsChat: { ...panel, chats: { ...panel.chats, ...OWN[locale].chats } } };
  return { locale, messages: claudes, lenMessages: messages, own: OWN[locale] };
}
