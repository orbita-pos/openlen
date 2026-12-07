"use client";

import { useEffect, useState } from "react";
import { isInAppBrowser } from "@/lib/in-app-browser";

/** Whether the page is open inside TikTok, Instagram… False until mounted, as the server rendered it. */
export function useInAppBrowser(): boolean {
  const [inApp, setInApp] = useState(false);
  useEffect(() => setInApp(isInAppBrowser(navigator.userAgent)), []);
  return inApp;
}
