import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { HeroKindPicker } from "@/components/marketing/hero-kind-picker";
import { creditsIn } from "@/components/workspace-v2/chat/turn-close";
import type { EmptyContent } from "@/components/workspace-v2/chat/chat-panel-view";
import type { NaceComo } from "@/components/workspace-v2/tarjetas-nace-como";
import { DESKTOP_CONTRACT } from "@/lib/movil/desktop-contract";
import type { LenWords } from "./len-projects";

/** `GET /api/movil/account`. */
export interface LenAccount {
  readonly balance: number;
  readonly paid: boolean;
  readonly kinds: { readonly unified: boolean; readonly game: boolean; readonly tool: boolean };
}

/** Null until it is known, and where the server doesn't say it: then nothing of it is shown. `old`: that server has gone
 * on without this version of the app. */
export function useLenAccount(): { account: LenAccount | null; old: boolean; look: () => void } {
  const [account, setAccount] = useState<LenAccount | null>(null);
  const [old, setOld] = useState(false);
  const look = useCallback(() => {
    void fetch("/api/movil/account", { cache: "no-store" })
      .then(async (r) => {
        const told = r.ok ? ((await r.json()) as Partial<LenAccount> & { desktop?: number }) : null;
        if (told) setOld((told.desktop ?? 0) > DESKTOP_CONTRACT);
        if (typeof told?.balance === "number" && told.kinds) setAccount(told as LenAccount);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    look();
    // They may have bought some in the browser meanwhile.
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [look]);
  return { account, old, look };
}

/** What the empty chat says of what was chosen, in the web's own words. A page is what it says by itself. */
export function useKindWords(kind: NaceComo): { placeholder?: string; emptyState?: EmptyContent } {
  const t = useTranslations("wsChrome.start.kind");
  const say = (title: string, subtitle: string, placeholder: string) => ({ placeholder: t(placeholder), emptyState: { title: t(title), subtitle: t(subtitle), suggestions: [] } });
  if (kind === "app") return say("headline", "subtitle", "appPlaceholder");
  if (kind === "game") return say("gameHeadline", "gameSubtitle", "gamePlaceholder");
  if (kind === "tool") return say("toolHeadline", "toolSubtitle", "toolPlaceholder");
  return {};
}

/** Under Len's box: what the new project will be, and the credits that are left. */
export function UnderLen({ account, kind, onKind, busy, credits, words, onPlans }: {
  readonly account: LenAccount;
  /** Null once the project is something. */
  readonly kind: NaceComo | null;
  readonly onKind: (kind: NaceComo) => void;
  readonly busy: boolean;
  /** Not in a project of somebody else's: there it is theirs that are spent. */
  readonly credits: boolean;
  readonly words: LenWords;
  readonly onPlans: () => void;
}) {
  const t = useTranslations("wsChrome");
  const { unified, game, tool } = account.kinds;
  return (
    <div className="below-box" data-under-len="">
      {kind && (
        <HeroKindPicker value={kind} onChange={onKind} unified={unified} conJuego={game} conHerramienta={tool} disabled={busy} {...(account.paid ? {} : { herramientaBloqueada: t("tools.planRequired") })} />
      )}
      {credits && <Credits balance={account.balance} words={words} onPlans={onPlans} />}
    </div>
  );
}

function Credits({ balance, words, onPlans }: { readonly balance: number; readonly words: LenWords; readonly onPlans: () => void }) {
  const locale = useLocale();
  return <button type="button" className="below-btn ml-auto" title={words.plans} onClick={onPlans}>{words.left.replace("{n}", () => creditsIn(locale, balance))}</button>;
}
