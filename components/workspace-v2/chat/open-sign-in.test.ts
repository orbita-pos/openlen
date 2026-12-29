// Opening the OAuth popup on a tap (spec local 2026-11-17-oauth-de-conectores-mcp, §10.5): `window.open` runs
// synchronously before any `await`, then `approve?.()`, then `start`, and the popup navigates to the provider's URL and
// waits for the way back — a `BroadcastChannel` (the provider's pages may have cut the opener off) or a `postMessage` —,
// or for the window to close (a close seen late), in which case the server's own state says whether it connected.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EARLY_CLOSE_MS, openSignIn, SIGN_IN_WAIT_MS, SignInError } from "./open-sign-in";

interface FakePopup {
  closed: boolean;
  opener: unknown;
  location: { href: string };
  close: () => void;
}

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth?state=s1";
const CHANNEL = "openlen:mcp-oauth";

let popup: FakePopup;
let navigations: { url: string; opener: unknown }[];
const openMock = vi.fn();
const fetchMock = vi.fn();

/** A same-origin channel by name, delivering at once to every other open instance (what the browser does, minus the
 *  asynchrony). */
class FakeChannel {
  static all: FakeChannel[] = [];
  private listeners = new Set<(e: { data: unknown }) => void>();
  closed = false;
  constructor(readonly name: string) {
    FakeChannel.all.push(this);
  }
  postMessage(data: unknown) {
    for (const c of FakeChannel.all) if (c !== this && c.name === this.name && !c.closed) for (const l of c.listeners) l({ data });
  }
  addEventListener(type: string, l: (e: { data: unknown }) => void) {
    if (type === "message") this.listeners.add(l);
  }
  removeEventListener(type: string, l: (e: { data: unknown }) => void) {
    if (type === "message") this.listeners.delete(l);
  }
  close() {
    this.closed = true;
  }
}

beforeEach(() => {
  navigations = [];
  let href = "about:blank";
  const p: FakePopup = {
    closed: false,
    opener: window,
    location: {
      get href() {
        return href;
      },
      set href(v: string) {
        href = v;
        navigations.push({ url: v, opener: p.opener });
      },
    },
    close() {
      this.closed = true;
    },
  };
  popup = p;
  openMock.mockReset().mockReturnValue(popup);
  fetchMock.mockReset();
  FakeChannel.all = [];
  vi.stubGlobal("open", openMock);
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  window.open = openMock as unknown as typeof window.open;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const message = (data: unknown, origin = window.location.origin) => window.dispatchEvent(new MessageEvent("message", { origin, data }));
const comeBack = (data: unknown) => {
  const page = new FakeChannel(CHANNEL);
  page.postMessage(data);
  page.close();
};
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const servers = (...rows: { name: string; status: string }[]) => new Response(JSON.stringify({ available: true, servers: rows }));

describe("openSignIn", () => {
  it("🔴 opens the window synchronously before awaiting approve or start", async () => {
    let releaseStart!: (url: string) => void;
    const startPromise = new Promise<string>((r) => {
      releaseStart = r;
    });
    const run = openSignIn("cal", { start: () => startPromise });
    // Before `start` even resolves, `window.open` has already been called.
    expect(openMock).toHaveBeenCalledTimes(1);
    expect(openMock).toHaveBeenCalledWith("about:blank", "openlen-mcp-oauth", "popup,width=520,height=680");
    expect(popup.location.href).toBe("about:blank");

    releaseStart(AUTH_URL);
    await settle();
    expect(popup.location.href).toBe(AUTH_URL);

    message({ type: CHANNEL, server: "cal", ok: true });
    expect(await run).toBe("connected");
    expect(popup.closed).toBe(true);
  });

  it("🔴 cuts the window off from this tab before it goes to the provider (reverse tabnabbing)", async () => {
    const run = openSignIn("cal", { start: async () => AUTH_URL });
    await settle();
    expect(navigations).toEqual([{ url: AUTH_URL, opener: null }]);
    message({ type: CHANNEL, server: "cal", ok: true });
    await run;
  });

  it("start fails closes the window and returns the error", async () => {
    const result = await openSignIn("cal", {
      start: async () => {
        throw new Error("no_client");
      },
    });
    expect(result).toEqual({ error: "no_client" });
    expect(popup.closed).toBe(true);
  });

  it("a start that fails with a code and a detail returns both, apart", async () => {
    const result = await openSignIn("cal", {
      start: async () => {
        throw new SignInError("no_client", "set oauth.clientId in mcp.json");
      },
    });
    expect(result).toEqual({ error: "no_client", detail: "set oauth.clientId in mcp.json" });
    expect(popup.closed).toBe(true);
  });

  it("runs approve before start when provided, and closes if approve returns false", async () => {
    const order: string[] = [];
    const closedResult = await openSignIn("cal", {
      approve: async () => {
        order.push("approve");
        return false;
      },
      start: async () => {
        order.push("start");
        return AUTH_URL;
      },
    });
    expect(closedResult).toBe("closed");
    expect(order).toEqual(["approve"]);
    expect(popup.closed).toBe(true);
  });

  it("🔴 a blocked window (nothing opened) is an error and starts nothing", async () => {
    openMock.mockReturnValue(null);
    const start = vi.fn();
    const approve = vi.fn();
    expect(await openSignIn("cal", { start, approve })).toEqual({ error: "popup_blocked" });
    expect(start).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
  });

  describe("🔴 where it goes", () => {
    it("refuses an address that isn't https: closes the window, never navigates it", async () => {
      for (const url of ["http://accounts.google.com/auth", "javascript:alert(1)", "data:text/html,x", "about:blank", "//evil.example/x", "not a url", ""]) {
        popup.closed = false;
        navigations.length = 0;
        expect(await openSignIn("cal", { start: async () => url }), url).toEqual({ error: "sign_in_url_refused" });
        expect(popup.closed, url).toBe(true);
        expect(navigations, url).toEqual([]);
      }
    });

    it("takes the address of the object the directory route answers with", async () => {
      const run = openSignIn("google-calendar", { start: async () => ({ authorizationUrl: AUTH_URL, server: "google-calendar-2" }) });
      await settle();
      expect(popup.location.href).toBe(AUTH_URL);
      message({ type: CHANNEL, server: "google-calendar-2", ok: true });
      expect(await run).toBe("connected");
    });
  });

  describe("🔴 the way back through the page's message", () => {
    // A started sign-in, ready to hear the way back. (The promise is returned inside an object so awaiting this doesn't
    // wait for the sign-in itself.)
    const sign = async (server = "cal") => {
      popup.closed = false;
      const run = openSignIn(server, { start: async () => AUTH_URL });
      await settle();
      return { run };
    };

    it("ignores a message from another origin, another type, or another server, and keeps waiting", async () => {
      const run = openSignIn("cal", { start: async () => AUTH_URL });
      await settle();
      let done = false;
      void run.then(() => (done = true));
      message({ type: CHANNEL, server: "cal", ok: true }, "https://evil.example");
      message({ type: "something-else", server: "cal", ok: true });
      message({ server: "cal", ok: true });
      message("openlen:mcp-oauth");
      message(null);
      message({ type: CHANNEL, server: "other", ok: true });
      message({ type: CHANNEL, server: null, ok: true });
      await settle();
      expect(done).toBe(false);
      expect(popup.closed).toBe(false);
      message({ type: CHANNEL, server: "cal", ok: true });
      expect(await run).toBe("connected");
    });

    it("matches the server name `start` returned, not only the card's", async () => {
      const run = openSignIn("google-calendar", { start: async () => ({ authorizationUrl: AUTH_URL, server: "google-calendar-2" }) });
      await settle();
      message({ type: CHANNEL, server: "google-calendar", ok: true });
      let done = false;
      void run.then(() => (done = true));
      await settle();
      expect(done).toBe(false);
      message({ type: CHANNEL, server: "google-calendar-2", ok: true });
      expect(await run).toBe("connected");
    });

    it("the person said no: closed", async () => {
      const { run } = await sign();
      message({ type: CHANNEL, server: "cal", ok: false, reason: "denied" });
      expect(await run).toBe("closed");
      expect(popup.closed).toBe(true);
    });

    it("a failure carries its reason, and a reason that isn't a plain code is just «failed»", async () => {
      let { run } = await sign();
      message({ type: CHANNEL, server: "cal", ok: false, reason: "exchange_failed" });
      expect(await run).toEqual({ error: "exchange_failed" });
      ({ run } = await sign());
      message({ type: CHANNEL, server: null, ok: false, reason: "unknown" });
      expect(await run).toEqual({ error: "unknown" });
      ({ run } = await sign());
      message({ type: CHANNEL, server: "cal", ok: false, reason: "<b>no</b>" });
      expect(await run).toEqual({ error: "failed" });
      ({ run } = await sign());
      message({ type: CHANNEL, server: "cal", ok: false });
      expect(await run).toEqual({ error: "failed" });
    });

    it("a success must name the server it was for", async () => {
      const { run } = await sign();
      let done = false;
      void run.then(() => (done = true));
      message({ type: CHANNEL, ok: true });
      await settle();
      expect(done).toBe(false);
      message({ type: CHANNEL, server: "cal", ok: true });
      expect(await run).toBe("connected");
    });
  });

  describe("🔴 the way back through the broadcast channel", () => {
    it("finishes on the callback page's broadcast, closing the window and the channel", async () => {
      const run = openSignIn("cal", { start: async () => AUTH_URL });
      await settle();
      comeBack({ type: CHANNEL, server: "cal", ok: true });
      expect(await run).toBe("connected");
      expect(popup.closed).toBe(true);
      expect(FakeChannel.all.filter((c) => c.name === CHANNEL && c.closed).length).toBeGreaterThanOrEqual(1);
    });

    it("applies the same rules to it: wrong type, wrong server and a denial", async () => {
      let run = openSignIn("cal", { start: async () => AUTH_URL });
      await settle();
      let done = false;
      void run.then(() => (done = true));
      comeBack({ type: "x", server: "cal", ok: true });
      comeBack({ type: CHANNEL, server: "other", ok: true });
      await settle();
      expect(done).toBe(false);
      comeBack({ type: CHANNEL, server: "cal", ok: false, reason: "denied" });
      expect(await run).toBe("closed");

      popup.closed = false;
      run = openSignIn("cal", { start: async () => AUTH_URL });
      await settle();
      comeBack({ type: CHANNEL, server: "cal", ok: false, reason: "issuer_changed" });
      expect(await run).toEqual({ error: "issuer_changed" });
    });

    it("works with no BroadcastChannel in the browser (the message still does)", async () => {
      vi.stubGlobal("BroadcastChannel", undefined);
      const run = openSignIn("cal", { start: async () => AUTH_URL });
      await settle();
      message({ type: CHANNEL, server: "cal", ok: true });
      expect(await run).toBe("connected");
    });
  });

  // Final review, F3 (spec §10.2): the host the card named goes to the start, and a moved sign-in page comes back with its
  // new host — a hostname, or nothing.
  describe("🔴 a sign-in page that moved", () => {
    it("the default start sends the card's host (null included); with no host given it sends no body", async () => {
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ authorizationUrl: AUTH_URL })));
      for (const issuerHost of ["accounts.google.com", null] as const) {
        popup.closed = false;
        void openSignIn("cal", { issuerHost });
        await settle();
      }
      popup.closed = false;
      void openSignIn("cal");
      await settle();
      const inits = fetchMock.mock.calls.map((c) => c[1] as RequestInit);
      expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/mcp-connectors/cal/oauth", "/api/mcp-connectors/cal/oauth", "/api/mcp-connectors/cal/oauth"]);
      expect(inits.map((i) => (i.body === undefined ? undefined : JSON.parse(String(i.body))))).toEqual([{ issuerHost: "accounts.google.com" }, { issuerHost: null }, undefined]);
    });

    it("a start's issuer_changed carries the new host; anything that isn't a hostname is dropped", async () => {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "issuer_changed", issuerHost: "login.example.org" }), { status: 409 }));
      expect(await openSignIn("cal", { issuerHost: "accounts.google.com" })).toEqual({ error: "issuer_changed", issuerHost: "login.example.org" });
      popup.closed = false;
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "issuer_changed", issuerHost: "<b>x</b> y" }), { status: 409 }));
      expect(await openSignIn("cal", { issuerHost: "accounts.google.com" })).toEqual({ error: "issuer_changed" });
    });

    it("the way back's issuer_changed carries the new host, and only that reason does", async () => {
      let run = openSignIn("cal", { start: async () => AUTH_URL });
      await settle();
      comeBack({ type: CHANNEL, server: "cal", ok: false, reason: "issuer_changed", issuerHost: "login.example.org" });
      expect(await run).toEqual({ error: "issuer_changed", issuerHost: "login.example.org" });
      popup.closed = false;
      run = openSignIn("cal", { start: async () => AUTH_URL });
      await settle();
      comeBack({ type: CHANNEL, server: "cal", ok: false, reason: "exchange_failed", issuerHost: "login.example.org" });
      expect(await run).toEqual({ error: "exchange_failed" });
    });
  });

  // Final review, M2: a provider's Cross-Origin-Opener-Policy makes `popup.closed` read true right after the window leaves
  // for the provider, while the person is still signing in. So the window's `closed` decides nothing: the sign-in keeps
  // listening for as long as it lives (ten minutes), and asks OpenLen every five seconds whether the server connected.
  describe("🔴 with no word from the way back", () => {
    const at = async (ms: number) => vi.advanceTimersByTimeAsync(ms);

    it("a window that reads as closed at once (COOP) keeps listening: a message minutes later still connects", async () => {
      vi.useFakeTimers();
      fetchMock.mockResolvedValue(servers({ name: "cal", status: "needs-auth" }));
      const run = openSignIn("cal", { start: async () => AUTH_URL });
      await at(0);
      popup.closed = true;
      let done = false;
      void run.then(() => (done = true));
      await at(3 * 60 * 1000);
      expect(done).toBe(false);
      comeBack({ type: CHANNEL, server: "cal", ok: true });
      expect(await run).toBe("connected");
    });

    it("asks OpenLen every five seconds, not before, and says «connected» when the server is (the way back was cut)", async () => {
      vi.useFakeTimers();
      fetchMock.mockResolvedValue(servers({ name: "cal", status: "needs-auth" }));
      const run = openSignIn("cal", { start: async () => AUTH_URL });
      await at(0);
      popup.closed = true;
      await at(4_000);
      expect(fetchMock).not.toHaveBeenCalled();
      await at(1_500);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith("/api/mcp-connectors");
      await at(5_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      fetchMock.mockResolvedValue(servers({ name: "other", status: "failed" }, { name: "cal", status: "connected" }));
      await at(5_000);
      expect(await run).toBe("connected");
    });

    it("looks for the name `start` returned", async () => {
      vi.useFakeTimers();
      fetchMock.mockResolvedValue(servers({ name: "google-calendar", status: "needs-auth" }, { name: "google-calendar-2", status: "connected" }));
      const run = openSignIn("google-calendar", { start: async () => ({ authorizationUrl: AUTH_URL, server: "google-calendar-2" }) });
      await at(0);
      await at(5_500);
      expect(await run).toBe("connected");
    });

    it("says «closed» only when the ten minutes are up with no word and no connection, whatever the answers were", async () => {
      vi.useFakeTimers();
      let n = 0;
      fetchMock.mockImplementation(async () => {
        n++;
        if (n % 3 === 0) throw new Error("offline");
        return n % 3 === 1 ? servers({ name: "cal", status: "needs-auth" }) : new Response("nope", { status: 500 });
      });
      const run = openSignIn("cal", { start: async () => AUTH_URL });
      await at(0);
      popup.closed = true;
      let done = false;
      void run.then(() => (done = true));
      await at(SIGN_IN_WAIT_MS - 2_000);
      expect(done).toBe(false);
      await at(3_000);
      expect(await run).toBe("closed");
    });

    it("a message that arrives while it asks still wins", async () => {
      vi.useFakeTimers();
      let answer!: (r: Response) => void;
      fetchMock.mockReturnValue(new Promise<Response>((r) => (answer = r)));
      const run = openSignIn("cal", { start: async () => AUTH_URL });
      await at(0);
      popup.closed = true;
      await at(5_500);
      comeBack({ type: CHANNEL, server: "cal", ok: false, reason: "exchange_failed" });
      expect(await run).toEqual({ error: "exchange_failed" });
      answer(servers({ name: "cal", status: "connected" }));
      await at(0);
    });
  });

  // R2 (final review, residual): the window's `closed` is read by WHEN it is first seen. Right after the window left for the
  // provider it is the provider's COOP (keep waiting, M2); later it is the person closing the window — one refetch says
  // whether the server connected, and if not the card gets its button back at once instead of ten minutes later. A new tap
  // (the window is one named window) and the card going away stop the wait before it, and leave no timer, listener or
  // channel behind.
  describe("🔴 a window the person closes", () => {
    const at = async (ms: number) => vi.advanceTimersByTimeAsync(ms);
    const begin = async (opts: Parameters<typeof openSignIn>[1] = {}) => {
      vi.useFakeTimers();
      fetchMock.mockResolvedValue(servers({ name: "cal", status: "needs-auth" }));
      const run = openSignIn("cal", { start: async () => AUTH_URL, ...opts });
      await at(0);
      return { run };
    };
    const channelsOpen = () => FakeChannel.all.filter((c) => c.name === CHANNEL && !c.closed);

    it("a close seen within 1.5 s of leaving for the provider (COOP) keeps waiting: no refetch before the five-second beat", async () => {
      expect(EARLY_CLOSE_MS).toBe(1_500);
      const { run } = await begin();
      await at(1_000);
      popup.closed = true;
      let done = false;
      void run.then(() => (done = true));
      await at(3_000);
      expect(done).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
      comeBack({ type: CHANNEL, server: "cal", ok: true });
      expect(await run).toBe("connected");
      expect(vi.getTimerCount()).toBe(0);
    });

    it("a close seen later is a real one: ONE refetch, and the server isn't connected → «closed» at once, with nothing polling afterwards", async () => {
      const { run } = await begin();
      await at(3_000);
      popup.closed = true;
      await at(300);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith("/api/mcp-connectors");
      expect(await run).toBe("closed");
      await at(60_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("a real close, but the server is connected (the way back was cut): «connected»", async () => {
      const { run } = await begin();
      fetchMock.mockResolvedValue(servers({ name: "cal", status: "connected" }));
      await at(3_000);
      popup.closed = true;
      await at(300);
      expect(await run).toBe("connected");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(channelsOpen()).toEqual([]);
    });

    it("a refetch that fails or says nothing about the server is «not connected»: the person gets the button back", async () => {
      const { run } = await begin();
      fetchMock.mockRejectedValue(new Error("offline"));
      await at(3_000);
      popup.closed = true;
      await at(300);
      expect(await run).toBe("closed");
    });

    it("🔴 after a real close it still hears a late success until the ten minutes are up (the card hears of it through onLate)", async () => {
      const onLate = vi.fn();
      const { run } = await begin({ onLate });
      await at(3_000);
      popup.closed = true;
      await at(300);
      expect(await run).toBe("closed");
      await at(30_000);
      comeBack({ type: CHANNEL, server: "cal", ok: false, reason: "exchange_failed" });
      expect(onLate).not.toHaveBeenCalled();
      comeBack({ type: CHANNEL, server: "cal", ok: true });
      expect(onLate).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(channelsOpen()).toEqual([]);
    });

    it("…and with no late word it lets go of everything when the ten minutes are up", async () => {
      const onLate = vi.fn();
      const { run } = await begin({ onLate });
      await at(3_000);
      popup.closed = true;
      await at(300);
      expect(await run).toBe("closed");
      await at(SIGN_IN_WAIT_MS);
      expect(vi.getTimerCount()).toBe(0);
      expect(channelsOpen()).toEqual([]);
      comeBack({ type: CHANNEL, server: "cal", ok: true });
      expect(onLate).not.toHaveBeenCalled();
    });

    it("🔴 a new tap aborts the wait before it: the first says «aborted», the second is the one that hears, nothing of the first is left", async () => {
      const onLate = vi.fn();
      const { run: first } = await begin({ onLate });
      const second = openSignIn("cal", { start: async () => AUTH_URL });
      await at(0);
      expect(await first).toBe("aborted");
      expect(channelsOpen()).toHaveLength(1);
      comeBack({ type: CHANNEL, server: "cal", ok: true });
      expect(await second).toBe("connected");
      expect(onLate).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      expect(channelsOpen()).toEqual([]);
    });

    it("a new tap aborts even a wait that already gave its «closed» and kept listening for a late success", async () => {
      const onLate = vi.fn();
      const { run: first } = await begin({ onLate });
      await at(3_000);
      popup.closed = true;
      await at(300);
      expect(await first).toBe("closed");
      popup.closed = false;
      const second = openSignIn("cal", { start: async () => AUTH_URL });
      await at(0);
      comeBack({ type: CHANNEL, server: "cal", ok: true });
      expect(await second).toBe("connected");
      expect(onLate).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("🔴 a new tap while the first is still starting: the first never takes the shared window to its provider page", async () => {
      vi.useFakeTimers();
      const SECOND_URL = "https://accounts.google.com/o/oauth2/v2/auth?state=second";
      let releaseSlow!: (url: string) => void;
      const slow = new Promise<string>((r) => (releaseSlow = r));
      const first = openSignIn("cal", { start: () => slow });
      const second = openSignIn("cal", { start: async () => SECOND_URL });
      await at(0);
      expect(navigations.map((n) => n.url)).toEqual([SECOND_URL]);
      releaseSlow(AUTH_URL);
      await at(0);
      expect(await first).toBe("aborted");
      expect(navigations.map((n) => n.url)).toEqual([SECOND_URL]);
      expect(popup.closed).toBe(false);
      comeBack({ type: CHANNEL, server: "cal", ok: true });
      expect(await second).toBe("connected");
    });

    it("🔴 the card going away (its signal) clears the interval, the listeners and the channel — and leaves the window to the person", async () => {
      const removed = vi.spyOn(window, "removeEventListener");
      const controller = new AbortController();
      const onLate = vi.fn();
      const { run } = await begin({ signal: controller.signal, onLate });
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      expect(channelsOpen()).toHaveLength(1);
      controller.abort();
      expect(await run).toBe("aborted");
      expect(vi.getTimerCount()).toBe(0);
      expect(channelsOpen()).toEqual([]);
      expect(removed).toHaveBeenCalledWith("message", expect.any(Function));
      expect(popup.closed).toBe(false);
      // Nothing is listening any more: no fetch on the beat, no reaction to the way back.
      await at(60_000);
      expect(fetchMock).not.toHaveBeenCalled();
      message({ type: CHANNEL, server: "cal", ok: true });
      expect(onLate).not.toHaveBeenCalled();
    });

    it("a card that goes away while a refetch is in flight is never answered by it", async () => {
      const controller = new AbortController();
      let answer!: (r: Response) => void;
      const { run } = await begin({ signal: controller.signal });
      fetchMock.mockReturnValue(new Promise<Response>((r) => (answer = r)));
      await at(3_000);
      popup.closed = true;
      await at(300);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      controller.abort();
      expect(await run).toBe("aborted");
      answer(servers({ name: "cal", status: "connected" }));
      await at(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("a signal that is already aborted, or aborts while the start is in flight, ends with «aborted» and a blank window closed", async () => {
      vi.useFakeTimers();
      const done = new AbortController();
      done.abort();
      expect(await openSignIn("cal", { start: async () => AUTH_URL, signal: done.signal })).toBe("aborted");
      expect(navigations).toEqual([]);
      expect(popup.closed).toBe(true);

      popup.closed = false;
      const controller = new AbortController();
      let release!: (url: string) => void;
      const run = openSignIn("cal", { start: () => new Promise<string>((r) => (release = r)), signal: controller.signal });
      await at(0);
      controller.abort();
      release(AUTH_URL);
      expect(await run).toBe("aborted");
      expect(navigations).toEqual([]);
      expect(popup.closed).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

// Len Desktop has no window of its own: the person's browser signs in and nothing there can speak to the app.
describe("signing in outside", () => {
  const answers = (connected: () => boolean) =>
    fetchMock.mockImplementation(async (url: string) =>
      Response.json(url.endsWith("/oauth") ? { authorizationUrl: AUTH_URL } : { servers: [{ name: "cal", status: connected() ? "connected" : "needs-auth" }] }),
    );
  const back = () => window.dispatchEvent(new Event("focus"));
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("opens the browser, never a window, and is connected as soon as the person is back", async () => {
    let connected = false;
    answers(() => connected);
    const openOutside = vi.fn();
    const signIn = openSignIn("cal", { openOutside });
    await vi.advanceTimersByTimeAsync(EARLY_CLOSE_MS + 500);
    expect(openMock).not.toHaveBeenCalled();
    expect(openOutside.mock.calls).toEqual([[AUTH_URL]]);
    connected = true;
    back();
    await vi.advanceTimersByTimeAsync(300);
    expect(await signIn).toBe("connected");
    const asked = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock.mock.calls.length).toBe(asked);
  });

  it("back without finishing gives the button again, and finishing later is still told, once", async () => {
    let connected = false;
    answers(() => connected);
    const onLate = vi.fn();
    const signIn = openSignIn("cal", { openOutside: vi.fn(), onLate });
    await vi.advanceTimersByTimeAsync(100);
    // The browser taking the front moves the focus around: nobody is back yet.
    back();
    await vi.advanceTimersByTimeAsync(EARLY_CLOSE_MS);
    back();
    await vi.advanceTimersByTimeAsync(300);
    expect(await signIn).toBe("closed");
    const asked = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(asked + 1);
    connected = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(onLate).toHaveBeenCalledOnce();
  });

  it("🔴 never sends the person to an address that isn't https", async () => {
    fetchMock.mockResolvedValue(Response.json({ authorizationUrl: "file:///c:/x" }));
    const openOutside = vi.fn();
    expect(await openSignIn("cal", { openOutside })).toEqual({ error: "sign_in_url_refused" });
    expect(openOutside).not.toHaveBeenCalled();
  });

  it("gives up after ten minutes", async () => {
    answers(() => false);
    const signIn = openSignIn("cal", { openOutside: vi.fn() });
    await vi.advanceTimersByTimeAsync(SIGN_IN_WAIT_MS + 1_000);
    expect(await signIn).toBe("closed");
    const asked = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock.mock.calls.length).toBe(asked);
  });
});
