import type { AbstractIntlMessages } from "next-intl";

/** What only the desktop says; everything else is the web's own catalog. */
const OWN = {
  en: {
    agent: "Claude",
    asks: "Claude asks for your permission",
    placeholder: "Write to Claude…",
    disclaimer: "Claude Code on this computer, with your own Claude subscription. It can make mistakes. The chats are kept on this computer.",
    title: "What are we doing today?",
    subtitle: "It follows your Claude Code permissions and asks you about the rest.",
    /** Why a turn ended badly: one line per code of `src-tauri/src/runs.rs`, `claude.rs` and `lib.rs`. */
    ends: {
      notInstalled: "Claude Code wasn't found on this computer. Install it, then send your message again.",
      signedOut: "Claude Code isn't signed in. Sign in above, then send your message again.",
      noSubscription: "Claude Code isn't using a personal Claude subscription, so nothing was sent.",
      unknownAccount: "Couldn't check which account Claude Code uses, so nothing was sent. Updating Claude Code may fix it.",
      override: "This computer has a key or a provider set for Claude that could charge you separately, so nothing was sent.",
      startFailed: "Claude Code didn't start. Send your message again to retry.",
      resumeFailed: "The conversation with Claude couldn't be recovered. Your next message starts a new one.",
      exited: "Claude Code closed before finishing. Send another message to reconnect and go on.",
      refused: "Claude declined to go on with this request.",
      limit: "Claude reached the limit of one answer. Ask it to go on.",
      busy: "Claude is still finishing the previous message.",
      closing: "The app is closing.",
      otherAccount: "This chat belongs to another Claude account. Open a new one.",
      unreadable: "This chat's file can't be read. Open a new one.",
      interrupted: "Len Desktop closed before Claude finished. What it had written is here; send a message to go on.",
      unknown: "Claude couldn't finish. Send your message again to retry.",
    },
    signIn: {
      title: "Claude Code isn't signed in on this computer.",
      start: "Sign in",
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
    chats: {
      busy: "Claude is working in this chat. Wait until it finishes.",
      deleteConfirm: "Delete this chat from Len Desktop? This can't be undone. Claude Code keeps its own copy.",
    },
  },
  es: {
    agent: "Claude",
    asks: "Claude te pide permiso",
    placeholder: "Escribe a Claude…",
    disclaimer: "Claude Code en este ordenador, con tu propia suscripción de Claude. Puede equivocarse. Los chats se guardan en este ordenador.",
    title: "¿Qué hacemos hoy?",
    subtitle: "Sigue tus permisos de Claude Code y te pregunta lo demás.",
    ends: {
      notInstalled: "No se encontró Claude Code en este ordenador. Instálalo y vuelve a enviar tu mensaje.",
      signedOut: "Claude Code no tiene la sesión iniciada. Iníciala arriba y vuelve a enviar tu mensaje.",
      noSubscription: "Claude Code no está usando una suscripción personal de Claude, así que no se envió nada.",
      unknownAccount: "No se pudo comprobar qué cuenta usa Claude Code, así que no se envió nada. Quizá haya que actualizar Claude Code.",
      override: "Este ordenador tiene una clave o un proveedor de Claude que podría cobrarte aparte, así que no se envió nada.",
      startFailed: "Claude Code no arrancó. Vuelve a enviar tu mensaje para reintentarlo.",
      resumeFailed: "No se pudo recuperar la conversación con Claude. Tu próximo mensaje empieza una nueva.",
      exited: "Claude Code se cerró antes de terminar. Envía otro mensaje para reconectar y seguir.",
      refused: "Claude no quiso seguir con esta petición.",
      limit: "Claude llegó al límite de una respuesta. Pídele que siga.",
      busy: "Claude todavía está terminando el mensaje anterior.",
      closing: "La aplicación se está cerrando.",
      otherAccount: "Este chat es de otra cuenta de Claude. Abre uno nuevo.",
      unreadable: "No se puede leer el archivo de este chat. Abre uno nuevo.",
      interrupted: "Len Desktop se cerró antes de que Claude terminara. Lo que llevaba escrito está aquí; envía un mensaje para seguir.",
      unknown: "Claude no pudo terminar. Vuelve a enviar tu mensaje para reintentarlo.",
    },
    signIn: {
      title: "Claude Code no tiene la sesión iniciada en este ordenador.",
      start: "Iniciar sesión",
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
    chats: {
      busy: "Claude está trabajando en este chat. Espera a que termine.",
      deleteConfirm: "¿Borrar este chat de Len Desktop? No se puede deshacer. Claude Code conserva su propia copia.",
    },
  },
} as const;

export interface DesktopText {
  readonly locale: keyof typeof OWN;
  readonly messages: AbstractIntlMessages;
  readonly own: (typeof OWN)[keyof typeof OWN];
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
  messages.panelsChat = { ...panel, chats: { ...panel.chats, ...OWN[locale].chats } };
  return { locale, messages, own: OWN[locale] };
}
