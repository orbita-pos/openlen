"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import { useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { Card } from "@/components/auth/card";
import { OAuthButton } from "@/components/auth/oauth-button";
import { useInAppBrowser } from "@/components/auth/use-in-app-browser";
import {
  AuthButton,
  AuthCheckbox,
  AuthDivider,
  AuthInput,
  ErrorBanner,
  StrengthBar,
} from "@/components/auth/primitives";

// Reject offsite ?next= so a crafted URL can't bounce the user to another
// domain after sign-up.
function sanitizeNext(raw: string | null): string {
  // Home, not /new: the home's box is the only one (06/11).
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export function RegisterForm({
  oauth,
}: {
  oauth: { google: boolean };
}) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const router = useRouter();
  const inApp = useInAppBrowser();
  const searchParams = useSearchParams();
  const nextPath = sanitizeNext(searchParams.get("next"));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<"google" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exists, setExists] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setExists(false);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name: name || undefined }),
      });
      if (res.status === 409) {
        setExists(true);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? t("common.errors.requestFailed", { status: res.status }));
        setLoading(false);
        return;
      }
      const signInResult = await signIn("credentials", {
        email,
        password,
        redirect: false,
      });
      if (signInResult?.error) {
        setError(t("register.errors.createdSignInFailed"));
        setLoading(false);
        return;
      }
      router.push(nextPath);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.errors.generic"));
      setLoading(false);
    }
  };

  const onOAuth = async (provider: "google") => {
    setOauthLoading(provider);
    await signIn(provider, { callbackUrl: `/${locale}${nextPath}` });
  };

  return (
    <Card
      title={t("register.title")}
      subtitle={t("register.subtitle")}
    >
      {exists && (
        <ErrorBanner>
          {t("register.errors.exists")}{" "}
          <Link
            href={`/login?next=${encodeURIComponent(nextPath)}`}
            className="font-semibold underline underline-offset-2 hover:no-underline"
          >
            {t("register.signInInstead")}
          </Link>
        </ErrorBanner>
      )}
      {error && !exists && <ErrorBanner>{error}</ErrorBanner>}

      {inApp ? (
        <p className="text-[13px] leading-relaxed text-zinc-600 dark:text-zinc-400">{t("oauth.inAppBrowser")}</p>
      ) : (
        <>
          <div className="space-y-2.5">
            <OAuthButton
              provider="google"
              loading={oauthLoading === "google"}
              disabled={!oauth.google}
              disabledHint="Set GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET to enable"
              onClick={() => onOAuth("google")}
            />
          </div>

          <AuthDivider>{t("register.divider")}</AuthDivider>
        </>
      )}

      <form onSubmit={onSubmit} className="space-y-4">
        <AuthInput
          id="email"
          label={t("fields.email")}
          type="email"
          autoComplete="email"
          placeholder={t("fields.emailPlaceholder")}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />

        <div>
          <AuthInput
            id="password"
            label={t("fields.password")}
            type={showPw ? "text" : "password"}
            autoComplete="new-password"
            placeholder={t("fields.passwordMinPlaceholder")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
            rightSlot={
              <button
                type="button"
                onClick={() => setShowPw((s) => !s)}
                aria-label={showPw ? t("fields.hidePassword") : t("fields.showPassword")}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300 transition"
              >
                {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            }
          />
          <StrengthBar pw={password} />
        </div>

        <AuthInput
          id="name"
          label={t.rich("register.nameLabel", {
            optional: (chunks) => (
              <span className="text-zinc-500 dark:text-zinc-400 font-normal">{chunks}</span>
            ),
          })}
          autoComplete="name"
          placeholder={t("register.namePlaceholder")}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />

        <AuthCheckbox
          checked={agreed}
          onChange={setAgreed}
          label={
            <>
              {t.rich("register.agree", {
                terms: (chunks) => (
                  <Link
                    href="/terms"
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-zinc-900 dark:text-zinc-100 underline underline-offset-2 hover:no-underline"
                  >
                    {chunks}
                  </Link>
                ),
                privacy: (chunks) => (
                  <Link
                    href="/privacy"
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-zinc-900 dark:text-zinc-100 underline underline-offset-2 hover:no-underline"
                  >
                    {chunks}
                  </Link>
                ),
              })}{" "}
              <span className="text-zinc-500 dark:text-zinc-400 italic">
                {t("register.agplNote")}
              </span>
            </>
          }
        />

        <AuthButton
          type="submit"
          size="lg"
          loading={loading}
          disabled={!agreed || password.length < 8}
          className="shimmer w-full"
        >
          {loading ? t("register.submitting") : (
            <>
              {t("register.submit")} <ArrowRight size={15} />
            </>
          )}
        </AuthButton>
      </form>

      <div className="pt-2 text-center text-[13px] text-zinc-500 dark:text-zinc-400">
        {t("register.haveAccount")}{" "}
        <Link
          href={`/login?next=${encodeURIComponent(nextPath)}`}
          className="font-medium text-coral-700 dark:text-coral-400 hover:underline"
        >
          {t("register.signIn")}
        </Link>
      </div>
    </Card>
  );
}
