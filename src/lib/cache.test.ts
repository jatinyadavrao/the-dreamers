import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRuntimeCache } from "../../test/runtime-cache";

const m = vi.hoisted(() => ({ getCache: vi.fn(), after: vi.fn() }));
vi.mock("@vercel/functions", () => ({ getCache: m.getCache }));
vi.mock("next/server", () => ({ after: m.after }));

import { ALL_TAGS, SECOND_CLEAR_MS, TAGS, TTL_SECONDS, cached, clearCache } from "./cache";

const fake = fakeRuntimeCache();

beforeEach(() => {
  fake.reset();
  m.getCache.mockReturnValue(fake.store);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("cached", () => {
  it("reads the database once, then hands later visits the saved copy", async () => {
    const read = vi.fn(async () => [{ slug: "google" }]);
    expect(await cached("companies", [TAGS.companyList], read)).toEqual([{ slug: "google" }]);
    expect(await cached("companies", [TAGS.companyList], read)).toEqual([{ slug: "google" }]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(fake.log.sets).toEqual([{ key: "companies", tags: ["company-list"], ttl: TTL_SECONDS }]);
  });

  it("lets visitors who arrive together share one database read", async () => {
    let finish!: (ids: number[]) => void;
    const read = vi.fn(() => new Promise<number[]>((done) => (finish = done)));
    const both = Promise.all([cached("question-ids", [], read), cached("question-ids", [], read)]);
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    finish([1, 146]);
    expect(await both).toEqual([
      [1, 146],
      [1, 146],
    ]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(fake.log.sets).toHaveLength(1);
  });

  it("hands the first visit the same JSON later visits get from the cache", async () => {
    const value = await cached("thoughts", [], async () => ({ at: new Date(0), gone: undefined }));
    expect(value).toEqual({ at: "1970-01-01T00:00:00.000Z" });
  });

  it("saves nothing for an empty answer", async () => {
    expect(await cached("question:99999", [], async () => null)).toBeNull();
    expect(fake.log.sets).toEqual([]);
  });

  it("still gives the page its data when the cache is down", async () => {
    fake.setDown(true);
    const read = vi.fn(async () => ({ companies: 200 }));
    expect(await cached("stats", [], read)).toEqual({ companies: 200 });
    expect(await cached("stats", [], read)).toEqual({ companies: 200 });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keys copies by deployment, hashed with sha-256", async () => {
    vi.stubEnv("VERCEL_DEPLOYMENT_ID", "dpl_test");
    await cached("companies", [], async () => []);
    const options = m.getCache.mock.calls[0][0];
    expect(options.namespace).toBe("dpl_test");
    expect(options.keyHashFunction("companies")).toBe(createHash("sha256").update("companies").digest("hex"));
  });
});

describe("clearCache", () => {
  it("expires each label once, in a single call", async () => {
    await clearCache([TAGS.companyList, TAGS.company("google"), TAGS.companyList, TAGS.question(146)]);
    expect(fake.log.expired).toEqual([["company-list", "company:google", "question:146"]]);
  });

  it("clears the labels again after the response, removing an old copy a slow read saved", async () => {
    vi.useFakeTimers();
    await clearCache([TAGS.ranking]);
    // a visit that read the database just before the edit saves its old copy just after the clear
    await fake.store.set("ranking", ["old"], { tags: [TAGS.ranking] });
    const later = m.after.mock.calls[0][0] as () => Promise<void>;
    const done = later();
    await vi.advanceTimersByTimeAsync(SECOND_CLEAR_MS);
    await done;
    expect(fake.log.expired).toEqual([["ranking"], ["ranking"]]);
    expect(fake.entries.has("ranking")).toBe(false);
  });

  it("does nothing for no labels", async () => {
    await clearCache([]);
    expect(fake.log.expired).toEqual([]);
    expect(m.after).not.toHaveBeenCalled();
  });
});

describe("ALL_TAGS", () => {
  it("names each label once", () => {
    expect(new Set(ALL_TAGS).size).toBe(ALL_TAGS.length);
  });
});
