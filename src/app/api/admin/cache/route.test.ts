import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getSession: vi.fn(), rateLimit: vi.fn(), clearCache: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession: m.getSession }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit, RULES: { admin: { name: "admin" } } }));
vi.mock("@/lib/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/cache")>()),
  clearCache: m.clearCache,
}));

import { ALL_TAGS } from "@/lib/cache";
import { POST } from "./route";

beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "owner@example.com");
  m.getSession.mockResolvedValue({ userId: "owner-1", email: "owner@example.com", name: "Owner" });
  m.rateLimit.mockResolvedValue(null);
  m.clearCache.mockResolvedValue(undefined);
});

describe("Clear cache", () => {
  it("refuses signed-out visitors and non-admins, and clears nothing", async () => {
    m.getSession.mockResolvedValue(null);
    expect((await POST()).status).toBe(403);
    m.getSession.mockResolvedValue({ userId: "user-1", email: "learner@example.com", name: "Learner" });
    expect((await POST()).status).toBe(403);
    expect(m.clearCache).not.toHaveBeenCalled();
  });

  it("passes a rate-limit answer through, and clears nothing", async () => {
    m.rateLimit.mockResolvedValue(NextResponse.json({ error: "Too many requests." }, { status: 429 }));
    expect((await POST()).status).toBe(429);
    expect(m.clearCache).not.toHaveBeenCalled();
  });

  it("clears every label, in one go, for the admin", async () => {
    expect((await POST()).status).toBe(200);
    expect(m.clearCache.mock.calls).toEqual([[ALL_TAGS]]);
  });
});
