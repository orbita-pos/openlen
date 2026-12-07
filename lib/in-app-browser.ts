// A link opened inside TikTok, Instagram, Facebook, LinkedIn… runs in that app's own browser, where Google refuses to
// sign anyone in (403 disallowed_useragent). Only apps that name themselves: a plain Android WebView is left alone.
const IN_APP = /musical_ly|BytedanceWebview|\bBytedance|\btrill_|TikTok|Instagram|\bFBAN\b|\bFBAV\b|\bFB_IAB\b|LinkedInApp|\bLine\/|Snapchat/i;

export function isInAppBrowser(userAgent: string): boolean {
  return IN_APP.test(userAgent);
}
