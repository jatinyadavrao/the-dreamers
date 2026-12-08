import "server-only";
import { createHash } from "node:crypto";
import { after } from "next/server";
import { getCache } from "@vercel/functions";

/*
 * Shared copies of database reads (src/lib/data.ts), kept in Vercel's Runtime Cache: the first visit
 * runs the query and saves a copy, later visits in that region are handed the copy. Off Vercel the
 * same code keeps the copies in this process's memory. Each copy carries the labels (tags) of the data
 * it was built from, and an admin edit clears the labels it touched, so the next visit reads fresh
 * data. Labels are stored as plain text: slugs and problem numbers only.
 */
export const TAGS = {
  /** the company list (and every company's name, logo and question count) */
  companyList: "company-list",
  /** copies that show company names: each problem's panel of companies */
  companyNames: "company-names",
  /** the Questions page ranking and the list of every problem number */
  ranking: "ranking",
  /** the home page counts */
  stats: "stats",
  /** every copy built from the questions collection */
  questions: "questions",
  thoughts: "thoughts",
  profile: "profile",
  /** one company's question lists and time periods */
  company: (slug: string) => `company:${slug}`,
  /** one problem's panel of companies */
  question: (leetcodeId: number) => `question:${leetcodeId}`,
} as const;

/** Every label: the admin "Clear cache" button, for after a seed changes the database directly. */
export const ALL_TAGS: string[] = [TAGS.companyList, TAGS.companyNames, TAGS.questions, TAGS.thoughts, TAGS.profile];

/** How long a copy is kept, in seconds (30 days). Edits clear the copies they change straight away. */
export const TTL_SECONDS = 30 * 24 * 60 * 60;

/** How long after an edit clearCache clears the same labels again. */
export const SECOND_CLEAR_MS = 5000;

const store = () =>
  getCache({
    // Per deployment. Vercel keeps entries across deploys, so without this a new version of the
    // code could be handed a copy an older version saved in a different shape.
    namespace: process.env.VERCEL_DEPLOYMENT_ID || "local",
    // sha-256 instead of the package's 32-bit default, so two keys never share an entry
    keyHashFunction: (key) => createHash("sha256").update(key).digest("hex"),
  });

/** Reads under way in this instance: visitors who arrive together share one database read. */
const pending = new Map<string, Promise<unknown>>();

/**
 * The copy saved under `key`, or else `read()`'s result, saved under `tags` for the next visit.
 * A cache that is down or out of its monthly allowance only means each visit reads the database.
 */
export async function cached<T>(key: string, tags: string[], read: () => Promise<T>): Promise<T> {
  try {
    const hit = await store().get(key);
    if (hit !== null && hit !== undefined) return hit as T;
  } catch {
    // no copy: read the database
  }
  const running = pending.get(key);
  if (running) return running as Promise<T>;
  const work = (async () => {
    const fresh = await read();
    if (fresh === null || fresh === undefined) return fresh;
    // through JSON, so this visit sees exactly what later visits are handed by the cache
    const value = JSON.parse(JSON.stringify(fresh)) as T;
    try {
      await store().set(key, value, { ttl: TTL_SECONDS, tags });
    } catch {
      // the page still gets the data, and the next visit tries to save it again
    }
    return value;
  })();
  pending.set(key, work);
  try {
    return await work;
  } finally {
    pending.delete(key);
  }
}

/**
 * Throw away every copy under these labels, in one call (Hobby allows 50 calls a second per team).
 * A visit that started reading the database just before the edit could still save the old data
 * after this, so the same labels are cleared once more a few seconds after the response is sent.
 */
export async function clearCache(tags: string[]): Promise<void> {
  const unique = [...new Set(tags)];
  if (!unique.length) return;
  await store().expireTag(unique);
  after(async () => {
    await new Promise((done) => setTimeout(done, SECOND_CLEAR_MS));
    await store().expireTag(unique);
  });
}
