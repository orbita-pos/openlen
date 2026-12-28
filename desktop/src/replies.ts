/** What the agents write on the buttons of a permission, always in English. The first that fits. */
const ES: Readonly<Record<string, string>> = {
  "Yes": "Sí",
  "No": "No",
  "Allow": "Permitir",
  "Allow once": "Permitir una vez",
  "Deny": "No permitir",
  "Reject": "No permitir",
  "Yes, proceed": "Sí, adelante",
  "Yes, just this once": "Sí, sólo esta vez",
  "No, and tell Codex what to do differently": "No, y le digo qué cambiar",
  "Yes, and don't ask again for these files": "Sí, y no preguntar más por estos archivos",
  "Yes, and don't ask again for this command in this session": "Sí, y no preguntar más por este comando en este chat",
  "Yes, allow all edits during this session": "Sí, y permitir todas las ediciones en este chat",
  "Yes, during this session": "Sí, en este chat",
  "Allow for this session": "Permitir en este chat",
  "Yes, and allow this host for this conversation": "Sí, y permitir este sitio en este chat",
  "Yes, and allow this host in the future": "Sí, y permitir siempre este sitio",
  "No, and block this host in the future": "No, y bloquear siempre este sitio",
  "Yes, grant these permissions for this turn": "Sí, dar estos permisos esta vez",
  "Yes, grant these permissions for this session": "Sí, dar estos permisos en este chat",
  "Yes, and allow these permissions for this session": "Sí, y dar estos permisos en este chat",
  "Yes, implement this plan": "Sí, seguir este plan",
  "Yes, enter plan mode": "Sí, pasar a planificar",
  "Yes, auto-accept edits": "Sí, y aceptar las ediciones",
  "Yes, manually approve edits": "Sí, y preguntarme cada edición",
  "Yes, and use auto mode": "Sí, en modo automático",
  "Yes, and don't ask again for commands that start with {x}": "Sí, y no preguntar más por los comandos que empiezan por {x}",
  "Yes, and don't ask again for {x} commands": "Sí, y no preguntar más por los comandos {x}",
  "Yes, and don't ask again for {x}": "Sí, y no preguntar más por {x}",
  "Yes, and always allow access to {x} from this project": "Sí, y permitir siempre el acceso a {x} en este proyecto",
  "Yes, and allow access to {x} and {y} commands": "Sí, y permitir el acceso a {x} y los comandos {y}",
  "Yes, and allow {x} access and {y} commands": "Sí, y permitir el acceso a {x} y los comandos {y}",
  "Yes, allow reading from {x} from this project": "Sí, y permitir leer en {x} en este proyecto",
  "Yes, allow reading from {x} during this session": "Sí, y permitir leer en {x} en este chat",
  "Yes, allow all edits in {x} during this session": "Sí, y permitir todas las ediciones en {x} en este chat",
};
const IN = { en: {}, es: ES } as const;
const SPOT = /\{(\w)\}/;
const plain = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const fits = (said: string) => new RegExp(`^${said.split(SPOT).map((p, i) => (i % 2 ? `(?<${p}>.+)` : plain(p))).join("")}$`, "s");
const RULES = Object.fromEntries(Object.entries(IN).map(([locale, all]) => [locale, Object.entries<string>(all).map(([said, ours]) => [fits(said), ours] as const)]));

/** In the reader's words. What isn't known stays as it came: a yes is never told as another one. */
export function sayReply(locale: keyof typeof IN, label: string): string {
  for (const [said, ours] of RULES[locale] ?? []) {
    const found = said.exec(label);
    if (found) return ours.replace(new RegExp(SPOT, "g"), (_, spot: string) => found.groups?.[spot] ?? "");
  }
  return label;
}
