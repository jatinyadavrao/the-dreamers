import { describe, expect, it } from "vitest";
import {
  companyLabel,
  dailyIndex,
  escapeRegex,
  initials,
  monogramHue,
  prettifyCompany,
  safeNext,
  slugify,
  toDirectImageUrl,
} from "./utils";

describe("safeNext (where to go after signing in)", () => {
  const SITE = "https://www.thedreamers.in";

  it.each([
    ["/companies", "/companies"],
    ["/companies/amazon?tf=1year", "/companies/amazon?tf=1year"],
    ["/questions?company=google&open=1#daily", "/questions?company=google&open=1#daily"],
    ["/companies/../questions", "/questions"],
  ])("keeps the path on this site: %s", (raw, want) => {
    expect(safeNext(raw)).toBe(want);
  });

  it.each([
    ["another site", "https://evil.example"],
    ["protocol-relative", "//evil.example"],
    ["a backslash", "/\\evil.example"],
    ["a tab", "/\t/evil.example"],
    ["a newline", "/\n/evil.example"],
    ["a carriage return", "/\r/evil.example"],
    ["a space", "/ /evil.example"],
    ["a NUL byte", "/\u0000/evil.example"],
    ["a script", "javascript:alert(1)"],
    ["dot segments that collapse into //", "/..//evil.example"],
    ["a single-dot segment", "/.//evil.example"],
    ["a parent segment", "/a/..//evil.example"],
    ["nested parent segments", "/a/b/../..//evil.example"],
    ["nothing", ""],
  ])("refuses %s", (_, raw) => {
    expect(safeNext(raw)).toBe("/companies");
  });

  it("falls back when there is no value, and honours a custom fallback", () => {
    expect(safeNext(null)).toBe("/companies");
    expect(safeNext(undefined, "/")).toBe("/");
  });

  it("never returns anything a browser would resolve to another site", () => {
    const tries = [
      "/%09/evil.example",
      "/%2F%2Fevil.example",
      "/%5C%5Cevil.example",
      "/..%2F..%2Fevil.example",
      "/@evil.example",
      "/:80/evil",
      "/./././/evil.example",
      "/a/./../.././/evil.example",
    ];
    for (const raw of tries) {
      const out = safeNext(raw);
      expect(out.startsWith("//"), `${raw} -> ${out}`).toBe(false);
      expect(new URL(out, SITE).origin, `${raw} -> ${out}`).toBe(SITE);
    }
  });
});

describe("company names", () => {
  it("spells the names the dataset's slugs cannot", () => {
    expect(prettifyCompany("linkedin")).toBe("LinkedIn");
    expect(prettifyCompany("jp-morgan-chase")).toBe("JPMorgan Chase");
    expect(prettifyCompany("bookingcom")).toBe("Booking.com");
    expect(prettifyCompany("ibm")).toBe("IBM");
    expect(prettifyCompany("goldman-sachs")).toBe("Goldman Sachs");
    expect(prettifyCompany("some-new-co")).toBe("Some New Co");
  });

  it("corrects a name still exactly as the old seed wrote it", () => {
    expect(companyLabel("Capital ONE", "capital-one")).toBe("Capital One");
    expect(companyLabel("Linkedin", "linkedin")).toBe("LinkedIn");
    expect(companyLabel("BOX", "box")).toBe("Box");
    expect(companyLabel(undefined, "ebay")).toBe("eBay");
  });

  it("keeps a name an admin typed", () => {
    expect(companyLabel("Amazon Web Services", "amazon")).toBe("Amazon Web Services");
  });

  it("makes initials and a stable monogram tone", () => {
    expect(initials("Goldman Sachs")).toBe("GS");
    expect(initials("Amazon")).toBe("A");
    expect(initials("   ")).toBe("?");
    expect(monogramHue("amazon")).toBe(monogramHue("amazon"));
    expect([40, 85, 150, 200, 20, 120, 60, 175]).toContain(monogramHue("google"));
  });
});

describe("text helpers", () => {
  it("slugifies", () => {
    expect(slugify("  Hello, World!  ")).toBe("hello-world");
    expect(slugify("C3.ai")).toBe("c3-ai");
  });

  it("escapes every regular-expression character, so a search is always literal", () => {
    const raw = "a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o";
    expect(new RegExp(escapeRegex(raw)).test(raw)).toBe(true);
    expect(new RegExp(`^${escapeRegex("a.c")}$`).test("abc")).toBe(false);
    expect(() => new RegExp(escapeRegex("(unclosed"))).not.toThrow();
  });

  it("turns a shared Google Drive link into a direct image link", () => {
    expect(toDirectImageUrl("https://drive.google.com/file/d/AbC_123/view?usp=sharing")).toBe(
      "https://lh3.googleusercontent.com/d/AbC_123"
    );
    expect(toDirectImageUrl("https://drive.google.com/open?id=XyZ-9")).toBe("https://lh3.googleusercontent.com/d/XyZ-9");
    expect(toDirectImageUrl("https://example.com/me.png")).toBe("https://example.com/me.png");
    expect(toDirectImageUrl("")).toBe("");
  });
});

describe("dailyIndex (today's question)", () => {
  it("is the same pick for everyone all day, whatever their clock", () => {
    const early = new Date(Date.UTC(2026, 11, 7, 0, 5));
    const late = new Date(Date.UTC(2026, 11, 7, 23, 55));
    expect(dailyIndex(600, early)).toBe(dailyIndex(600, late));
  });

  it("stays inside the list and changes from day to day", () => {
    const picks = new Set<number>();
    for (let d = 1; d <= 14; d++) {
      const i = dailyIndex(600, new Date(Date.UTC(2026, 11, d, 12)));
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(600);
      picks.add(i);
    }
    expect(picks.size).toBeGreaterThan(10);
    expect(dailyIndex(0)).toBe(0);
  });
});
