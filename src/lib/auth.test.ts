import { describe, expect, it, vi } from "vitest";
import { emailIsAdmin, withQuery } from "./auth";

describe("withQuery (where sign-in brings you back)", () => {
  it("keeps only the values the page understands", () => {
    expect(withQuery("/questions", { company: "google", open: "1", utm: "x" }, ["company", "open"])).toBe(
      "/questions?company=google&open=1"
    );
  });

  it("takes the first of repeated values and encodes them", () => {
    expect(withQuery("/compare", { a: ["amazon", "x"], b: "two sigma&co" }, ["a", "b"])).toBe("/compare?a=amazon&b=two+sigma%26co");
  });

  it("leaves the path alone when there is nothing to keep", () => {
    expect(withQuery("/companies/amazon", { tf: undefined }, ["tf"])).toBe("/companies/amazon");
  });
});

describe("emailIsAdmin", () => {
  it("matches the allowlist without caring about case or spaces", () => {
    vi.stubEnv("ADMIN_EMAILS", " Owner@Example.com , second@example.io ");
    expect(emailIsAdmin("owner@example.com")).toBe(true);
    expect(emailIsAdmin("SECOND@EXAMPLE.IO")).toBe(true);
    expect(emailIsAdmin("someone@example.com")).toBe(false);
    expect(emailIsAdmin(null)).toBe(false);
  });

  it("makes nobody an admin when the allowlist is empty", () => {
    vi.stubEnv("ADMIN_EMAILS", "");
    expect(emailIsAdmin("owner@example.com")).toBe(false);
    expect(emailIsAdmin("")).toBe(false);
  });
});
