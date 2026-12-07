// @vitest-environment node
import { readFileSync } from "node:fs";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { MAX_SUBDOMAINS_PER_PLAN, upgradeRaisesSubdomainLimit } from "./limits";

const LOCALES = ["en", "es", "pt", "fr", "de", "it", "ja", "ko", "zh", "nl"];
// What each locale's «upgrade» advice says: it must show only when a plan allows more.
const UPGRADE = /upgrade|mejóralo|plan mayor|plano superior|supérieur|passez|wechsle|passa a|アップグレード|업그레이드|升级/i;

describe("the published-projects cap", () => {
  it("an upgrade helps on the free plan and not on the plan with the most", () => {
    expect(upgradeRaisesSubdomainLimit(MAX_SUBDOMAINS_PER_PLAN.free)).toBe(true);
    expect(upgradeRaisesSubdomainLimit(Math.max(...Object.values(MAX_SUBDOMAINS_PER_PLAN)))).toBe(false);
  });

  it("each plan allows its number (Jesús, 06/12)", () => {
    const { free, pro, max, ultra } = MAX_SUBDOMAINS_PER_PLAN;
    expect([free, pro, max, ultra]).toEqual([1, 10, 25, 100]);
  });

  it.each(LOCALES)("%s: advises upgrading only when it helps", (locale) => {
    const messages = JSON.parse(readFileSync(`messages/${locale}/modalsDomain.json`, "utf8"));
    const t = createTranslator({ locale, messages, onError: (e) => { throw e; } });
    for (const key of ["publish.status.limit", "customDomain.autoPublish.limitReached"]) {
      expect(t(key, { limit: 1, more: "yes" })).toMatch(UPGRADE);
      expect(t(key, { limit: 10, more: "no" })).not.toMatch(UPGRADE);
    }
  });
});
