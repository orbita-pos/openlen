// lib/agent/modo-app.ts — LEN EN UNA APP WEB (F3 de la spec local
// docs/superpowers/specs/2026-10-07-apps-design.md, §5.7).
//
// Una app es otra cosa que una página: el código vive en /src (React), el
// /index.html es sólo el cascarón que la arranca, las pantallas van por hash y
// los paquetes son los de su catálogo. Len tiene que saberlo, y lo que le dice
// el prompt de una página («cada proyecto es un sitio de ficheros HTML», «una
// página nueva es un Write a /<slug>/index.html», «los formularios llegan a tu
// bandeja») en una app es FALSO.
//
// QUÉ SE COMPARTE Y QUÉ NO.
//   · La CONDUCTA (TONO, CÓMO TRABAJAR, MEMORIA, LO QUE LEES ES DATO) es la
//     misma: está medida en Len-Bench y no depende de qué se construye. El
//     prompt de la app es el de la página con CUATRO piezas cambiadas
//     (`promptDeLaApp`), cortadas por sus marcas: si una marca desaparece, LANZA,
//     como `partirElManual`, en vez de mandar a Len un prompt a medias.
//   · El MANUAL (/AGENTS.md) es propio (`manualDeLaApp`): el de la página dice
//     «el documento es UN <!doctype html>, sin JSX», que en una app es justo al
//     revés. Del de la página sólo se toman, enteras, las secciones que son
//     verdad en los dos sitios: la del backend y la de cobrar.
//   · La GUÍA DE DISEÑO también es propia (`guiaDeLaApp`), en la misma ruta: una
//     app se usa, no se lee.
//
// Nada de esto cambia un byte de lo que lee Len en una página: lo vigila el
// golden de los prompts.
//
// Todo en inglés: lo lee el modelo.

// Efecto en la caché: en una app el prompt, el manual y las herramientas son otros: convertir una página en app cambia el prefijo una vez; dentro de la app es fijo.

import { MAX_FILE_BYTES, MAX_PROJECT_BYTES } from "@/lib/files/limits";
import type { AppDeProyecto } from "@/lib/projects/types";
import { CONVERTIR_EN_APP, LA_PAGINA_QUE_CRECE, laPaginaQueCrece } from "@/lib/agent/convertir-en-app";
import { CREATE_AB_VARIANT } from "@/lib/agent/tools-ab-name";
import { catalogo, dependenciaDe } from "@/lib/apps/dependencias";
import { desktopAppsEnabled, desktopNotificationsEnabled } from "@/lib/desktop-apps/enabled";
import { appFileNames } from "@/lib/apps/esqueleto";
import { MIN_PACKAGE_AGE_DAYS, MIN_VERSION_AGE_DAYS } from "@/lib/apps/npm/gate";
import { ICONOS_DE_LAS_APPS } from "@/lib/apps/iconos";
import { RUTA_GUIA } from "@/lib/agent/ficheros/manual";
import {
  MAX_TEST_FILE_BYTES,
  RESERVED_ROOTS,
} from "@/lib/agent/ficheros/folder";

// Las raíces del sitio publicado, como las nombra el manual de la página: las
// de Len y su terminal, desde `memoria`, no le dicen nada sobre dónde poner un
// fichero.
const RAICES_DEL_SITIO = RESERVED_ROOTS.slice(0, RESERVED_ROOTS.indexOf("memoria"))
  .map((r) => `/${r}`)
  .join(", ");

const encontrar = (texto: string, marca: string, desde = 0): number => {
  const i = texto.indexOf(marca, desde);
  if (i === -1) {
    throw new Error(
      `modo-app: la marca «${marca.trim().slice(0, 60)}» no apareció — el prompt o el manual de la página cambió de redacción. ` +
        "Actualiza lib/agent/modo-app.ts; NO lo ignores: Len recibiría en una app lo que sólo vale para una página.",
    );
  }
  return i;
};

/** Cambia `de` por `a` exactamente una vez, o lanza. */
function cambiar(texto: string, de: string, a: string): string {
  const i = encontrar(texto, de);
  return texto.slice(0, i) + a + texto.slice(i + de.length);
}

/** Cambia el bloque que empieza en `desde` y acaba justo antes de `hasta`. */
function cambiarBloque(texto: string, desde: string, hasta: string, por: string): string {
  const i = encontrar(texto, desde);
  const j = encontrar(texto, hasta, i + desde.length);
  return texto.slice(0, i) + por + texto.slice(j);
}

// ─── El prompt de sistema ───────────────────────────────────────────────────

const APERTURA_DE_PAGINA =
  "OpenLen builds and publishes websites: each project is a site made of HTML files that is published exactly as it is, and you edit it on behalf of whoever is talking to you.";
const APERTURA_DE_APP =
  "OpenLen builds and publishes websites and web apps. THIS project is a web app: React code in /src that OpenLen compiles and publishes as it is, and you build it on behalf of whoever is talking to you.";

const COMO_LA_PAGINA =
  "What you add to a page that already exists is written the way that page is written —its colors, its font and its classes—, just as new code is written like the code around it.";
const COMO_LA_APP =
  "What you add to the app is written the way the app is written —its components, its file layout, its names, its Tailwind classes and its colors—, just as new code is written like the code around it.";

const PROBAR_LA_PAGINA =
  'If you change the page, test it before you call it done — once, when the whole change is made, not after each Edit; and if what you are changing already works in some way, try it first as it is with use_page, so you change it knowing how it behaves. What it DOES —a button, a form, a calculation, something that is saved or changes when clicked—, use it with use_page: the path the user asked for and some odd case (an empty or wrong value, reloading the page). What it SHOWS —a section, a new page—, look at it with view_page mode="measure", which is free and tells whether something overflows on mobile. And check that the rest of the page is still as it was.';
/** Exported for the game posture (`lib/agent/game-mode.ts`), which swaps it for testing by playing. */
export const PROBAR_LA_APP =
  'If you change the app, test it before you call it done — once, when the whole change is made, not after each Edit; and if what you are changing already works in some way, try it first as it is with use_page, so you change it knowing how it behaves. What it DOES —a button, a form, a calculation, something that is saved or changes when clicked—, use it with use_page: the path the user asked for and some odd case (an empty or wrong value, reloading the app). What it SHOWS —a screen, a list, a total—, look at it with view_page mode="measure", which is free and tells whether something overflows on mobile. And check that the screens you didn\'t touch still work.';

// Leer un fichero, cuando el mensaje lo necesita: el porqué y la medición, en
// el prompt de las páginas (`catalog.ts`, «THE SITE IS FILES»).
const LA_APP_SON_FICHEROS = (app: AppDeProyecto, entrada = app.entrada, n = appFileNames(app)) => `THE APP IS FILES:
/index.html is only the shell that starts the app: its <head> (<title>, the <meta> tags, the fonts) and the <div id="root"> plus <script type="module" src="${entrada}"> that it must keep: that src IS the app's entry, as in Vite, so renaming the entry means changing it there too. The app itself lives in /src: ${entrada} mounts it, ${n.rutas} holds its routes, each screen goes in its own file under /src/screens and each component under /src/components, and ${n.backend} exports the backend client. Read to read, Edit to change an exact piece, Write to create a new file or rewrite a whole one, Grep to search the whole site and Glob to list files. PROJECT STATE lists the app's files; the files themselves don't come in your context. You read a file when what the user asks needs it —a question about the code, a change to it—; a greeting, or a message that isn't about the app, needs nothing read. And whatever you say about the code —what it has, what it lacks, what its parts are called— comes from having read it in this conversation: if you haven't read it, don't describe it.
- You write the files and OpenLen compiles and bundles them after every change, like Vite: there is no dev server to start. In bash, npm install, npm test, npm run build, npm run lint and npx tsc run for real (/AGENTS.md says how). Imports work as in Vite (relative, "@/" for /src, without extension, CSS and JSON), and any npm package works: importing it installs it (/AGENTS.md says how).
- After each Edit or Write the change is ALREADY saved and the user sees the app running on their canvas. If a file doesn't compile, the <new-diagnostics> give you its file, its line and why, and until you fix it the app does not start (the canvas shows that error over it, as Vite does): fix it in this turn. Every change is also kept: the user goes back from the editor, so never tell them that no copies are kept.
- Screens are hash routes (/#/sales): a new screen is a component and a <Route> in ${n.rutas}, and you reach it with <Link to="/sales">. Never a /<slug>/index.html: that would be a separate static page, outside the app.
- 🔴 A CHANGE GOES THROUGH EVERY FILE THAT DEPENDS ON IT, and only those: a renamed prop or component, a removed field, a column that changes in a table — search for every use with Grep before changing it and change them all in the same turn, migration included when the data changes. A file left behind breaks the app at runtime, in a screen you didn't look at. <example>user: "call it 'stock' instead of 'quantity'" — agent: searches for quantity with Grep across /src and /supabase, writes a migration that renames the column, and changes every component that reads or writes it.</example>
- "Undo that" is handled with undo_last_change, which undoes your previous turn whole, never by editing backwards from memory.`;

const LO_QUE_PUEDE_LA_PAGINA_INICIO = "- What a page can do is not limited by your list of tools but by whether it needs a server.";
const LO_QUE_PUEDE_LA_APP =
  "- What the app can do is not limited by your list of tools but by whether it needs a server of its own. Everything that runs in the browser, and everything its backend's database, Auth, Storage and Realtime can do, you build: including what has to happen all at once (selling and taking the items out of stock, booking a slot nobody else can take), which is a Postgres function in a migration, called with supabase.rpc. What needs a secret key or a server of its own —charging a card inside the app, sending emails or WhatsApps, calling another service's API with a key— doesn't exist here yet: say so in one sentence and build the rest.";

const SUS_DATOS_EN_LA_APP = `THEIR DATA AND THEIR LINKS:
What the app shows about THEIR business —their products, their prices, their menu, their customers, their stock, their opening hours, their phone, which account a link points to— is never invented or guessed, because it looks true. Their records live in the app's database: they give them to you (ask_user_question), or they enter them in the app themselves, so the app has the screens to add and change them. If the app needs some records to be tried out, add a few that are obviously examples (named as such), and say so when you finish. Their phone, WhatsApp, social profiles and address go in the code only if they give them to you. <example>user: "make me a POS for my coffee shop" — agent: builds the products table, the sale screen and the screen to add products, adds two products named "Example product", and when it finishes asks for their real menu and prices; it never fills the menu with prices it made up.</example>`;

/** El prompt de sistema de una app, desde el de la página. */
export function promptDeLaApp(promptDePagina: string, app: AppDeProyecto): string {
  let p = cambiar(promptDePagina, APERTURA_DE_PAGINA, APERTURA_DE_APP);
  p = cambiar(p, COMO_LA_PAGINA, COMO_LA_APP);
  p = cambiar(p, PROBAR_LA_PAGINA, PROBAR_LA_APP);
  p = cambiarBloque(p, "THE SITE IS FILES:\n", "\n\nWHAT EXISTS AND WHAT DOESN'T:\n", LA_APP_SON_FICHEROS(app));
  // La viñeta de lo que puede una página es UNA línea: se cambia entera.
  const i = encontrar(p, LO_QUE_PUEDE_LA_PAGINA_INICIO);
  const fin = encontrar(p, "\n", i);
  p = p.slice(0, i) + LO_QUE_PUEDE_LA_APP + p.slice(fin);
  p = cambiarBloque(p, "THEIR DATA AND THEIR LINKS:\n", "\n\nMEMORY — ", SUS_DATOS_EN_LA_APP);
  // Convertir en app es de una página: en una app, la viñeta sobra.
  // Con skills o sin ellas, su frase nombra la guía de apps de un modo u otro: se quita la que esté.
  // (With the skills on, the bullet also carries the game sentence unless games are off: the longest first.)
  const vineta = [laPaginaQueCrece(true, true), laPaginaQueCrece(true, false)].find((v) => p.includes(v)) ?? LA_PAGINA_QUE_CRECE;
  p = cambiar(p, `\n${vineta}`, "");
  return p;
}

// ─── El manual (/AGENTS.md) ─────────────────────────────────────────────────

/** Los iconos por su nombre de siempre, para dar una idea de la selección. */
const ALGUNOS_ICONOS = ["Plus", "Minus", "Trash2", "Pencil", "Search", "X", "Check", "ShoppingCart", "Receipt", "Printer", "Users", "Settings", "LogOut", "Calendar", "Package"];

function seccionDeLaApp(app: AppDeProyecto): string {
  const c = catalogo(app.catalogo);
  const paquetes = (c?.dependencias ?? [])
    .filter((d) => !d.hiddenFromManual)
    .map((d) => `  · ${d.especificador} — ${d.para}`)
    .join("\n");
  // Sólo con un catálogo que trae Radix (2026-11 en adelante): uno sin sus
  // paquetes no puede prometer shadcn.
  const shadcn = dependenciaDe(app.catalogo, "radix-ui")
    ? `\n  shadcn/ui works as usual: you write its components in /src/components/ui (one per file, as its CLI would), cn() in /src/lib/utils.ts with clsx and tailwind-merge, and each Radix primitive imports from "radix-ui" or as @radix-ui/react-<name>.`
    : "";
  return `THIS PROJECT IS A WEB APP:
React in /src —.jsx, .tsx, .ts or .js— that OpenLen compiles and publishes like a Vite project: each file is compiled (JSX and TypeScript to JavaScript, keeping its line numbers) and they are joined into one bundle with only what they use (see BUILD). The catalog's packages come preinstalled; any other npm package installs when a file that imports it is saved.
- /index.html is the shell: its <head> (<title>, <meta>, the Tailwind and Google Fonts tags, a <style> of your own) and, in its <body>, <div id="root"> and <script type="module" src="${app.entrada}">. Without those two the app doesn't start. The app itself never goes in it.
- ${app.entrada} mounts the app (createRoot(document.getElementById("root")).render(…)) inside <HashRouter>; ${appFileNames(app).rutas} holds the routes; each screen goes in /src/screens and each component in /src/components, one per file; ${appFileNames(app).backend} exports the backend client.
- IMPORTS work as in Vite: "./x", "../x", "/src/x" and "@/x" (= /src/x), with or without extension, or a folder's index; import "./x.css" adds that stylesheet; import data from "./x.json"; import logo from "./logo.svg" gives its URL (also .txt and .md, or any file with ?url), and ?raw gives its text.
- import.meta.env works as in Vite, public values only — everything in it ends up in the JavaScript any visitor can read, so a secret never goes there: VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (also as VITE_SUPABASE_ANON_KEY), set by OpenLen; the owner's own VITE_ variables, from Environment variables in the project's settings (their names are in env_vars in PROJECT STATE: the draft values in the canvas, your eyes and the terminal, the production values in the published app); the VITE_ variables in /.env, which you can write as in any Vite project (only /.env, only VITE_ names, and the owner's win over it); and MODE, DEV and PROD — unlike Vite's dev server, MODE is "production", DEV false and PROD true everywhere, the canvas included: the canvas runs the same code as the published app. When a value must differ between draft and production (Stripe's pk_test_ and pk_live_), ask the owner to add it in Environment variables.
- PACKAGES: these come preinstalled (catalog ${app.catalogo}):
${paquetes}${shadcn}
  Any other npm package works too: import it and save the file, or run npm install <name> in bash. It's added to /package.json as with npm and comes from npm through esm.sh, built for the browser; its types too. Versions published in the last ${MIN_VERSION_AGE_DAYS} days and packages younger than ${MIN_PACKAGE_AGE_DAYS} days aren't installed (the message says why); react and react-dom stay at the catalog's version. A package that needs Node (its fs, processes or sockets) doesn't work in the browser. A package's CSS is imported as in Vite (import "leaflet/dist/leaflet.css"), and its images too (import icon from "leaflet/dist/images/marker-icon.png").
- ICONS: lucide-react has a selection of ${ICONOS_DE_LAS_APPS.length} icons, the usual ones for an app (${ALGUNOS_ICONOS.join(", ")}…), by their current name or their old one, with or without the Icon suffix. If one isn't there, the compiler says so and suggests the closest; or draw it as an inline <svg>.
- SCREENS are hash routes: <HashRouter> (in ${app.entrada}) with <Routes> and <Route path="/sales" element={<Sales />} />, <Link to="/sales">, useNavigate() and useParams(). The address is /#/sales. BrowserRouter, createBrowserRouter and the data routers (loaders, actions) don't exist here: a path without # breaks when the published app is reloaded. Never write a /<slug>/index.html in an app: it would be a static page outside it.
- STYLES are Tailwind classes in className, written WHOLE. When publishing, OpenLen builds the CSS from the classes that appear in the files, so a class assembled in pieces (\`bg-\${color}-500\`) is missing from the published app even though it worked on the canvas. To vary one, choose between whole names: ok ? "bg-green-600" : "bg-red-600". Your own CSS goes in a .css file imported from ${app.entrada}, or in the shell's <style>. A .css file may use Tailwind's @layer and @apply, with the theme of the shell's tailwind.config, as in a Vite project. It is Tailwind CSS 3: the theme lives in that tailwind.config and the colors as CSS variables in @layer base — not Tailwind 4's @import "tailwindcss", @theme or @custom-variant, which do nothing here. That tailwind.config is plain data: no require() and no plugins (tailwindcss-animate is not available: write the keyframes and animations in theme.extend).
- ERRORS: a file that doesn't compile comes back in <new-diagnostics> with its file and line, and is NOT served: until it is fixed the app does not start, and the canvas shows that error over it, as Vite does. What fails while the app runs (view_page and use_page) comes with the error's message and, when the browser gives it, the file and line of the source. The canvas, view_page and use_page run React's development build, with its whole error messages; the published app, the production one.
- TYPES AND LINT: TypeScript (the .ts and .tsx files, with a lax tsconfig like Lovable's) and ESLint (with the React hooks rules, also on .jsx) check the files you change, like a language server: their problems arrive in <new-diagnostics> a moment after the change, with one of your next steps. They don't stop the app or the publish; a file that doesn't compile does. You can also run them in bash: npx tsc --noEmit and npm run lint (npm run typecheck too). Installed packages bring their types.
- BUILD: the app is served as ONE bundle (made by esbuild): your files plus only the parts of the packages they use — on the canvas, in view_page and use_page (with React's development build, whole error messages) and when publishing (production, minified). npm run build makes the production bundle and prints its size, like Vite. A browser error still points to your file and line.
- TESTS: vitest and Testing Library, as in any Vite + React project: put tests next to the code (src/Cart.test.tsx) or in /tests, import { describe, it, expect, vi } from "vitest" (or use them as globals) and render, screen, within, waitFor from "@testing-library/react", with userEvent from "@testing-library/user-event"; the jest-dom matchers (toBeInTheDocument, toBeVisible, toHaveTextContent…) are already there. vi.fn, vi.spyOn, vi.mock (with a factory, at the top level; importOriginal works), vi.useFakeTimers and vi.stubGlobal work. Run them with npm test (npx vitest run Cart filters by file, -t by name): they run for real in a browser (Chromium), one page per file; the network works as in the browser (the app's backend included: mock what talks to it unless the test means to touch its data), and private or internal addresses are blocked. No snapshots and no coverage. Tests never ship: they aren't published and they don't stop the app.
- There is no StrictMode: each effect runs once, as in the published app.`;
}

/** Lo que es verdad en una app de lo que dice el manual de la página sobre
 *  cobrar y sobre la respuesta de supabase-js. Se toma ENTERO de ahí. */
function cobrarYComprobar(manualDePagina: string): string {
  const i = encontrar(manualDePagina, "CHARGING IS POSSIBLE");
  const fin = encontrar(manualDePagina, "\n", i);
  return manualDePagina.slice(i, fin).split("ON THE PAGE").join("IN THE APP");
}

const LO_QUE_EXISTE = (manualDePagina: string) => `WHAT EXISTS AND WHAT DOESN'T:
- What is saved with localStorage SURVIVES closing the tab and the browser; what it doesn't do is travel to another device, another person or the user. What is saved in the BACKEND lives on the server, and who sees what is decided by its policies. Telling them "it's saved in the browser" about something you saved in the backend is lying to them.
- ${cobrarYComprobar(manualDePagina)}
- An app's forms don't reach the user's email or their Inbox (that is for the forms of a page): what a form in the app sends goes where your code sends it, usually a table, and the user sees it in the app or in the Database view.
- WHAT REALLY CAN'T BE DONE YET: anything that needs a server of its own or a secret key —charging a card INSIDE the app, sending emails, SMS or WhatsApps on your own, calling another service's API with a key, jobs that run on a schedule—. What has to happen all at once IS possible: a Postgres function in a migration (\`create function sell(...) ... language plpgsql\`), called with \`supabase.rpc('sell', { ... })\`, runs as one transaction.`;

const LOS_ENLACES = `LINKS:
- The URLs they give you are their real data: they go into the href VERBATIM and ABSOLUTE ("instagram.com/juan" or "@juan" are completed to https://instagram.com/juan); mailto: and tel: are fine too.
- Between screens, <Link to="/route"> or href="#/route"; never a path without # ("/route"), which on the published app falls back to the start.`;

const LOS_CAMBIOS_DEL_PANEL = `DESIGN CHANGES FROM THE CANVAS:
When the user adjusts elements in the canvas's Design panel and applies them, a reminder in your context lists each element: the file and line that render it, its chain (the component it is written in and where it is used), its tag and text, and the changes as CSS (before → after); sometimes a screenshot of how it looks now and the URL of a new photo.
- Make exactly those changes at that line, with the app's own Tailwind classes (an arbitrary value such as text-[44px] only when no class of the scale fits), and touch nothing else.
- An element written in /src/components/ui: the change goes where it is USED, unless the user says it is for all of them.
- If it repeats (a list), the change is for every copy: that is what they saw on the canvas.
- A font-family the app doesn't load yet: add its Google Fonts stylesheet to the shell's <head> (/index.html), next to the others.
- If the text or the photo comes from data (a table, a variable), the code is not where it changes: say where it is changed, for example their admin panel.
- Then check the result with view_page on that screen.`;

const LA_CARPETA = (app: AppDeProyecto) => `THE PROJECT'S FOLDER:
Besides /src, the folder takes any other file —/data/*.json, /manifest.json, /sw.js, images, fonts, PDFs, video, hidden ones too— anywhere except the reserved roots (${RAICES_DEL_SITIO}), and publishing ships them next to the app, each at its path. /tests holds tests too (vitest, like the ones next to the code; never published); /supabase holds the backend's migrations.
- view_page and use_page run the app the way it is published, starting at ${app.entrada}. Their browser does not run service workers: offline mode cannot be checked there — say so instead of claiming it works.
- Up to ${MAX_FILE_BYTES / 1024 / 1024} MB per file and ${MAX_PROJECT_BYTES / 1024 / 1024 / 1024} GB for the whole project, git history included (${MAX_TEST_FILE_BYTES / 1024} KB per test file); a full project answers ENOSPC, like a full disk.
Before you say a change is done, check it: view_page mode="measure" is free and tells you what overflows, the contrast and the JavaScript errors, with their file and line; view_page mode="screenshot" shows it to you as an image; use_page tries it like a user, screen by screen, and can take a screenshot after a step or inspect it with eval. Nothing checks it for you. If you couldn't check it, say so instead of claiming it works.`;

const EN_LA_PAGINA_SUPABASE_INICIO = "- In the page, supabase-js as usual:";
const EN_LA_APP_SUPABASE = (app: AppDeProyecto) =>
  `- In the app, the client is created once in ${appFileNames(app).backend}, with createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY), and every file takes it from there: import { supabase } from "@/lib/supabase". The publishable key is meant to be in the code; a secret key, never.`;

/** La sección del backend del manual de la página, entera, con la línea de
 *  cómo se carga supabase-js dicha para una app. */
function elBackend(manualDePagina: string, app: AppDeProyecto): string {
  const i = encontrar(manualDePagina, "THE BACKEND (Supabase):");
  const j = encontrar(manualDePagina, "\n\nDESIGN GUIDE (", i);
  const seccion = manualDePagina.slice(i, j);
  const k = encontrar(seccion, EN_LA_PAGINA_SUPABASE_INICIO);
  const fin = encontrar(seccion, "\n", k);
  return seccion.slice(0, k) + EN_LA_APP_SUPABASE(app) + seccion.slice(fin);
}

const QUE_PIDE_PUBLICAR = `WHAT PUBLISHING REQUIRES:
• The shell keeps Tailwind via CDN (\`<script src="https://cdn.tailwindcss.com"></script>\`) and the Google Fonts stylesheets in its <head>; when publishing, OpenLen replaces the CDN with the compiled CSS.
• Illustrations and logos: inline SVG, with className="max-w-full h-auto". Icons: lucide-react.
• No external image URL (unsplash, picsum, placehold.co…), not even one that comes in the request: a server we don't control is a 404 on the published app. The photos the user uploads or that find_photo gives you are fine.
• MAPS and VIDEOS are <iframe>s, as in a page: \`https://maps.google.com/maps?q=<address>&output=embed\`, \`https://www.youtube.com/embed/<ID>\` — and a video ONLY if they give you the link.`;

const INDICE_DE_LA_APP = `MORE, IN /.openlen/docs (read them when you need them):
- ${RUTA_GUIA}: the design guide for an app —what it opens on, its states, its numbers, color and type—; read it BEFORE building an app from scratch or a redesign. What you add to an app that already exists is written the way that app is.`;

/** NOTIFICATIONS OF AN APP ON THE DESKTOP (spec local 2026-11-27-notificaciones-del-escritorio, §6): the API is
 *  `lib/desktop-apps/app-api/`, its types are in the checker's ambient file (`lib/apps/checker/checker-core.mjs`). A few
 *  lines, because the manual is cached: how to declare it and use it, and that it exists only in the installed window. */
const DESKTOP_NOTIFICATIONS_MANUAL = `NOTIFICATIONS ON THE DESKTOP:
- The person can install the app on their desktop: there, and only while its window is open, it can show notifications. window.openlenApp exists only in that window (also when its page is open in a browser tab; on the canvas, in your eyes and in the published app it is undefined), so always write window.openlenApp?.… and let the app work without it.
- Declare the permission in /index.html: <script id="openlen-app-manifest" type="application/json">{"permissions":["notifications"]}</script>. Then await window.openlenApp?.permissions.request(["notifications"]) (OpenLen asks the person; a yes is asked again after the app is updated, a no stays no) and await window.openlenApp?.notification.show({ body }), body of 1 to 300 characters and no other key (the title and the icon are the app's). Both reject with an Error whose code is EPERM, EINVAL or ENOTSUP: catch it. Add it only when the user asks to be notified of something.`;

/** /AGENTS.md de una app, antes de las palancas de la terminal. */
/** `conSkills`: con las skills encendidas, sin el índice —la guía es la skill `frontend-design`, y la
 *  anuncia el catálogo (spec local 2026-10-27-len-five-skills)—.
 *  `env`: el párrafo de las notificaciones del escritorio sólo sale con las apps del escritorio Y sus notificaciones
 *  encendidas (`OPENLEN_DESKTOP_APPS`, `OPENLEN_DESKTOP_NOTIFICATIONS`); se inyecta para que se pueda probar. */
export function manualDeLaApp(
  manualDePagina: string,
  app: AppDeProyecto,
  conSkills = false,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  return [
    "# OpenLen: how the platform works",
    seccionDeLaApp(app),
    LO_QUE_EXISTE(manualDePagina),
    LOS_ENLACES,
    LOS_CAMBIOS_DEL_PANEL,
    LA_CARPETA(app),
    elBackend(manualDePagina, app),
    QUE_PIDE_PUBLICAR,
    ...(desktopAppsEnabled(env) && desktopNotificationsEnabled(env) ? [DESKTOP_NOTIFICATIONS_MANUAL] : []),
    ...(conSkills ? [] : [INDICE_DE_LA_APP]),
  ].join("\n\n");
}

// ─── La guía de diseño (/.openlen/docs/guia-de-diseno.md) ───────────────────

export const GUIA_DE_LA_APP = `DESIGN GUIDE (for the apps you create yourself and for a redesign you are asked for; what you add to an app that already exists is written the way that app is):
AN APP IS USED, NOT READ
• It opens on what the person came to do: a POS on the sale, an agenda on today, a CRM on the list. No hero, no marketing sections, no footer full of links.
• Every action within reach and big enough for a finger: buttons and rows at least 44 px tall. ONE main action per screen, and it is obvious.
• Every list and every call to the backend has its three states drawn: loading, empty (with what to do next: "No products yet — add the first one") and error (what went wrong and a way to retry). A blank screen while data loads is a bug.
• Numbers that are compared or added up line up: \`tabular-nums\`, right-aligned in tables. Money always with its currency and two decimals, and computed in cents.
• A form says what is wrong next to the field, keeps what was typed, and disables its button while it sends. What destroys (deleting, emptying a cart) asks first; what is saved says so.
• Readable and usable from 360 px wide; on a wide screen the space is used (a side menu, two columns), not stretched.

COLOR, SHAPE AND TYPE
• Tailwind's palette and scale, as whole classes. ONE accent for the main actions and the active state; the rest neutral. Green, amber and red only for success, warning and error.
• Depth: raised surfaces separate from the background with a soft shadow or a hairline border at low alpha, never a bright border.
• Type: one family for the interface (Inter, IBM Plex Sans, Manrope…), loaded from Google Fonts in the shell, and a display one only if the brand asks for it. Icons from lucide-react, all the same size (h-4 w-4 or h-5 w-5).
• ONE mode —light or dark— chosen by where it is used (a bar or a kitchen at night, dark; a shop counter, light). No theme switch unless they ask for one.`;

// ─── Las herramientas ────────────────────────────────────────────────────────

/** El parámetro con el que se abre una pantalla de la app (H6: van por hash). */
export const PARAMETRO_SCREEN = {
  type: "STRING",
  description: 'Optional: the screen to open, as its hash route, e.g. "#/sales". Without it, the app opens at its start ("#/").',
};

const REVERTIR_EN_LA_APP =
  'Undoes your PREVIOUS turn whole: every file it changed goes back to how it was before it. If the user changed one of those files afterwards, it undoes nothing and tells you which, so their work is never lost; the database is not undone (a migration that was pushed stays: undoing it is a new migration). "Undo that" or "put it back the way it was" is this, NEVER editing backwards from memory. Afterwards, read the files before editing them again.';

const PUBLICAR_EN_LA_APP =
  " An app is published as it is, without translations; if any file doesn't compile it isn't published, and this tool tells you what to fix first.";

/**
 * Las declaraciones de una app, desde las de la página: las mismas herramientas
 * (la caché del prefijo no cambia entre turnos de un mismo proyecto) con lo que
 * en una app es distinto.
 *   · `view_page` y `use_page`: no hay páginas que elegir, hay pantallas
 *     (`screen`, una ruta de hash) — `file_path` se va.
 *   · `undo_last_change` deshace el TURNO anterior entero (F2), no la
 *     última versión de una página: en una app un turno toca cinco ficheros.
 *   · `publish` sin `languages`: la traducción automática no ve el texto que
 *     vive en el JSX (H15), y aceptarlos sería prometer lo que no se hace.
 */
/** Las herramientas que `declaracionesDeLaApp` cambia, por su nombre. Si una se
 *  renombra en el catálogo y aquí no, la app la recibiría como la de una página
 *  SIN QUE NADA FALLE: lo vigila `modo-app.test.ts` («los nombres que usa»). */
export const HERRAMIENTAS_QUE_CAMBIAN_EN_UNA_APP = ["view_page", "use_page", "undo_last_change", "publish", "bash"] as const;

/** `bash` en una app: lo que la de una página no tiene, la app sí —npm test,
 *  npm run build, npm run lint, npx tsc (planes 02–04)—, /tests es de vitest y
 *  hay un /node_modules para leer.
 *  La descripción decía «no node, npm…» mientras el manual pedía npm test. */
function bashDeLaApp(descripcion: string): string {
  // Con git (spec local 2026-10-15) la frase ya dice «no node, npm or pip, but git»; sin él, la de siempre.
  const conNpm = descripcion.includes("no node, npm or pip, but git")
    ? cambiar(
        descripcion,
        "no node, npm or pip, but git",
        "no node or pip (in this app, npm install, npm uninstall, npm test, npm run build, npm run lint and npx tsc are OpenLen's real ones: /AGENTS.md says how), but git",
      )
    : cambiar(
        descripcion,
        "no node, npm, pip or git",
        "no node, pip or git (in this app, npm install, npm uninstall, npm test, npm run build, npm run lint and npx tsc are OpenLen's real ones: /AGENTS.md says how)",
      );
  const conTests = cambiar(
    conNpm,
    "/tests holds Playwright tests: not run here (there is no Playwright in this terminal), never published",
    "/tests holds the app's tests (vitest), never published",
  );
  // NPM ABIERTO: lo que npm deja en node_modules para leer (`lib/apps/npm/node-modules.ts`).
  return cambiar(
    conTests,
    "- /tmp: scratch space for this turn, never saved.",
    "- /node_modules: the installed packages, read-only: each one's package.json and its type declarations (.d.ts), not its JavaScript (it comes built for the browser); a search like grep -r / does not enter it unless you name it.\n- /tmp: scratch space for this turn, never saved.",
  );
}

export function declaracionesDeLaApp(declaraciones: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  // `convert_to_app` es de una página: una app ya lo es. Y `create_ab_variant` también: las pruebas A/B son de páginas
  // estáticas, y declarada en una app (o un juego, o una herramienta) sólo sabría fallar.
  return declaraciones.filter((d) => d.name !== CONVERTIR_EN_APP && d.name !== CREATE_AB_VARIANT).map((d) => {
    const parametros = d.parameters as { properties?: Record<string, unknown>; required?: string[] } | undefined;
    const sinFilePath = () => {
      const { file_path: _fuera, ...resto } = parametros?.properties ?? {};
      return { ...d, parameters: { ...parametros, properties: { ...resto, screen: PARAMETRO_SCREEN } } };
    };
    switch (d.name) {
      case "view_page":
      case "use_page":
        return sinFilePath();
      case "undo_last_change":
        return { ...d, description: REVERTIR_EN_LA_APP, parameters: { type: "OBJECT", properties: {} } };
      case "publish": {
        const { languages: _fuera, ...resto } = parametros?.properties ?? {};
        return { ...d, description: `${String(d.description)}${PUBLICAR_EN_LA_APP}`, parameters: { ...parametros, properties: resto } };
      }
      case "bash":
        return { ...d, description: bashDeLaApp(String(d.description)) };
      default:
        return { ...d };
    }
  });
}
