import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatHostProvider } from "@/components/workspace-v2/chat/chat-host";
import { SubagentCard } from "@/components/workspace-v2/chat/subagent-card";
import type { SubagentRunView } from "@/components/workspace-v2/chat/subagents-live";
import type { TeamLink, TeamRun, TeamState } from "./team";
import { TeamButton, useLocalTeam } from "./team-panel";
import { loadText, type DesktopText } from "./text";
import { createUsage, type Limits } from "./usage";

let root: Root;
let host: HTMLElement;
let text: DesktopText;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function fakeTeam(team: Partial<TeamState["team"]> = {}, ready = "ok", runs: readonly TeamRun[] = []) {
  const listeners = new Set<() => void>();
  let state: TeamState = { device: "d", team: { on: false, agents: [], folder: null, mode: "default", ...team } };
  const put = (next: Partial<TeamState["team"]>) => {
    state = { ...state, team: { ...state.team, ...next } };
    for (const l of listeners) l();
    return Promise.resolve(state);
  };
  return {
    read: vi.fn(async () => state), of: () => state, ready: () => ready, look: async () => {}, body: () => ({}),
    set: vi.fn((_: string, next: Partial<TeamState["team"]>) => put(next)),
    pickFolder: vi.fn(() => put({ folder: "C:\\Users\\ana\\Shop" })),
    subscribe: (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); },
    runs: () => runs, allow: vi.fn(async () => {}), decide: vi.fn(async () => {}), stop: vi.fn(async () => {}), stopAll: vi.fn(async () => {}),
  } satisfies TeamLink;
}
const LIMITS: Limits = { plan: "Pro", limits: [{ minutes: 300, of: null, used: 12, resets: null }, { minutes: 10_080, of: null, used: 40.4, resets: null }] };
const intl = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={text.lenMessages} timeZone="UTC">{node}</NextIntlClientProvider>;
async function panel(team: TeamLink, shared = false) {
  await act(async () => root.render(intl(<TeamButton team={team} project={{ id: "p1", shared }} usage={createUsage(async () => LIMITS)} words={text.own.team} />)));
  await act(async () => host.querySelector<HTMLElement>(".bar-btn")!.click());
  return host.querySelector<HTMLElement>('[role="dialog"]')!;
}
const press = (name: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === name)!.click());

const RUN: TeamRun = { id: "r1", project: "p1", agent: "gemini", description: "Read the texts", prompt: "Read all of them.\nThen say the tone.", state: "working", asked: [] };
const ASKED = { id: "a", title: "Delete b.txt", options: [{ id: "once", label: "Yes, once" }, { id: "no", label: "No" }] };

it("isn't turned on without a folder, and says how much is used and where things go", async () => {
  const team = fakeTeam();
  const dialog = await panel(team);
  const power = dialog.querySelector<HTMLButtonElement>('[role="switch"]')!;
  expect(power.disabled).toBe(true);
  expect(dialog.textContent).toContain("Pro · 40 % used");
  expect(dialog.textContent).toContain(text.own.team.privacy);
  expect(dialog.querySelector("[data-team-shared]")).toBeNull();
  await press("Choose");
  expect(dialog.textContent).toContain("Shop");
  expect(power.disabled).toBe(false);
  await act(async () => power.click());
  expect(team.set).toHaveBeenCalledWith("p1", { on: true, agents: ["gemini"], mode: "default" });
  expect(power.getAttribute("aria-checked")).toBe("true");
  // Nobody left in it: it is off.
  await act(async () => dialog.querySelector<HTMLElement>('input[type="checkbox"]')!.click());
  expect(team.set).toHaveBeenLastCalledWith("p1", { on: false, agents: [], mode: "default" });
});

it("in a shared project it says who else can read", async () => {
  expect((await panel(fakeTeam(), true)).querySelector("[data-team-shared]")!.textContent).toBe(text.own.team.shared);
});

it.each(["notInstalled", "signedOut", "paidApart"] as const)("says why Gemini can't be used: %s", async (why) => {
  const dialog = await panel(fakeTeam({ folder: "C:\\a" }, why));
  expect(dialog.textContent).toContain(text.own.team.why[why]);
});

it("what waits for the person can be answered from the bar too", async () => {
  const team = fakeTeam({ on: true, agents: ["gemini"], folder: "C:\\a" }, "ok", [{ ...RUN, state: "needsOk" }]);
  const dialog = await panel(team);
  expect(host.querySelector(".bar-btn")!.getAttribute("aria-label")).toContain("waiting for you");
  expect(dialog.querySelector("[data-team-needs-ok] pre")!.textContent).toBe(RUN.prompt);
});

it("everything at work can be stopped from the bar, and only then", async () => {
  expect((await panel(fakeTeam({ on: true, folder: "C:\\a" }, "ok", [{ ...RUN, project: "p2" }, { ...RUN, state: "sending" }]))).textContent).not.toContain("Stop all");
  const team = fakeTeam({ on: true, folder: "C:\\a" }, "ok", [RUN]);
  await act(async () => root.render(null));
  expect((await panel(team)).textContent).toContain("Read the texts");
  await press("Stop all");
  expect(team.stopAll).toHaveBeenCalledWith("p1");
});

const VIEW: SubagentRunView = { id: "r1", projectId: "p1", preset: "gemini", description: "Read the texts", status: "running", actions: [{ tool: "device_step", status: "done", summary: "Read a.txt" }], finalText: null, toolUses: 1, durationMs: null, local: true, prompt: RUN.prompt };
function Card({ team, view }: { team: TeamLink; view: SubagentRunView }) {
  const localTeam = useLocalTeam(team, PROJECT, text.own.team);
  return (
    <ChatHostProvider value={{ kind: "web", person: null, parts: { Notices: () => null, ToolCards: () => null, AssetPicker: (() => null) as never }, localTeam }}>
      <SubagentCard run={view} onStop={() => {}} />
    </ChatHostProvider>
  );
}
const PROJECT = { id: "p1", shared: false };
const card = (team: TeamLink, view = VIEW) => act(async () => root.render(intl(<Card team={team} view={view} />)));

it("its card has Gemini's name, its steps in its words and what Len asked", async () => {
  await card(fakeTeam());
  expect(host.querySelector("[data-subagent-preset]")!.textContent).toBe("Gemini");
  await act(async () => host.querySelector<HTMLElement>("[aria-expanded]")!.click());
  expect(host.textContent).toContain("Read a.txt");
  expect(host.textContent).not.toContain("device_step");
  expect(host.querySelector("details pre")!.textContent).toBe(RUN.prompt);
});

it("a permission asks in Gemini's name, and the answer goes back", async () => {
  const team = fakeTeam({}, "ok", [{ ...RUN, asked: [ASKED] }]);
  await card(team);
  expect(host.querySelector("[data-permission]")!.textContent).toContain("Gemini asks for your permission");
  await press("Yes, once");
  expect(team.decide).toHaveBeenCalledWith("r1", "a", "once");
});

it("a task that needs a yes shows all of it, and either answer is sent", async () => {
  const team = fakeTeam({}, "ok", [{ ...RUN, state: "needsOk" }]);
  await card(team);
  expect(host.querySelector("[data-team-needs-ok] pre")!.textContent).toBe(RUN.prompt);
  await press("Allow");
  expect(team.allow).toHaveBeenCalledWith("r1");
  await press("Don't allow");
  expect(team.stop).toHaveBeenCalledWith("r1");
});

it("one cut short is over: nothing to press", async () => {
  await card(fakeTeam(), { ...VIEW, status: "aborted" });
  expect(host.querySelectorAll("button")).toHaveLength(1);
  expect(host.querySelector("[data-subagent-status]")!.getAttribute("data-subagent-status")).toBe("aborted");
});
