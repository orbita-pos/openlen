// The pages Len looked at in a turn, in the phone's chat: «N sources» with the sites' logos, as the web closes a turn;
// tapping it opens the list. The logo comes from OUR server with the phone's key (an <img> can't carry it); until it
// arrives, or if there is none, the site's initial.
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";

import type { ClienteDeOpenLen } from "@/components/llamada/cliente";
import { siteHost, type WebSource } from "@/lib/agent/web/sources";

import { plataforma } from "../sesion/plataforma";
import "./sources-card.css";

const MAX_LOGOS = 4;
const logos = new Map<string, Promise<string | null>>();

/** One request per site while the app is open; one that failed on the way is asked again next time. */
function logoOf(cliente: ClienteDeOpenLen, host: string): Promise<string | null> {
  const known = logos.get(host);
  if (known) return known;
  const asked = cliente
    .pedir(`/api/site-logo?host=${encodeURIComponent(host)}`)
    .then(async (res) => {
      if (res.ok) return URL.createObjectURL(await res.blob());
      if (res.status !== 404) logos.delete(host);
      return null;
    })
    .catch(() => {
      logos.delete(host);
      return null;
    });
  logos.set(host, asked);
  return asked;
}

function SiteLogo({ cliente, host }: { cliente: ClienteDeOpenLen; host: string }) {
  const [logo, setLogo] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    setLogo(null);
    void logoOf(cliente, host).then((url) => {
      if (on) setLogo(url);
    });
    return () => {
      on = false;
    };
  }, [cliente, host]);
  let hue = 0;
  for (const c of host) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return (
    <span className="ch-logo" aria-hidden style={{ background: `hsl(${hue} 45% 42%)` }}>
      {host.charAt(0).toUpperCase()}
      {/* The app is Vite, not Next: there is no next/image here. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {logo && <img src={logo} alt="" onError={() => setLogo(null)} />}
    </span>
  );
}

export function SourcesCard({ cliente, sources }: { cliente: ClienteDeOpenLen; sources: readonly WebSource[] }) {
  const t = useTranslations("movil.sources");
  const [open, setOpen] = useState(false);
  const hosts = [...new Set(sources.map((s) => siteHost(s.url) ?? ""))].slice(0, MAX_LOGOS);
  return (
    <div className="ch-sources">
      <button type="button" className="ch-sources-btn" aria-expanded={open} data-sources-toggle="" onClick={() => setOpen(!open)}>
        <span className="ch-logos">
          {hosts.map((h) => (
            <SiteLogo key={h} cliente={cliente} host={h} />
          ))}
        </span>
        {t("count", { count: sources.length })}
      </button>
      {open && (
        <div className="ch-sources-list">
          {sources.map((s) => (
            <a
              key={s.url}
              href={s.url}
              target="_blank"
              rel="noreferrer noopener"
              onClick={(ev) => {
                ev.preventDefault();
                void plataforma.abrirNavegador(s.url).catch(() => {});
              }}
            >
              <SiteLogo cliente={cliente} host={siteHost(s.url) ?? ""} />
              <span>
                <b>{s.title}</b>
                <small>{siteHost(s.url)}</small>
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
