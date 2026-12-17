"use client";

// SUPERFICIE MÍNIMA — calm, architectural app-birth surface while an app is
// being prepared. Zero duplicate chat tracking: the chat is already the single
// source of truth for Len's steps, files, and commands. The canvas stays quiet,
// showing only the project name, subtle Leica-style corner crosshairs, a faint
// architectural dot grid, and OpenLen's minimal optical aperture.

import { useTranslations } from "next-intl";
import { Chivo_Mono } from "next/font/google";

import type { AppBirthWorkshopProps } from "@/components/workspace-v2/app-birth-workshop";

const noteFont = Chivo_Mono({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500"],
  display: "swap",
  preload: false,
  variable: "--ab-note",
});

export function AppBirthMinimalGrid({ view, finished, appName }: AppBirthWorkshopProps) {
  const t = useTranslations("wsChrome.appBirth");
  const waiting = !finished && view.waiting;
  const active = !finished && !waiting;

  return (
    <div
      className={`ab-mg-root${active ? " is-active" : ""}${finished ? " is-done" : ""} ${noteFont.variable}`}
      data-testid="app-birth-minimal-grid"
    >
      {/* Subtle architectural dot grid */}
      <div className="mg-grid" aria-hidden="true" />

      {/* Four Leica-style corner registration crosshairs */}
      <span className="mg-cross mg-tl" aria-hidden="true">+</span>
      <span className="mg-cross mg-tr" aria-hidden="true">+</span>
      <span className="mg-cross mg-bl" aria-hidden="true">+</span>
      <span className="mg-cross mg-br" aria-hidden="true">+</span>

      {/* Quiet corner metadata */}
      <div className="mg-top-left" title={appName}>
        {appName}
      </div>
      <div className="mg-top-right" aria-live="polite">
        {finished ? t("block.finished") : waiting ? t("waitingWho") : "OpenLen"}
      </div>

      {/* Center: pure optical aperture breathing silently */}
      <div className="mg-aperture" aria-hidden="true">
        <span className="mg-ring-outer" />
        <span className="mg-ring-inner" />
        <span className="mg-center-dot" />
      </div>

      <style jsx global>{`
        .ab-mg-root {
          --m-paper: var(--bg-preview);
          --m-ink: var(--fg);
          --m-muted: var(--fg-muted);
          --m-dot: color-mix(in oklch, var(--fg) 13%, transparent);
          --m-line: color-mix(in oklch, var(--fg) 16%, transparent);
          position: absolute;
          inset: 0;
          display: grid;
          place-items: center;
          background: var(--m-paper);
          color: var(--m-ink);
          font-family: var(--ab-note), ui-monospace, Menlo, Consolas, monospace;
          overflow: hidden;
        }
        /* With a theme on, this wait wears the theme: it is OpenLen's own screen while nothing of the app exists
           yet, not the client's page, so the rule that keeps --bg-preview untouched doesn't apply to it. Its paper
           is the theme's glass tint (the colour of the panels beside it), over the canvas's opaque base like the
           other canvas surfaces (tokens.css), so the app shell under it never shows through. Seen by Jesús on
           18/12: black under a blue theme. */
        :is(.workspace-v2[data-theme-layer], html[data-theme-prepaint] .workspace-v2) .ab-mg-root {
          --m-paper: var(--glass-tint, var(--bg));
          background-color: var(--bg-preview-base);
          background-image: linear-gradient(var(--m-paper), var(--m-paper));
        }
        .ab-mg-root .mg-grid {
          position: absolute;
          inset: 28px;
          background-image: radial-gradient(circle, var(--m-dot) 1px, transparent 1px);
          background-size: 28px 28px;
          mask-image: radial-gradient(circle at center, rgba(0, 0, 0, 0.85) 20%, transparent 78%);
          pointer-events: none;
        }
        .ab-mg-root .mg-cross {
          position: absolute;
          font-size: 13px;
          line-height: 1;
          color: var(--m-muted);
          opacity: 0.45;
          user-select: none;
        }
        .ab-mg-root .mg-tl { top: 20px; left: 22px; }
        .ab-mg-root .mg-tr { top: 20px; right: 22px; }
        .ab-mg-root .mg-bl { bottom: 20px; left: 22px; }
        .ab-mg-root .mg-br { bottom: 20px; right: 22px; }
        .ab-mg-root .mg-top-left,
        .ab-mg-root .mg-top-right {
          position: absolute;
          top: 21px;
          font-size: 11.5px;
          color: var(--m-muted);
          letter-spacing: 0.01em;
        }
        .ab-mg-root .mg-top-left {
          left: 44px;
          color: var(--m-ink);
          max-width: 34ch;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .ab-mg-root .mg-top-right {
          right: 44px;
        }
        .ab-mg-root .mg-aperture {
          position: relative;
          width: 76px;
          height: 76px;
          display: grid;
          place-items: center;
        }
        .ab-mg-root .mg-ring-outer {
          position: absolute;
          inset: 0;
          border-radius: 999px;
          border: 1px solid var(--m-line);
          transition: transform 0.6s ease, border-color 0.4s ease;
        }
        .ab-mg-root.is-active .mg-ring-outer {
          animation: mg-pulse 4.2s ease-in-out infinite;
        }
        .ab-mg-root.is-done .mg-ring-outer {
          border-color: var(--m-ink);
        }
        @keyframes mg-pulse {
          0%, 100% { transform: scale(0.92); opacity: 0.45; }
          50% { transform: scale(1.08); opacity: 1; }
        }
        .ab-mg-root .mg-ring-inner {
          width: 34px;
          height: 34px;
          border-radius: 999px;
          border: 1.5px solid color-mix(in oklch, var(--fg) 42%, transparent);
          transition: border-color 0.4s ease;
        }
        .ab-mg-root.is-done .mg-ring-inner {
          border-color: var(--m-ink);
        }
        .ab-mg-root .mg-center-dot {
          position: absolute;
          width: 5px;
          height: 5px;
          border-radius: 999px;
          background: var(--m-ink);
        }
        @media (prefers-reduced-motion: reduce) {
          .ab-mg-root .mg-ring-outer { animation: none; }
        }
      `}</style>
    </div>
  );
}
