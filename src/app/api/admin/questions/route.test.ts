import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getSession: vi.fn(),
  rateLimit: vi.fn(),
  connectDB: vi.fn(),
  clearCache: vi.fn(),
  upsert: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  distinct: vi.fn(),
  companyUpdate: vi.fn(),
}));
vi.mock("@/lib/session", () => ({ getSession: m.getSession }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: m.rateLimit, RULES: { admin: { name: "admin" } } }));
vi.mock("@/lib/db", () => ({ connectDB: m.connectDB }));
vi.mock("@/lib/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/cache")>()),
  clearCache: m.clearCache,
}));
vi.mock("@/models/Question", () => ({
  Question: { findOneAndUpdate: m.upsert, findByIdAndUpdate: m.update, findByIdAndDelete: m.remove, distinct: m.distinct },
}));
vi.mock("@/models/Company", () => ({ Company: { updateOne: m.companyUpdate } }));

import { DELETE, PATCH, POST } from "./route";

const lean = (value: unknown) => ({ lean: async () => value });
const send = (method: string, body: unknown) =>
  new Request("http://test/api/admin/questions", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
/** the labels the request cleared, sorted */
const cleared = () => [...new Set(m.clearCache.mock.calls.flatMap(([tags]) => tags as string[]))].sort();
/** an LRU Cache row asked by Amazon */
const ROW_COPIES = ["company-list", "company:amazon", "question:146", "ranking", "stats"];

beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "owner@example.com");
  m.getSession.mockResolvedValue({ userId: "owner-1", email: "owner@example.com", name: "Owner" });
  m.rateLimit.mockResolvedValue(null);
  m.connectDB.mockResolvedValue(undefined);
  m.upsert.mockResolvedValue({ _id: "row-1" });
  m.update.mockReturnValue(lean({ company: "amazon", leetcodeId: 146 }));
  m.remove.mockReturnValue(lean({ company: "amazon", leetcodeId: 146 }));
  m.distinct.mockResolvedValue([146]);
  m.companyUpdate.mockResolvedValue({});
  m.clearCache.mockResolvedValue(undefined);
});

describe("which cached copies an edit clears", () => {
  it("clears nothing when a non-admin tries", async () => {
    m.getSession.mockResolvedValue({ userId: "user-1", email: "learner@example.com", name: "Learner" });
    expect((await PATCH(send("PATCH", { id: "row-1", title: "LRU Cache II" }))).status).toBe(403);
    expect(m.clearCache).not.toHaveBeenCalled();
  });

  it("adding a row clears its company's lists, its problem, the ranking and the counts, at once", async () => {
    await POST(send("POST", { company: "amazon", leetcodeId: 146, title: "LRU Cache" }));
    expect(cleared()).toEqual(ROW_COPIES);
    expect(m.clearCache).toHaveBeenCalledTimes(1);
  });

  it("editing a row clears the copies that showed it", async () => {
    await PATCH(send("PATCH", { id: "row-1", title: "LRU Cache II" }));
    expect(cleared()).toEqual(ROW_COPIES);
  });

  it("moving a row to another company clears both companies", async () => {
    await PATCH(send("PATCH", { id: "row-1", company: "google" }));
    expect(cleared()).toEqual([...ROW_COPIES, "company:google"].sort());
    expect(m.clearCache).toHaveBeenCalledTimes(1);
  });

  it("editing a row that does not exist clears nothing", async () => {
    m.update.mockReturnValue(lean(null));
    expect((await PATCH(send("PATCH", { id: "row-9", title: "Nothing" }))).status).toBe(200);
    expect(m.clearCache).not.toHaveBeenCalled();
  });

  it("deleting a row clears the copies that showed it", async () => {
    await DELETE(new Request("http://test/api/admin/questions?id=row-1", { method: "DELETE" }));
    expect(cleared()).toEqual(ROW_COPIES);
  });
});
