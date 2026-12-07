import { NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getSession: vi.fn(),
  rateLimit: vi.fn(),
  connectDB: vi.fn(),
  questionFindOne: vi.fn(),
  progressFind: vi.fn(),
  progressFindOne: vi.fn(),
  progressUpdate: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ getSession: m.getSession }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimit: m.rateLimit,
  RULES: { progressRead: { name: "progress-read" }, progressWrite: { name: "progress-write" } },
}));
vi.mock("@/lib/db", () => ({ connectDB: m.connectDB }));
vi.mock("@/models/Question", () => ({ Question: { findOne: m.questionFindOne } }));
vi.mock("@/models/UserProgress", () => ({
  UserProgress: { find: m.progressFind, findOne: m.progressFindOne, findOneAndUpdate: m.progressUpdate },
}));

import { GET, POST } from "./route";

const NOW = new Date(Date.UTC(2026, 11, 7, 10, 0, 0));
const LRU = { title: "LRU Cache", link: "https://leetcode.com/problems/lru-cache", difficulty: "Medium" };
const lean = (value: unknown) => ({ lean: async () => value });

function post(body: unknown) {
  return POST(
    new Request("http://test/api/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  );
}
/** the $set the handler wrote, from its one update call */
const written = () => m.progressUpdate.mock.calls[0][1].$set as Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  m.getSession.mockResolvedValue({ userId: "user-1", email: "learner@example.com", name: "Learner" });
  m.rateLimit.mockResolvedValue(null);
  m.connectDB.mockResolvedValue(undefined);
  m.questionFindOne.mockReturnValue(lean(LRU));
  m.progressFindOne.mockReturnValue(lean(null));
  m.progressUpdate.mockImplementation((filter, update) => lean({ ...filter, ...update.$set }));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("who may call it", () => {
  it("answers 401 when signed out", async () => {
    m.getSession.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await post({ leetcodeId: 146, action: "solve" })).status).toBe(401);
    expect(m.connectDB).not.toHaveBeenCalled();
  });

  it("passes a rate-limit answer through before touching the database", async () => {
    m.rateLimit.mockResolvedValue(NextResponse.json({ error: "Too many requests." }, { status: 429 }));
    expect((await post({ leetcodeId: 146, action: "solve" })).status).toBe(429);
    expect(m.rateLimit).toHaveBeenCalledWith([[{ name: "progress-write" }, "user-1"]]);
    expect(m.connectDB).not.toHaveBeenCalled();
  });
});

describe("what it accepts", () => {
  it.each([
    ["a string id", { leetcodeId: "146", action: "solve" }],
    ["a fractional id", { leetcodeId: 1.5, action: "solve" }],
    ["a zero id", { leetcodeId: 0, action: "solve" }],
    ["an unknown action", { leetcodeId: 146, action: "delete-everything" }],
    ["no action", { leetcodeId: 146 }],
    ["a note that is not text", { leetcodeId: 146, action: "note", note: { $gt: "" } }],
    ["a body that is not JSON", "{oops"],
  ])("refuses %s with 400", async (_, body) => {
    expect((await post(body)).status).toBe(400);
    expect(m.progressUpdate).not.toHaveBeenCalled();
  });

  it("answers 404 for a question that does not exist", async () => {
    m.questionFindOne.mockReturnValue(lean(null));
    expect((await post({ leetcodeId: 999999, action: "solve" })).status).toBe(404);
  });

  it("still lets a question an admin deleted be taken off the revision list", async () => {
    m.questionFindOne.mockReturnValue(lean(null));
    m.progressFindOne.mockReturnValue(lean({ solved: false, solvedAt: null, updatedAt: NOW }));
    expect((await post({ leetcodeId: 999999, action: "unbookmark" })).status).toBe(200);
    expect(written()).toEqual({ bookmarked: false });
  });
});

describe("what it writes", () => {
  it("takes the title, link and level from the question, never from the request", async () => {
    await post({ leetcodeId: 146, action: "bookmark", title: "<script>", link: "javascript:alert(1)", difficulty: "Easy" });
    expect(m.progressUpdate.mock.calls[0][0]).toEqual({ userId: "user-1", leetcodeId: 146 });
    expect(written()).toEqual({ ...LRU, bookmarked: true });
    expect(m.progressUpdate.mock.calls[0][2]).toMatchObject({ upsert: true });
  });

  it("dates a first solve now", async () => {
    const res = await post({ leetcodeId: 146, action: "solve" });
    expect(written()).toMatchObject({ solved: true, solvedAt: NOW });
    expect(await res.json()).toMatchObject({ leetcodeId: 146, solved: true, solvedAt: NOW.toISOString() });
  });

  it("keeps the first solve date when the same tick arrives twice", async () => {
    m.progressFindOne.mockReturnValue(lean({ solved: true, solvedAt: new Date(Date.UTC(2026, 11, 1)), updatedAt: NOW }));
    await post({ leetcodeId: 146, action: "solve" });
    expect(written()).not.toHaveProperty("solvedAt");
  });

  it("gives a solve from before solve dates existed its last known date, so later edits never move it", async () => {
    const lastUpdate = new Date(Date.UTC(2026, 10, 20));
    m.progressFindOne.mockReturnValue(lean({ solved: true, solvedAt: null, updatedAt: lastUpdate }));
    await post({ leetcodeId: 146, action: "bookmark" });
    expect(written()).toMatchObject({ bookmarked: true, solvedAt: lastUpdate });
  });

  it("clears the solve date when a question is unticked", async () => {
    m.progressFindOne.mockReturnValue(lean({ solved: true, solvedAt: NOW, updatedAt: NOW }));
    await post({ leetcodeId: 146, action: "unsolve" });
    expect(written()).toMatchObject({ solved: false, solvedAt: null });
  });

  it("cuts a note at 4,000 characters", async () => {
    await post({ leetcodeId: 146, action: "note", note: "x".repeat(5000) });
    expect((written().note as string).length).toBe(4000);
  });
});

describe("GET", () => {
  it("returns the account's ticks, dating an old solve by its last update, and is never cached", async () => {
    const updatedAt = new Date(Date.UTC(2026, 10, 20));
    m.progressFind.mockReturnValue(
      lean([
        { leetcodeId: 146, ...LRU, solved: true, solvedAt: null, bookmarked: false, note: "", updatedAt },
        { leetcodeId: 1, title: "Two Sum", solved: false, bookmarked: true, updatedAt },
      ])
    );
    const res = await GET();
    expect(m.progressFind).toHaveBeenCalledWith({ userId: "user-1" });
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    const rows = await res.json();
    expect(rows[0]).toMatchObject({ leetcodeId: 146, solved: true, solvedAt: updatedAt.toISOString() });
    expect(rows[1]).toMatchObject({ leetcodeId: 1, solved: false, bookmarked: true, solvedAt: null, note: "" });
  });
});
