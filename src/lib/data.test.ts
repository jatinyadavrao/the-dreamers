import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeRuntimeCache } from "../../test/runtime-cache";

// The reads run against a stand-in for Vercel's Runtime Cache, to check which reads are cached,
// under which labels, and that a made-up slug or problem number never gets a copy of its own.
const m = vi.hoisted(() => ({
  getCache: vi.fn(),
  connectDB: vi.fn(),
  companyFind: vi.fn(),
  companyCount: vi.fn(),
  questionFind: vi.fn(),
  questionDistinct: vi.fn(),
  questionAggregate: vi.fn(),
  thoughtFind: vi.fn(),
  profileFindOne: vi.fn(),
}));
vi.mock("@vercel/functions", () => ({ getCache: m.getCache }));
vi.mock("./db", () => ({ connectDB: m.connectDB }));
vi.mock("@/models/Company", () => ({ Company: { find: m.companyFind, countDocuments: m.companyCount } }));
vi.mock("@/models/Question", () => ({
  Question: { find: m.questionFind, distinct: m.questionDistinct, aggregate: m.questionAggregate },
}));
vi.mock("@/models/Thought", () => ({ Thought: { find: m.thoughtFind } }));
vi.mock("@/models/Profile", () => ({ Profile: { findOne: m.profileFindOne, create: vi.fn() } }));

import { ALL_TAGS, TTL_SECONDS } from "./cache";
import {
  getAvailableTimeframes,
  getCompanies,
  getCompany,
  getCompanyQuestions,
  getExploreQuestions,
  getProfile,
  getQuestionDetail,
  getStats,
  getThoughts,
} from "./data";

/** a Mongoose query that resolves to `value`, whichever of sort/limit/lean the code chains */
function query(value: unknown) {
  const q = { sort: () => q, limit: () => q, lean: async () => value };
  return q;
}

const COMPANIES = [
  { slug: "google", name: "Google", logoUrl: "", questionCount: 2 },
  { slug: "amazon", name: "Amazon", logoUrl: "", questionCount: 1 },
];
const TWO_SUM = { leetcodeId: 1, title: "Two Sum", difficulty: "Easy", acceptance: 55, link: "https://leetcode.com/problems/two-sum" };
const ROWS = [
  { ...TWO_SUM, frequency: 70, company: "amazon", timeframe: "alltime" },
  { ...TWO_SUM, frequency: 90, company: "google", timeframe: "alltime" },
  { ...TWO_SUM, frequency: 95, company: "google", timeframe: "6months" },
];
const fake = fakeRuntimeCache();
/** the keys of the copies saved so far */
const saved = () => fake.log.sets.map((s) => s.key);

beforeEach(() => {
  fake.reset();
  m.getCache.mockReturnValue(fake.store);
  m.connectDB.mockResolvedValue(undefined);
  m.companyFind.mockImplementation(() => query(COMPANIES));
  m.companyCount.mockResolvedValue(COMPANIES.length);
  m.questionFind.mockImplementation(() => query(ROWS));
  m.questionDistinct.mockImplementation(async (field: string) => (field === "leetcodeId" ? [1] : ["alltime", "6months"]));
  m.questionAggregate.mockResolvedValue([]);
  m.thoughtFind.mockImplementation(() => query([]));
  m.profileFindOne.mockImplementation(() => query({ key: "singleton", name: "Jatin", role: "", bio: "" }));
});

describe("companies", () => {
  it("finds a company in the cached list", async () => {
    expect(await getCompany("google")).toMatchObject({ slug: "google", name: "Google" });
  });

  it("answers a made-up slug from the list too, without a copy of its own", async () => {
    expect(await getCompany("not-a-company")).toBeNull();
    expect(fake.log.sets).toEqual([{ key: "companies", tags: ["company-list"], ttl: TTL_SECONDS }]);
  });
});

describe("one problem's companies", () => {
  it("answers a number that is not in the dataset without querying it or saving a copy", async () => {
    expect(await getQuestionDetail(99999)).toBeNull();
    expect(m.questionFind).not.toHaveBeenCalled();
    expect(saved()).toEqual(["question-ids"]);
  });

  it("caches a real problem under its own label, most often asked first", async () => {
    const detail = await getQuestionDetail(1);
    expect(detail?.companies.map((c) => [c.slug, c.frequency, c.timeframes])).toEqual([
      ["google", 90, ["6months", "alltime"]],
      ["amazon", 70, ["alltime"]],
    ]);
    expect(fake.log.sets).toContainEqual({ key: "question:1", tags: ["questions", "company-names", "question:1"], ttl: TTL_SECONDS });
  });
});

describe("every cached read", () => {
  const readAll = () =>
    Promise.all([
      getCompanies(),
      getCompanyQuestions("google", "alltime"),
      getAvailableTimeframes("google"),
      getExploreQuestions(),
      getQuestionDetail(1),
      getThoughts(),
      getProfile(),
      getStats(),
    ]);

  it("is kept for 30 days under a label the Clear cache button clears", async () => {
    await readAll();
    // the reads above, plus the list of problem numbers getQuestionDetail checks first
    expect(saved().sort()).toEqual(
      ["companies", "company:google:alltime", "timeframes:google", "ranking", "question-ids", "question:1", "thoughts", "profile", "stats"].sort()
    );
    for (const { tags, ttl } of fake.log.sets) {
      expect(ttl).toBe(TTL_SECONDS);
      expect(tags.some((t) => ALL_TAGS.includes(t))).toBe(true);
    }
  });

  it("is answered from the cache on the next visit, without touching the database", async () => {
    const first = await readAll();
    vi.clearAllMocks();
    m.getCache.mockReturnValue(fake.store);
    expect(await readAll()).toEqual(first);
    expect(m.connectDB).not.toHaveBeenCalled();
    expect(fake.log.sets).toHaveLength(9);
  });
});
