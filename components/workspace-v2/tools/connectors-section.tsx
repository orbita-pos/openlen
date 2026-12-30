"use client";

// «CONECTORES» ON THE HERRAMIENTAS PAGE (spec local 2026-11-06-conectores-mcp, §5.7): DeepSeek's Settings → MCP for one
// person — each server with its status, «Probar», edit, switch off, delete, add — and the person's keys, by name only.
// A server Len added waits with the same «Conectar» card the chat shows. A key typed here is sent once and never shown.
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import type { McpApprovalCard } from "@/lib/mcp-connectors/approval-card";

import { McpApprovalCardView } from "../chat/mcp-approval-card";
import { openSignIn, postStart } from "../chat/open-sign-in";
import { showsDetail, signInErrorKey } from "../chat/sign-in-errors";

interface ServerRow {
  name: string;
  host: string;
  url: string;
  enabled: boolean;
  approved: boolean;
  status: "connected" | "pending" | "waiting-credentials" | "needs-auth" | "failed" | "never-listed";
  tools: number;
  headers: string[];
  error?: string;
  oauth?: boolean;
  approval?: McpApprovalCard;
}
interface DirectoryItem {
  id: string;
  name: string;
  provider: string;
  issuerHost: string;
}
interface View {
  available: boolean;
  version: number;
  servers: ServerRow[];
  credentials: { name: string; updatedAt: string }[];
  directory?: DirectoryItem[];
}

function DirectoryIcon({ id }: { id: string }) {
  if (id === "meshy") {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
        <rect x="1" y="1" width="22" height="22" rx="5.5" fill="#141414" />
        <path d="M12 4.2L18.8 8.1v7.8L12 19.8l-6.8-3.9V8.1L12 4.2z" fill="#C5F955" fillOpacity="0.18" stroke="#C5F955" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M12 12l6.8-3.9M12 12L5.2 8.1M12 12v7.8" stroke="#C5F955" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    );
  }
  if (id === "elevenlabs") {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="currentColor" aria-hidden="true">
        <path d="M4.6035 2v20h4.9317V2zm9.8613 0v20h4.9317V2z" />
      </svg>
    );
  }
  if (id === "notion") {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="currentColor" aria-hidden="true">
        <path d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.96V2.667c0-.839.374-1.54 1.447-1.632z" />
      </svg>
    );
  }
  if (id === "canva") {
    return (
      <svg viewBox="0 0 80 80" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
        <defs>
          <radialGradient id="canva-g0" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(15.453 70.9057) rotate(-49.416) scale(61.8733)">
            <stop stopColor="#6420FF" />
            <stop offset="1" stopColor="#6420FF" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="canva-g1" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(21.1788 9.09457) rotate(54.703) scale(69.7735)">
            <stop stopColor="#00C4CC" />
            <stop offset="1" stopColor="#00C4CC" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="canva-g2" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(15.4526 70.9053) rotate(-45.1954) scale(61.1242 28.1118)">
            <stop stopColor="#6420FF" />
            <stop offset="1" stopColor="#6420FF" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="canva-g3" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(32.7158 10.7789) rotate(66.5198) scale(62.9836 105.512)">
            <stop stopColor="#00C4CC" stopOpacity="0.726" />
            <stop offset="0.0001" stopColor="#00C4CC" />
            <stop offset="1" stopColor="#00C4CC" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="40" cy="40" r="40" fill="#7D2AE7" />
        <circle cx="40" cy="40" r="40" fill="url(#canva-g0)" />
        <circle cx="40" cy="40" r="40" fill="url(#canva-g1)" />
        <circle cx="40" cy="40" r="40" fill="url(#canva-g2)" />
        <circle cx="40" cy="40" r="40" fill="url(#canva-g3)" />
        <path d="M57.2691 48.2052C56.939 48.2052 56.6485 48.484 56.3462 49.0928C52.9323 56.0153 47.0358 60.9134 40.2125 60.9134C32.3228 60.9134 27.437 53.7913 27.437 43.9522C27.437 27.2855 36.7232 17.6491 44.8796 17.6491C48.691 17.6491 51.0186 20.0443 51.0186 23.8559C51.0186 28.3796 48.4485 30.7748 48.4485 32.3702C48.4485 33.0864 48.8939 33.5201 49.7773 33.5201C53.3264 33.5201 57.4918 29.4419 57.4918 23.6808C57.4918 18.0947 52.63 13.9888 44.4737 13.9888C30.994 13.9888 19.0142 26.4858 19.0142 43.777C19.0142 57.1614 26.6572 66.0061 38.45 66.0061C50.9668 66.0061 58.2043 53.5526 58.2043 49.5105C58.2043 48.6153 57.7466 48.2052 57.2691 48.2052Z" fill="#FFFFFF" />
      </svg>
    );
  }
  if (id === "airtable") {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
        <path d="M11.992 1.966c-.434 0-.87.086-1.28.257L1.779 5.917c-.503.208-.49.908.012 1.116l8.982 3.558a3.266 3.266 0 0 0 2.454 0l8.982-3.558c.503-.196.503-.908.012-1.116l-8.957-3.694a3.255 3.255 0 0 0-1.272-.257z" fill="#FCB400" />
        <path d="M23.4 8.056a.589.589 0 0 0-.222.045l-10.012 3.877a.612.612 0 0 0-.38.564v8.896a.6.6 0 0 0 .821.552L23.62 18.1a.583.583 0 0 0 .38-.551V8.653a.6.6 0 0 0-.6-.596z" fill="#18BFFF" />
        <path d="M.676 8.095a.644.644 0 0 0-.48.19C.086 8.396 0 8.53 0 8.69v8.355c0 .442.515.737.908.54l6.27-3.006.307-.147 2.969-1.436c.466-.22.43-.908-.061-1.092L.883 8.138a.57.57 0 0 0-.207-.044z" fill="#F82B60" />
      </svg>
    );
  }
  if (id === "buffer") {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
        <path d="M12 2.6 21 7l-9 4.4L3 7z" fill="currentColor" />
        <path d="m3 12 9 4.4 9-4.4M3 17l9 4.4 9-4.4" />
      </svg>
    );
  }
  if (id === "stripe") {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="#635BFF" aria-hidden="true">
        <path d="M13.976 9.15c-2.172-.806-3.356-1.426-3.356-2.409 0-.831.683-1.305 1.901-1.305 2.227 0 4.515.858 6.09 1.631l.89-5.494C18.252.975 15.697 0 12.165 0 9.667 0 7.589.654 6.104 1.872 4.56 3.147 3.757 4.992 3.757 7.218c0 4.039 2.467 5.76 6.476 7.219 2.585.92 3.445 1.574 3.445 2.583 0 .98-.84 1.545-2.354 1.545-1.875 0-4.965-.921-6.99-2.109l-.9 5.555C5.175 22.99 8.385 24 11.714 24c2.641 0 4.843-.624 6.328-1.813 1.664-1.305 2.525-3.236 2.525-5.732 0-4.128-2.524-5.851-6.594-7.305h.003z" />
      </svg>
    );
  }
  if (id === "google-calendar") {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
        <path d="M18.316 5.684H24v12.632h-5.684V5.684z" fill="#FBBC04" />
        <path d="M5.684 24h12.632v-5.684H5.684V24z" fill="#34A853" />
        <path d="M18.316 5.684V0H1.895A1.894 1.894 0 0 0 0 1.895v16.421h5.684V5.684h12.632z" fill="#4285F4" />
        <path d="M22.105 0h-3.789v5.684H24V1.895A1.894 1.894 0 0 0 22.105 0z" fill="#1967D2" />
        <path d="M18.316 24L24 18.316h-5.684V24z" fill="#EA4335" />
        <path d="M0 22.105C0 23.152.848 24 1.895 24h3.789v-5.684H0v3.789z" fill="#188038" />
        <path d="M11.109 11.934v-.065c.272-.144.5-.349.687-.617s.279-.595.279-.982c0-.379-.099-.72-.3-1.025a2.05 2.05 0 0 0-.832-.714 2.703 2.703 0 0 0-1.197-.257c-.6 0-1.094.156-1.481.467-.386.311-.65.671-.793 1.078l1.085.452c.086-.249.224-.461.413-.633.189-.172.445-.257.767-.257.33 0 .602.088.816.264a.86.86 0 0 1 .322.703c0 .33-.12.589-.36.778-.24.19-.535.284-.886.284h-.567v1.085h.633c.407 0 .748.109 1.02.327.272.218.407.499.407.843 0 .336-.129.614-.387.832s-.565.327-.924.327c-.351 0-.651-.103-.897-.311-.248-.208-.422-.502-.521-.881l-1.096.452c.178.616.505 1.082.977 1.401.472.319.984.478 1.538.477a2.84 2.84 0 0 0 1.293-.291c.382-.193.684-.458.902-.794.218-.336.327-.72.327-1.149 0-.429-.115-.797-.344-1.105a2.067 2.067 0 0 0-.881-.689zm2.093-1.931l.602.913L15 10.045v5.744h1.187V8.446h-.827l-2.158 1.557z" fill="#4285F4" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}
interface HeaderRow {
  name: string;
  value: string;
  secret: boolean;
}
type Probe = { ok: true; tools: string[] } | { ok: false; error: string };

const EMPTY_ROW: HeaderRow = { name: "", value: "", secret: false };
const send = async (url: string, method: string, body?: unknown) => {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { res, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
};

export function ConnectorsSection() {
  const t = useTranslations("wsChrome");
  // A sign-in that failed says why in the person's language (`mcpApproval.errors`, shared with the chat's card).
  const tc = useTranslations("panelsChat");
  const [view, setView] = useState<View | null>(null);
  const [probes, setProbes] = useState<Record<string, Probe>>({});
  const [signInErrors, setSignInErrors] = useState<Record<string, { code: string; detail?: string }>>({});
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [form, setForm] = useState<{ mode: "add" | "edit"; name: string; url: string; rows: HeaderRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keyEdit, setKeyEdit] = useState<{ name: string; value: string } | null>(null);
  // The sign-in this page is waiting on, if any (R2): a new tap and the page going away abort it.
  const waiting = useRef<AbortController | null>(null);
  useEffect(() => () => waiting.current?.abort(), []);

  const load = useCallback(async () => {
    try {
      const { body } = await send("/api/mcp-connectors", "GET");
      setView(body as unknown as View);
    } catch {
      setView(null);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!view?.available) return null;

  const statusText = (s: ServerRow) =>
    s.status === "connected"
      ? t("tools.connectors.status.connected", { tools: s.tools })
      : s.status === "pending"
        ? t("tools.connectors.status.pending")
        : s.status === "waiting-credentials"
          ? t("tools.connectors.status.waiting", { names: (s.error ?? "").replace(/^missing: /, "") })
          : s.status === "needs-auth"
            ? t("tools.connectors.status.needsAuth")
            : s.status === "failed"
              ? t("tools.connectors.status.failed", { error: s.error ?? "" })
              : t("tools.connectors.status.neverListed");

  async function connectOAuth(name: string) {
    setSignInErrors(({ [name]: _gone, ...rest }) => rest);
    waiting.current?.abort();
    const controller = new AbortController();
    waiting.current = controller;
    // `onLate`: the person closed the window and the sign-in came through anyway.
    const res = await openSignIn(name, { signal: controller.signal, onLate: () => void load() });
    if (res === "aborted") return;
    // Whatever the window said, the list is read again: it may have closed with the connection already made.
    await load();
    if (typeof res === "object") setSignInErrors((e) => ({ ...e, [name]: { code: res.error, ...(res.detail ? { detail: res.detail } : {}) } }));
  }

  async function connectDirectory(item: DirectoryItem) {
    const key = `dir:${item.id}`;
    setSignInErrors(({ [key]: _gone, ...rest }) => rest);
    setConnectingId(item.id);
    waiting.current?.abort();
    const controller = new AbortController();
    waiting.current = controller;
    const res = await openSignIn(item.id, {
      start: () => postStart(`/api/mcp-connectors/directory/${encodeURIComponent(item.id)}`),
      signal: controller.signal,
      onLate: () => void load(),
    });
    if (res === "aborted") return;
    setConnectingId(null);
    await load();
    if (typeof res === "object") setSignInErrors((e) => ({ ...e, [key]: { code: res.error, ...(res.detail ? { detail: res.detail } : {}) } }));
  }

  async function disconnectOAuth(name: string) {
    await send(`/api/mcp-connectors/${encodeURIComponent(name)}/oauth`, "DELETE");
    await load();
  }

  async function probe(name: string) {
    const { body } = await send(`/api/mcp-connectors/${encodeURIComponent(name)}/probe`, "POST");
    setProbes((p) => ({ ...p, [name]: body.ok ? { ok: true, tools: (body.tools as string[]) ?? [] } : { ok: false, error: String(body.error ?? "") } }));
  }

  async function save() {
    if (!form || !view) return;
    const rows = form.rows.filter((r) => r.name.trim() !== "");
    const headers = Object.fromEntries(rows.filter((r) => !r.secret).map((r) => [r.name.trim(), r.value]));
    const secretHeaders = Object.fromEntries(rows.filter((r) => r.secret).map((r) => [r.name.trim(), r.value]));
    // Editing adds headers over the stored ones (the page never had their values, so it can't send them back).
    const payload =
      form.mode === "add" || rows.length > 0
        ? { url: form.url, headers, ...(Object.keys(secretHeaders).length > 0 ? { secretHeaders } : {}), ...(form.mode === "edit" ? { mergeHeaders: true } : {}), version: view.version }
        : { url: form.url, version: view.version };
    const { res, body } = await send(`/api/mcp-connectors/${encodeURIComponent(form.name.trim())}`, "PUT", payload);
    if (!res.ok) return setError(String(body.error ?? res.status));
    setForm(null);
    setError(null);
    await load();
  }

  async function toggle(s: ServerRow) {
    if (!view) return;
    await send(`/api/mcp-connectors/${encodeURIComponent(s.name)}`, "PUT", { url: s.url, enabled: !s.enabled, version: view.version });
    await load();
  }

  async function remove(s: ServerRow) {
    if (!view) return;
    await send(`/api/mcp-connectors/${encodeURIComponent(s.name)}?version=${view.version}`, "DELETE");
    await load();
  }

  async function saveKey() {
    if (!keyEdit) return;
    await send(`/api/mcp-connectors/credentials/${encodeURIComponent(keyEdit.name)}`, "PUT", { value: keyEdit.value });
    setKeyEdit(null);
    await load();
  }

  return (
    <div className="mt-8" data-connectors="">
      <h3 className="text-[15px] font-semibold fg">{t("tools.connectors.title")}</h3>
      <p className="mt-0.5 text-[12px] fg-muted">{t("tools.connectors.hint")}</p>
      <ul className="mt-3 space-y-2">
        {view.servers.map((s) => (
          <li key={s.name} className="rounded-lg border bd bg-elev px-4 py-3" data-connector={s.name}>
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-semibold fg">{s.name}</p>
                <p className="text-[12px] fg-muted">
                  {s.host} · {statusText(s)}
                </p>
              </div>
              {s.approved ? (
                <>
                  {s.status === "needs-auth" ? (
                    <button type="button" className="text-[12px] font-medium fg" onClick={() => void connectOAuth(s.name)}>
                      {t("tools.connectors.connect")}
                    </button>
                  ) : null}
                  {s.status === "connected" && s.oauth ? (
                    <button type="button" className="text-[12px] fg" onClick={() => void disconnectOAuth(s.name)}>
                      {t("tools.connectors.disconnect")}
                    </button>
                  ) : null}
                  <button type="button" className="text-[12px] fg" onClick={() => void probe(s.name)}>
                    {t("tools.connectors.probe")}
                  </button>
                  <button type="button" className="text-[12px] fg" onClick={() => setForm({ mode: "edit", name: s.name, url: s.url, rows: [] })}>
                    {t("tools.connectors.edit")}
                  </button>
                  <button type="button" role="switch" aria-checked={s.enabled} className="text-[12px] fg" onClick={() => void toggle(s)}>
                    {s.enabled ? t("tools.connectors.on") : t("tools.connectors.off")}
                  </button>
                </>
              ) : null}
              <button type="button" className="text-[12px] text-red-600" onClick={() => void remove(s)}>
                {t("tools.connectors.remove")}
              </button>
            </div>
            {probes[s.name] ? (
              <p className="mt-1 text-[12px] fg-muted">
                {probes[s.name]!.ok
                  ? t("tools.connectors.probeOk", { tools: (probes[s.name] as { tools: string[] }).tools.join(", ") })
                  : t("tools.connectors.probeFailed", { error: (probes[s.name] as { error: string }).error })}
              </p>
            ) : null}
            {signInErrors[s.name] ? (
              <div className="mt-1 text-[12px] text-red-600" role="alert" data-connector-sign-in-error="">
                <p>{tc(`mcpApproval.errors.${signInErrorKey(signInErrors[s.name]!.code)}`)}</p>
                {signInErrors[s.name]!.detail && showsDetail(signInErrors[s.name]!.code) ? <p className="fg-muted">{signInErrors[s.name]!.detail}</p> : null}
              </div>
            ) : null}
            {s.approval ? <McpApprovalCardView card={s.approval} /> : null}
          </li>
        ))}
      </ul>
      {form ? (
        <div className="mt-3 rounded-lg border bd bg-elev px-4 py-3" data-connector-form="">
          <label className="block text-[12px] fg-muted">
            {t("tools.connectors.name")}
            <input className="mt-1 block w-full rounded-md border bd bg-app px-2 py-1 fg" value={form.name} disabled={form.mode === "edit"} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="mt-2 block text-[12px] fg-muted">
            {t("tools.connectors.url")}
            <input className="mt-1 block w-full rounded-md border bd bg-app px-2 py-1 fg" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
          </label>
          <p className="mt-2 text-[12px] fg-muted">{t("tools.connectors.headers")}</p>
          {(form.rows.length > 0 ? form.rows : [EMPTY_ROW]).map((r, i) => {
            const set = (patch: Partial<HeaderRow>) => {
              const rows = form.rows.length > 0 ? [...form.rows] : [{ ...EMPTY_ROW }];
              rows[i] = { ...rows[i]!, ...patch };
              setForm({ ...form, rows });
            };
            return (
              <div key={i} className="mt-1 flex items-center gap-2">
                <input className="w-40 rounded-md border bd bg-app px-2 py-1 text-[12px] fg" value={r.name} onChange={(e) => set({ name: e.target.value })} />
                <input
                  type={r.secret ? "password" : "text"}
                  autoComplete="off"
                  className="min-w-0 flex-1 rounded-md border bd bg-app px-2 py-1 text-[12px] fg"
                  value={r.value}
                  onChange={(e) => set({ value: e.target.value })}
                />
                <label className="flex items-center gap-1 text-[12px] fg-muted">
                  <input type="checkbox" checked={r.secret} onChange={(e) => set({ secret: e.target.checked })} />
                  {t("tools.connectors.isKey")}
                </label>
              </div>
            );
          })}
          <button type="button" className="mt-1 text-[12px] fg-muted" onClick={() => setForm({ ...form, rows: [...(form.rows.length > 0 ? form.rows : [EMPTY_ROW]), { ...EMPTY_ROW }] })}>
            {t("tools.connectors.addHeader")}
          </button>
          {error ? <p className="mt-1 text-[12px] text-red-600">{error}</p> : null}
          <div className="mt-2 flex gap-2">
            <button type="button" className="rounded-md bg-[var(--accent)] px-3 py-1 text-[13px] font-medium text-white" onClick={() => void save()}>
              {t("tools.connectors.save")}
            </button>
            <button type="button" className="rounded-md border bd px-3 py-1 text-[13px] fg" onClick={() => setForm(null)}>
              {t("tools.connectors.cancel")}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="mt-3 rounded-md border bd px-3 py-1.5 text-[13px] fg" onClick={() => setForm({ mode: "add", name: "", url: "", rows: [] })}>
          {t("tools.connectors.add")}
        </button>
      )}
      {view.directory && view.directory.length > 0 ? (
        <div className="mt-6" data-connectors-directory="">
          <h4 className="text-[13.5px] font-semibold fg">{t("tools.connectors.popularTitle")}</h4>
          <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {view.directory.map((item) => {
              const err = signInErrors[`dir:${item.id}`];
              const busy = connectingId === item.id;
              return (
                <div key={item.id} className="flex flex-col justify-between rounded-lg border bd bg-elev px-4 py-3" data-directory-connector={item.id}>
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border bd bg-app fg">
                      <DirectoryIcon id={item.id} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-[13.5px] font-semibold fg">{item.name}</p>
                        <button
                          type="button"
                          disabled={busy}
                          className="shrink-0 rounded-md border bd px-2.5 py-1 text-[12px] font-medium fg hover:bg-hover disabled:opacity-50"
                          onClick={() => void connectDirectory(item)}
                        >
                          {t("tools.connectors.connect")}
                        </button>
                      </div>
                      <p className="mt-0.5 text-[12px] fg-muted">{t(`tools.connectors.directory.${item.id}.description`)}</p>
                      <p className="mt-1 text-[11px] fg-faint">{t("tools.connectors.connectorBy", { provider: item.provider })}</p>
                    </div>
                  </div>
                  {err ? (
                    <div className="mt-2 text-[12px] text-red-600" role="alert" data-directory-sign-in-error="">
                      <p>{tc(`mcpApproval.errors.${signInErrorKey(err.code)}`)}</p>
                      {err.detail && showsDetail(err.code) ? <p className="fg-muted">{err.detail}</p> : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      {view.credentials.length > 0 ? (
        <div className="mt-5">
          <p className="text-[13px] font-semibold fg">{t("tools.connectors.keys")}</p>
          <ul className="mt-1 space-y-1">
            {view.credentials.map((c) => (
              <li key={c.name} className="flex items-center gap-3 text-[12px]">
                <span className="font-mono fg">{c.name}</span>
                <span className="fg-muted">{t("tools.connectors.keySet", { date: c.updatedAt.slice(0, 10) })}</span>
                {keyEdit?.name === c.name ? (
                  <>
                    <input type="password" autoComplete="off" className="rounded-md border bd bg-app px-2 py-0.5 fg" value={keyEdit.value} onChange={(e) => setKeyEdit({ name: c.name, value: e.target.value })} />
                    <button type="button" className="fg" onClick={() => void saveKey()}>
                      {t("tools.connectors.save")}
                    </button>
                  </>
                ) : (
                  <button type="button" className="fg" onClick={() => setKeyEdit({ name: c.name, value: "" })}>
                    {t("tools.connectors.changeKey")}
                  </button>
                )}
                <button
                  type="button"
                  className="text-red-600"
                  onClick={() => void send(`/api/mcp-connectors/credentials/${encodeURIComponent(c.name)}`, "DELETE").then(() => load())}
                >
                  {t("tools.connectors.remove")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
