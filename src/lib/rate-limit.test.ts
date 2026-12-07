import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findOneAndUpdate, connectDB } = vi.hoisted(() => ({ findOneAndUpdate: vi.fn(), connectDB: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB }));
vi.mock("@/models/RateLimit", () => ({ RateLimit: { findOneAndUpdate } }));

import { RULES, clientIp, rateLimit } from "./rate-limit";

// 10:07:30 UTC: 7.5 minutes into a 15-minute window (10:00 to 10:15), 7.5 into a 10-minute one
const NOW = Date.UTC(2026, 11, 7, 10, 7, 30);
const counterAt = (count: number) => findOneAndUpdate.mockReturnValue({ lean: async () => ({ count }) });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("AUTH_SECRET", "test-secret");
  connectDB.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("rateLimit", () => {
  it("lets a request at the limit through", async () => {
    counterAt(RULES.signinEmail.limit);
    expect(await rateLimit([[RULES.signinEmail, "a@b.co"]])).toBeNull();
  });

  it("answers 429 with how long to wait once the limit is passed", async () => {
    counterAt(RULES.signinEmail.limit + 1);
    const res = await rateLimit([[RULES.signinEmail, "a@b.co"]]);
    expect(res?.status).toBe(429);
    expect(res?.headers.get("Retry-After")).toBe("450");
    expect(res?.headers.get("RateLimit-Limit")).toBe(String(RULES.signinEmail.limit));
    expect(res?.headers.get("RateLimit-Remaining")).toBe("0");
    expect(res?.headers.get("Cache-Control")).toBe("no-store");
    expect(await res?.json()).toEqual({ error: "Too many requests. Please try again in 8 minutes.", retryAfter: 450 });
  });

  it("reports the longest wait when several limits are passed", async () => {
    counterAt(10_000);
    const res = await rateLimit([
      [RULES.otpVerifyEmail, "a@b.co"], // 10-minute window: 150 s left
      [RULES.signinIp, "203.0.113.9"], // 15-minute window: 450 s left
    ]);
    expect(res?.headers.get("Retry-After")).toBe("450");
  });

  it("says seconds when the wait is short", async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 7, 10, 9, 0)); // 60 s before a 10-minute window ends
    counterAt(10_000);
    const res = await rateLimit([[RULES.otpVerifyEmail, "a@b.co"]]);
    expect((await res?.json()).error).toBe("Too many requests. Please try again in 60 seconds.");
  });

  it("counts per rule, subject and window, stores only a hash of the subject, and expires the counter", async () => {
    counterAt(1);
    await rateLimit([[RULES.signinEmail, "victim@example.com"]]);
    await rateLimit([[RULES.signinEmail, "victim@example.com"]]);
    await rateLimit([[RULES.signinEmail, "other@example.com"]]);
    const [first, update, options] = findOneAndUpdate.mock.calls[0];
    const ids = findOneAndUpdate.mock.calls.map((c) => c[0]._id as string);

    const windowStart = Date.UTC(2026, 11, 7, 10, 0, 0);
    expect(first._id).toMatch(new RegExp(`^signin-email:[A-Za-z0-9_-]{24}:${windowStart}$`));
    expect(ids.join(" ")).not.toContain("victim");
    expect(ids[0]).toBe(ids[1]);
    expect(ids[0]).not.toBe(ids[2]);
    expect(update).toEqual({ $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(windowStart + 15 * 60_000 + 60_000) } });
    expect(options).toMatchObject({ upsert: true });
  });

  it("lets requests through if the counter store is down", async () => {
    findOneAndUpdate.mockImplementation(() => {
      throw new Error("database unavailable");
    });
    expect(await rateLimit([[RULES.signinEmail, "a@b.co"]])).toBeNull();
    connectDB.mockRejectedValue(new Error("no connection"));
    expect(await rateLimit([[RULES.search, "user-1"]])).toBeNull();
  });
});

describe("clientIp", () => {
  const req = (headers: Record<string, string>) => new Request("http://test/api", { headers });

  it("prefers the platform's real IP, then the first forwarded one", () => {
    expect(clientIp(req({ "x-real-ip": "203.0.113.1", "x-forwarded-for": "198.51.100.7" }))).toBe("203.0.113.1");
    expect(clientIp(req({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" }))).toBe("198.51.100.7");
    expect(clientIp(req({}))).toBe("unknown");
  });
});
