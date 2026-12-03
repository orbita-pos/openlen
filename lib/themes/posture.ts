// LEN IN A THEME PROJECT (spec local 2026-11-27-temas-del-workspace, §4.5): a theme project has no `data.app`, so the
// prompt would read it as a website — its `/index.html` is only the preview. This section says what it is; the method
// lives in the `theme-development` skill, loaded when needed, as the tool and space postures leave theirs to a skill.
//
// Cache effect: only in a theme project does the system prompt gain this section and `publish`/site-only tools adapt; every other prompt and tool list stays byte for byte.

import { CONNECT_EMAIL_DOMAIN, REQUEST_SECRETS } from "@/lib/agent/ask-user-question";
import { CONNECT_SHOPIFY_STORE } from "@/lib/agent/connect-shopify-store";
import { CONVERTIR_EN_APP } from "@/lib/agent/convertir-en-app";
import { SET_FORM_AUTO_REPLY } from "@/lib/agent/form-auto-reply";
import { CREATE_AB_VARIANT } from "@/lib/agent/tools-ab-name";
import { ARTIFACT_TOOLS } from "@/lib/artifacts/tools";
import { CREATE_ASSISTANT } from "@/lib/assistants/create-tool";
import { ARTIFACT_DATA, PUBLISH_ARTIFACT } from "@/lib/len-artifacts/tools";

export const THEME_POSTURE = `THEME POSTURE
This project is a workspace THEME, not a website: what it makes is the backdrop of the person's own OpenLen — a scene drawn behind the workspace under glass panels, or a still ground, a palette or a font. The themes are declared in /package.json (openlen.theme.themes), titled in /locale/*.json and drawn as SVG scenes in /themes; /themes/preview.html shows each scene behind a fake workspace so you can look at whether the text reads, and the HTML page is only that kind of preview — nothing here is published on the web. Load the theme-development skill before making or changing a theme. Here \`publish\` installs the themes for the person at once, and \`set_theme\` applies one.`;

export function promptOfTheme(prompt: string): string {
  return `${prompt}\n\n${THEME_POSTURE}`;
}

const THEME_INSTALL_DESCRIPTION =
  "Installs this project's themes into the speaker's OpenLen at once and returns each theme's `installed:<installation>:<id>` ref for set_theme, measured glass opacity, and validation errors if any.";

export const OUT_IN_THEME: ReadonlySet<string> = new Set([
  "toggle_module",
  CONVERTIR_EN_APP,
  CREATE_AB_VARIANT,
  REQUEST_SECRETS,
  CONNECT_EMAIL_DOMAIN,
  SET_FORM_AUTO_REPLY,
  CONNECT_SHOPIFY_STORE,
  CREATE_ASSISTANT,
  PUBLISH_ARTIFACT,
  ARTIFACT_DATA,
  "get_visits",
  "list_form_submissions",
  "list_messages",
  "draft_reply",
  ...ARTIFACT_TOOLS,
]);

function withoutArtifactParam(d: Record<string, unknown>): Record<string, unknown> {
  const parameters = d.parameters as { properties?: Record<string, unknown> } | undefined;
  if (!parameters?.properties || !("artifact" in parameters.properties)) return d;
  const { artifact: _gone, ...properties } = parameters.properties;
  return { ...d, parameters: { ...parameters, properties } };
}

export function declarationsOfTheme(declarations: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return declarations
    .filter((d) => !OUT_IN_THEME.has(String(d.name)))
    .map((d) => {
      if (d.name === "publish") return { name: "publish", description: THEME_INSTALL_DESCRIPTION, parameters: { type: "OBJECT", properties: {} } };
      if (d.name === "view_page" || d.name === "use_page") return withoutArtifactParam(d);
      return d;
    });
}
