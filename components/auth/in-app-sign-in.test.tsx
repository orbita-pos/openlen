// @vitest-environment jsdom
//
// Signing up from a link opened inside TikTok or Instagram: Google refuses to sign in there, so its button isn't offered.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";

import messages from "@/messages/es/auth.json";
import { RegisterForm } from "@/app/[locale]/(auth)/register/register-form";
import { LoginForm } from "@/app/[locale]/(auth)/login/login-form";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams({ next: "/new?brief=hola" }) }));
vi.mock("next-auth/react", () => ({ signIn: async () => ({}) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.0.0 Mobile Safari/537.36";

function render(form: React.ReactNode, userAgent: string): HTMLElement {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() =>
    root.render(
      <NextIntlClientProvider locale="es" messages={{ auth: messages }}>
        {form}
      </NextIntlClientProvider>,
    ),
  );
  return host;
}

const FORMS = {
  register: <RegisterForm oauth={{ google: true }} />,
  login: <LoginForm next="/new?brief=hola" initialError={null} oauth={{ google: true }} />,
};

describe.each(Object.entries(FORMS))("%s", (name, form) => {
  it.each([
    ["TikTok", `${IPHONE} Mobile/22A musical_ly_38.0.0 JsSdk/2.0 BytedanceWebview/d8a21c6`],
    ["TikTok on Android", `${ANDROID} trill_380003 ByteLocale/es`],
    ["Instagram", `${IPHONE} Mobile/22A Instagram 350.0.0`],
    ["Facebook", `${IPHONE} Mobile/22A [FBAN/FBIOS;FBAV/480.0]`],
    ["LinkedIn", `${IPHONE} Mobile/22A [LinkedInApp]/9.30`],
  ])("inside %s: the email form, no Google", (_app, userAgent) => {
    const host = render(form, userAgent);
    expect(host.textContent).toContain(messages.oauth.inAppBrowser);
    expect(host.textContent).not.toContain("Continuar con Google");
    expect(host.querySelector("input[type=email]")).not.toBeNull();
  });

  it.each([
    ["Safari", `${IPHONE} Version/18.0 Mobile/15E148 Safari/604.1`],
    ["Chrome on Android", ANDROID],
  ])("in %s: Google, as always", (_browser, userAgent) => {
    const host = render(form, userAgent);
    expect(host.textContent).toContain("Continuar con Google");
    expect(host.textContent).not.toContain(messages.oauth.inAppBrowser);
  });

  it("the link to the other form keeps what they asked for", () => {
    const host = render(form, ANDROID);
    const other = name === "register" ? "/login" : "/register";
    expect([...host.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toContain(`${other}?next=${encodeURIComponent("/new?brief=hola")}`);
  });
});
