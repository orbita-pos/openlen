import { OG_IMAGE } from "@/lib/seo/og-image";
import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Instrument_Serif } from "next/font/google";
import { notFound } from "next/navigation";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { AuthSessionProvider } from "@/components/auth/session-provider";
import { themesEnabled } from "@/lib/themes/enabled";
import { THEME_PREPAINT_SCRIPT } from "@/lib/themes/prepaint";
import { routing } from "@/i18n/routing";
import "../globals.css";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-inter",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-jetbrains-mono",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-instrument",
});

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://openlen.com";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  // The whole icon set, declared here because this `icons` REPLACES the
  // file-convention ones of `app/` (`favicon.ico`, `icon.svg`): without them in
  // this list, neither reaches the <head>. Who reads what:
  // - `/favicon.ico` (16/32/48): Bing, Brave, DuckDuckGo and old browsers ask
  //   for the root file; it must also exist as a route (`app/favicon.ico`).
  // - the PNGs: Google Search wants a raster, square, larger than 48px.
  // - `icon.svg`: crisp tab icon in modern browsers.
  // - `apple-touch-icon`: iOS home screen.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icon.svg", type: "image/svg+xml", sizes: "any" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    shortcut: "/favicon.ico",
    apple: { url: "/apple-touch-icon.png", sizes: "180x180" },
  },
  title: {
    default: "OpenLen — Landing pages you own. AI-built. Open source.",
    template: "%s | OpenLen",
  },
  description:
    "An open lens on your landing pages. Open-source builder with AI generation, a library of templates including link-in-bio creator hubs, privacy-first analytics, your HTML — AGPLv3.",
  keywords: [
    "landing page builder",
    "AI landing page",
    "open source",
    "link in bio",
    "creator templates",
    "self-host",
    "AGPL",
  ],
  authors: [{ name: "OpenLen" }],
  openGraph: {
    type: "website",
    locale: "en_US",
    url: SITE_URL,
    siteName: "OpenLen",
    title: "OpenLen — Landing pages you own. AI-built. Open source.",
    description:
      "Generate landing pages or pick from a library of templates. Publish to your subdomain with privacy-first analytics built in.",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "OpenLen — Landing pages you own",
    description:
      "Open-source landing-page builder. A library of templates, AI generation, privacy-first analytics, AGPLv3.",
    images: [OG_IMAGE],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }
  // Enable static rendering for this locale.
  setRequestLocale(locale);

  return (
    <html
      lang={locale}
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrainsMono.variable} ${instrumentSerif.variable}`}
    >
      <head>
        {/* Preconnect to the templates CDN — every TemplateCard on the
            homepage + gallery fetches its thumbnail from here. Saves the
            TCP + TLS handshake on the first image request (~100-300ms). */}
        <link rel="preconnect" href="https://templates.openlen.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://templates.openlen.com" />
      </head>
      <body className="min-h-screen bg-white text-zinc-900 dark:bg-[#0a0a0a] dark:text-zinc-100 antialiased font-sans">
        {/* Apply the saved theme before first paint — kills the flash and the
            light/dark flip when navigating between routes. Storage key mirrors
            useDarkMode (lib/use-dark-mode.ts). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var s=localStorage.getItem('inari:dark');var d=s===null?window.matchMedia('(prefers-color-scheme: dark)').matches:s==='1';if(d)document.documentElement.classList.add('dark');}catch(e){}})();`,
          }}
        />
        {/* The workspace's theme before the first paint too (28/11): the last theme of this page, painted until the
            theme layer has its own image (`lib/themes/prepaint.ts`). After the dark-mode script: it reads that class. */}
        {themesEnabled() && <script dangerouslySetInnerHTML={{ __html: THEME_PREPAINT_SCRIPT }} />}
        <NextIntlClientProvider>
          <AuthSessionProvider>{children}</AuthSessionProvider>
        </NextIntlClientProvider>
        {/* Schema.org Organization — site-wide marker so Google associates
            every page with the OpenLen brand entity. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Organization",
              name: "OpenLen",
              url: SITE_URL,
              // A file that exists: `/logo.png` was never in the repo and
              // answered 404. Google wants ≥112×112 and crawlable.
              logo: `${SITE_URL}/icon-512.png`,
              // Perfiles oficiales — desambiguan la marca frente a "OpenLens"
              // (otra empresa, una letra de diferencia) al buscar "openlen".
              sameAs: [
                "https://github.com/orbita-pos/openlen",
                "https://www.tiktok.com/@openlen",
              ],
            }),
          }}
        />
        {/* Schema.org WebSite — Google's documented mechanism for the site
            name shown in search results (site-name structured data). */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: "OpenLen",
              // Google's documented fallback when it won't pick `name`:
              // the domain in lowercase.
              alternateName: ["openlen.com"],
              url: `${SITE_URL}/`,
            }),
          }}
        />
      </body>
    </html>
  );
}
