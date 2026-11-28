// THE SCENE OF A THEME (spec local 2026-11-27-temas-del-workspace, §5.2): the workspace paints it in an <img> behind the
// glass. `lib/themes/serve.ts` decides who sees what and how the image is made harmless; this only reads the query.
// With the web's session or the phone's key (28/11): the phone fetches the scene and paints it behind its own glass.
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { realSceneServeDeps, serveThemeScene } from "@/lib/themes/serve";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = paraLaApp(async (req: Request): Promise<Response> => {
  const params = new URL(req.url).searchParams;
  return serveThemeScene(
    { ref: params.get("ref"), still: params.get("still") === "1", v: params.get("v") },
    { ...realSceneServeDeps(), sessionPersonId: () => usuarioDeLaPeticion(req) },
  );
});

export const OPTIONS = respuestaPrevia;
