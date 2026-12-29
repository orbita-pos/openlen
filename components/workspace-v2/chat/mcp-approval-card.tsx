"use client";

// THE «CONECTAR» CARD (spec local 2026-11-06-conectores-mcp, §5.3): drawn by OpenLen under Len's answer when he added or
// changed a server in ~/.len/mcp.json. Nothing connects until the person taps «Conectar»; the tap approves the entry as
// the card shows it (its fingerprint and the file's version). It names every key the server would receive and, in red,
// any other host that already gets that key. Keys typed here go to OpenLen's store and are never shown again.
//
// An OAuth sign-in (spec local 2026-11-17-oauth-de-conectores-mcp, §10.2, §10.5) is the same tap: the card names the host
// each key goes to (the authorization server's for a client secret, not the MCP server's) and where the person signs in
// (the server's own page when nobody knows its host), remembers that the approval went through so a retry never sends
// the stale version again, and leaves «Try again» after a failure, in words. Every remote string is drawn as text.
//
// The start checks the sign-in host this card named (final review F3, spec §10.2): when the server signs in elsewhere
// now, the card names the new host and says the page changed, and the next tap is checked against that one.
//
// A server Len added without an `oauth` block may turn out to sign in only once it is approved (final review F4, §10.5):
// the approval then answers where, and the card becomes a sign-in card with «Conectar» naming that host. That second
// click opens the window (a window opened after an `await` is blocked by the browser). An approval inside the one-tap
// sign-in whose mount already connects closes the window and says so.
//
// The wait for the way back belongs to this card (R2): a new tap and the card going away abort it (`signal`), so nothing
// keeps polling for a card that isn't there, and a success that comes after the person closed the window still shows
// (`onLate`).
import "./new-chat.css";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import type { McpApprovalCard } from "@/lib/mcp-connectors/approval-card";

import { useChatHost } from "./chat-host";
import { openSignIn, postStart, SignInError } from "./open-sign-in";
import { showsDetail, signInAskFrom, signInErrorKey } from "./sign-in-errors";

type State =
  | { kind: "idle" }
  | { kind: "connecting" }
  | { kind: "connected"; tools: number }
  | { kind: "oauth-connected" }
  | { kind: "failed"; error: string }
  | { kind: "sign-in-failed"; code: string; detail?: string }
  | { kind: "changed" }
  | { kind: "dismissed" }
  | { kind: "error"; text: string };

export function McpApprovalCardView({ card }: { card: McpApprovalCard }) {
  const t = useTranslations("panelsChat");
  const host = useChatHost();
  const openOutside = host?.kind === "web" ? host.openOutside : undefined;
  const [state, setState] = useState<State>({ kind: "idle" });
  // The approval went through (the file's version moved on with it): a retry goes straight to the sign-in, and the keys
  // typed here were sent with it.
  const [approved, setApproved] = useState(false);
  const missing = approved ? [] : card.credentials.filter((c) => !c.set);
  const [values, setValues] = useState<Record<string, string>>({});
  // Where the person signs in, as this card names it now: the start may have found it moved (issuer_changed).
  const [oauth, setOauth] = useState(card.oauth);
  // The sign-in this card is waiting on, if any: gone with the card.
  const waiting = useRef<AbortController | null>(null);
  useEffect(() => () => waiting.current?.abort(), []);

  // Where the sign-in is. The server's own page when nobody knows its host: never the MCP server's, which is where the
  // tools are and not where the person signs in.
  function signInLine(oauth: NonNullable<McpApprovalCard["oauth"]>): string {
    const issuer = oauth.issuerHost;
    if (issuer === null) {
      return oauth.reason === "lapsed"
        ? t("mcpApproval.signInAgainOnServerPage")
        : oauth.reason === "scope"
          ? t("mcpApproval.morePermissionsOnServerPage")
          : t("mcpApproval.signInOnServerPage");
    }
    return oauth.reason === "lapsed"
      ? t("mcpApproval.signInAgainAt", { issuer })
      : oauth.reason === "scope"
        ? t("mcpApproval.morePermissionsAt", { issuer })
        : t("mcpApproval.signInAt", { issuer });
  }

  async function connect() {
    const credentials = Object.fromEntries(missing.map((c) => [c.name, values[c.name] ?? ""]).filter(([, v]) => v));
    if (card.suggest || oauth) {
      let sawChanged = false;
      // The approval's mount connected (a token was there already): nothing to sign in to.
      let connectedOnApproval: number | null = null;
      // A tap before this one is over (the window was closed, its wait still listening): the new one takes over.
      waiting.current?.abort();
      const controller = new AbortController();
      waiting.current = controller;
      // Open the popup synchronously on the click before any state update or await.
      const signIn = openSignIn(card.server, {
        signal: controller.signal,
        ...(openOutside ? { openOutside } : {}),
        // The person closed the window and the sign-in came through anyway.
        onLate: () => setState({ kind: "oauth-connected" }),
        // The host this card named is what the start checks (the directory's route checks its own).
        ...(!card.suggest && oauth ? { issuerHost: oauth.issuerHost } : {}),
        ...(card.suggest
          ? { start: () => postStart(`/api/mcp-connectors/directory/${encodeURIComponent(card.suggest!.id)}`) }
          : card.version > 0 && !approved
            ? {
                approve: async () => {
                  const res = await fetch(`/api/mcp-connectors/${encodeURIComponent(card.server)}/approve`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ fingerprint: card.fingerprint, version: card.version, credentials }),
                  });
                  const body = (await res.json().catch(() => ({}))) as { error?: string; state?: { status?: string; tools?: number } | null };
                  if (res.status === 409) {
                    sawChanged = true;
                    setState({ kind: "changed" });
                    return false;
                  }
                  if (!res.ok) throw new SignInError(body.error ?? String(res.status));
                  setValues({});
                  setApproved(true);
                  if (body.state?.status === "connected") {
                    connectedOnApproval = body.state.tools ?? 0;
                    return false;
                  }
                  return true;
                },
              }
            : {}),
      });
      setState({ kind: "connecting" });
      const res = await signIn;
      // A newer tap, or this card going away, took the wait over: whatever it left is theirs.
      if (res === "aborted") return;
      if (res === "connected") return setState({ kind: "oauth-connected" });
      if (res === "closed") {
        if (connectedOnApproval !== null) return setState({ kind: "connected", tools: connectedOnApproval });
        if (!sawChanged) setState({ kind: "idle" });
        return;
      }
      // The entry was edited while the person was signing in: it needs another look, not another try.
      if (res.error === "changed") return setState({ kind: "changed" });
      // The sign-in page moved: the card names where it is now, so the person sees it before tapping again.
      if (res.error === "issuer_changed" && res.issuerHost !== undefined && oauth && !card.suggest) setOauth({ ...oauth, issuerHost: res.issuerHost });
      return setState({ kind: "sign-in-failed", code: res.error, ...(res.detail ? { detail: res.detail } : {}) });
    }
    setState({ kind: "connecting" });
    try {
      const res = await fetch(`/api/mcp-connectors/${encodeURIComponent(card.server)}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fingerprint: card.fingerprint, version: card.version, credentials }),
      });
      const body = (await res.json().catch(() => ({}))) as { state?: { status?: string; tools?: number; error?: string | null; signIn?: unknown } | null; error?: string };
      if (res.status === 409) return setState({ kind: "changed" });
      if (!res.ok) return setState({ kind: "error", text: body.error ?? String(res.status) });
      setValues({});
      if (body.state?.status === "connected") return setState({ kind: "connected", tools: body.state.tools ?? 0 });
      if (body.state?.status === "needs-auth") {
        // Approved, and it signs in: the card offers «Conectar» naming where. The click opens the window.
        setApproved(true);
        setOauth(signInAskFrom(body.state.signIn));
        return setState({ kind: "idle" });
      }
      setState({ kind: "failed", error: body.state?.error ?? body.state?.status ?? "" });
    } catch (err) {
      setState({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    }
  }

  // Decided: one quiet line, no box. «Connected» names the server; its keys and hosts were read before the tap.
  if (state.kind === "connected" || state.kind === "oauth-connected" || state.kind === "dismissed") {
    return (
      <div className="nc mt-2 text-[14px] leading-relaxed fg-muted" data-mcp-approval={card.server}>
        <p className="break-words">
          <span className="fg">{card.suggest ? card.suggest.name : card.server}</span> ·{" "}
          {state.kind === "connected"
            ? t("mcpApproval.connected", { tools: state.tools })
            : state.kind === "oauth-connected"
              ? t("mcpApproval.oauthConnected")
              : t("mcpApproval.dismissed")}
        </p>
      </div>
    );
  }

  return (
    <div className="nc mt-2">
    <div className="nc-need" data-mcp-approval={card.server}>
      <p className="nc-need-title">
        {card.suggest ? t("mcpApproval.suggestTitle", { name: card.suggest.name, host: card.suggest.host }) : t("mcpApproval.title", { server: card.server, host: card.host })}
      </p>
      {oauth ? (
        <p className="nc-need-sub" data-mcp-sign-in="">
          {signInLine(oauth)}
        </p>
      ) : null}
      {card.credentials.map((c) => (
        <div key={c.name}>
          <p className="nc-need-sub" data-mcp-sends="">
            {c.destinationHosts.length > 0
              ? t("mcpApproval.sends", { name: c.name, host: c.destinationHosts.join(", ") })
              : oauth
                ? t("mcpApproval.sendsToSignIn", { name: c.name })
                : t("mcpApproval.sends", { name: c.name, host: card.host })}
          </p>
          {c.otherHosts.length > 0 ? (
            <p className="nc-state mt-2 font-semibold" data-tone="bad" data-mcp-key-warning="">
              <span className="nc-bad min-w-0 break-words">{t("mcpApproval.usedElsewhere", { name: c.name, hosts: c.otherHosts.join(", ") })}</span>
            </p>
          ) : c.firstTime ? (
            <p className="nc-state mt-2 font-semibold" data-tone="bad" data-mcp-key-warning="">
              <span className="nc-bad min-w-0 break-words">{t("mcpApproval.firstTime", { name: c.name, host: c.destinationHosts.join(", ") || card.host })}</span>
            </p>
          ) : null}
        </div>
      ))}
      {state.kind === "idle" || state.kind === "connecting" || state.kind === "error" || state.kind === "sign-in-failed" ? (
        <>
          {missing.map((c) => (
            <label key={c.name} className="mt-3 block text-[13px] fg-muted">
              {t("mcpApproval.paste", { name: c.name })}
              <input
                type="password"
                autoComplete="off"
                className="nc-input mt-1.5 block"
                value={values[c.name] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [c.name]: e.target.value }))}
              />
            </label>
          ))}
          <div className="nc-need-actions">
            <button
              type="button"
              disabled={state.kind === "connecting"}
              onClick={() => void connect()}
              className="nc-btn nc-btn-primary order-last"
            >
              {state.kind === "sign-in-failed" ? t("mcpApproval.tryAgain") : t("mcpApproval.connect")}
            </button>
            <button type="button" onClick={() => setState({ kind: "dismissed" })} className="nc-btn">
              {t("mcpApproval.no")}
            </button>
          </div>
          {state.kind === "error" ? <p className="nc-state mt-3" data-tone="bad">{state.text}</p> : null}
          {state.kind === "sign-in-failed" ? (
            <div className="nc-state mt-3" data-tone="bad" role="alert" data-mcp-sign-in-error="">
              <div className="min-w-0 break-words">
              <p>{t(`mcpApproval.errors.${signInErrorKey(state.code)}`)}</p>
              {state.detail && showsDetail(state.code) ? <p className="fg-muted">{state.detail}</p> : null}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      {state.kind === "failed" ? <p className="nc-state mt-3" data-tone="bad"><span className="min-w-0 break-words">{t("mcpApproval.failed", { error: state.error })}</span></p> : null}
      {state.kind === "failed" || state.kind === "sign-in-failed" ? (
        // The person can look at it where it lives, without losing this chat (a new tab).
        <a className="nc-link mt-2 inline-block text-[13px] fg-muted" href="/new?view=tools" target="_blank" rel="noopener noreferrer" data-mcp-open-connectors="">
          {t("mcpApproval.openConnectors")}
        </a>
      ) : null}
      {state.kind === "changed" ? <p className="nc-state mt-3"><span>{t("mcpApproval.changed")}</span></p> : null}
    </div>
    </div>
  );
}
