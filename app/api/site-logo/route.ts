// GET /api/site-logo?host=<hostname> — the logo of a site Len looked at, for the chat's sources. Our server asks the site
// for it (lib/site-logo/): neither the site nor a favicon service ever sees the person's browser.
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { consumeToken, RATE_LIMITS, rateLimitedResponse } from "@/lib/rate-limit";
import { publicHost } from "@/lib/site-logo/host";
import { siteLogos } from "@/lib/site-logo/logos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const none = (status: number, cache = "no-store") =>
  new Response(null, { status, headers: { "cache-control": cache, "x-content-type-options": "nosniff" } });

export const GET = paraLaApp(async (req: Request): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return none(401);

  const host = publicHost(new URL(req.url).searchParams.get("host"));
  if (!host) return none(400);

  // Only a new fetch counts: what is already here is free to ask for.
  const known = siteLogos.known(host);
  if (!known) {
    const rate = consumeToken(`site-logo:${userId}`, RATE_LIMITS.siteLogo);
    if (!rate.allowed) return rateLimitedResponse(rate, "logos");
  }
  const logo = await (known ?? siteLogos.get(host));
  if (logo === "busy") return none(503);
  if (!logo) return none(404, "private, max-age=86400");
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      "content-type": logo.type,
      "cache-control": "private, max-age=604800",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cross-origin-resource-policy": "same-origin",
    },
  });
});

export const OPTIONS = respuestaPrevia;
