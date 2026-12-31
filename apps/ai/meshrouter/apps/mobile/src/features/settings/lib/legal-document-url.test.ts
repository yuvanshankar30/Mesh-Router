import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const load = (site: string) => {
  vi.stubEnv("EXPO_PUBLIC_MARKETING_SITE_URL", site);
  vi.resetModules();
  return import("./legal-document-url");
};

describe("legal documents", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(["", "not a url", "ftp://example.com"])(
    "has no legal page for the site %j",
    async (site) => {
      const { LEGAL_URL, isLegalDocumentUrl } = await load(site);
      expect(LEGAL_URL).toBeNull();
      expect(isLegalDocumentUrl("https://example.org/legal")).toBe(false);
    },
  );

  it("allows only the configured site's legal pages", async () => {
    const { LEGAL_URL, isLegalDocumentUrl } = await load("https://example.com/app/");
    expect(LEGAL_URL).toBe("https://example.com/app/legal");
    expect(isLegalDocumentUrl("https://example.com/app/privacy-policy")).toBe(true);
    expect(isLegalDocumentUrl("https://example.com/legal")).toBe(false);
  });
});
