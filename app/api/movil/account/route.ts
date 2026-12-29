// GET /api/movil/account — what Len Desktop shows beside the box of «Len, your pages»: the credits the person has left,
// what a new project can be born as here (the home's pill, `hero-kind-picker.tsx`), and by `desktop` whether that app
// is too old. The app shows none of it where a server doesn't answer this.
import { gamesEnabled } from "@/lib/games/enabled";
import { getCreditState } from "@/lib/credits";
import { DESKTOP_CONTRACT } from "@/lib/movil/desktop-contract";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { unifiedProjectEnabled } from "@/lib/projects/unified-enabled";
import { toolsEnabled } from "@/lib/tools/enabled";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = paraLaApp(async (req: Request): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { plan, balance } = await getCreditState(userId);
  return Response.json(
    { balance, paid: plan !== "free", kinds: { unified: unifiedProjectEnabled(), game: gamesEnabled(), tool: toolsEnabled() }, desktop: DESKTOP_CONTRACT },
    { headers: { "cache-control": "no-store" } },
  );
});

export const OPTIONS = respuestaPrevia;
