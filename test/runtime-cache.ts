/**
 * A stand-in for Vercel's Runtime Cache (what getCache from @vercel/functions returns), for tests:
 * keeps entries as JSON like the real one, records every save and clear, and can be switched off to
 * act like a cache that is down.
 */
export function fakeRuntimeCache() {
  const entries = new Map<string, { json: string; tags: string[] }>();
  const log = {
    sets: [] as { key: string; tags: string[]; ttl?: number }[],
    expired: [] as string[][],
  };
  let down = false;
  const failIfDown = () => {
    if (down) throw new Error("cache unavailable");
  };

  const store = {
    async get(key: string): Promise<unknown> {
      failIfDown();
      const entry = entries.get(key);
      return entry ? JSON.parse(entry.json) : null;
    },
    async set(key: string, value: unknown, options?: { tags?: string[]; ttl?: number; name?: string }) {
      failIfDown();
      const tags = options?.tags ?? [];
      log.sets.push({ key, tags, ttl: options?.ttl });
      entries.set(key, { json: JSON.stringify(value), tags });
    },
    async delete(key: string) {
      failIfDown();
      entries.delete(key);
    },
    async expireTag(tag: string | string[]) {
      failIfDown();
      const tags = Array.isArray(tag) ? tag : [tag];
      log.expired.push(tags);
      for (const [key, entry] of entries) if (entry.tags.some((t) => tags.includes(t))) entries.delete(key);
    },
  };

  return {
    store,
    entries,
    log,
    setDown(value: boolean) {
      down = value;
    },
    reset() {
      entries.clear();
      log.sets = [];
      log.expired = [];
      down = false;
    },
  };
}
