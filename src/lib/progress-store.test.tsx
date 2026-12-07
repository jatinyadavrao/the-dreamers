// @vitest-environment jsdom
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

type Store = typeof import("./progress-store");
type Auth = typeof import("@/components/auth-provider");
let store: Store;
let AuthProvider: Auth["AuthProvider"];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
/** fetch that answers GET /api/progress with `load` and each POST with the next queued answer */
function mockFetch(load: () => Promise<Response> | Response, posts: (() => Promise<Response> | Response)[] = []) {
  const calls: { method: string; body?: { leetcodeId: number; action: string } }[] = [];
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === "GET") return load();
    return (posts.shift() ?? (() => json({})))();
  });
  vi.stubGlobal("fetch", fetch);
  return calls;
}
const signedIn = (email: string) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <AuthProvider initialUser={{ email, name: "Tester" }}>{children}</AuthProvider>;
  };

beforeEach(async () => {
  // a fresh store for every test: its state lives at module level
  vi.resetModules();
  store = await import("./progress-store");
  ({ AuthProvider } = await import("@/components/auth-provider"));
});

describe("progress store", () => {
  it("loads the signed-in account's ticks", async () => {
    mockFetch(() => json([{ leetcodeId: 1, solved: true, bookmarked: false, solvedAt: "2026-12-01T00:00:00.000Z" }]));
    const { result } = renderHook(() => store.useProgress(true), { wrapper: signedIn("a@example.com") });
    await waitFor(() => expect(result.current[1]).toEqual({ solved: true, bookmarked: false, solvedAt: "2026-12-01T00:00:00.000Z" }));
  });

  it("shows a tick at once and takes back only the field whose save failed", async () => {
    const solveSave = deferred<Response>();
    mockFetch(() => json([]), [() => solveSave.promise, () => json({})]);
    const { result } = renderHook(() => store.useProgress(true), { wrapper: signedIn("a@example.com") });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    act(() => {
      store.toggleProgress({ leetcodeId: 7 }, "solved");
      store.toggleProgress({ leetcodeId: 7 }, "bookmarked");
    });
    expect(result.current[7]).toMatchObject({ solved: true, bookmarked: true });

    await act(async () => solveSave.resolve(json({ error: "boom" }, 500)));
    await waitFor(() => expect(result.current[7]).toMatchObject({ solved: false, bookmarked: true, solvedAt: null }));
  });

  it("sends one question's saves in order, the next only after the last one answered", async () => {
    const first = deferred<Response>();
    const calls = mockFetch(() => json([]), [() => first.promise, () => json({})]);
    const { result } = renderHook(() => store.useProgress(true), { wrapper: signedIn("a@example.com") });
    await waitFor(() => expect(calls).toHaveLength(1));

    act(() => {
      store.toggleProgress({ leetcodeId: 3 }, "solved");
      store.toggleProgress({ leetcodeId: 3 }, "solved");
    });
    await waitFor(() => expect(calls).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(2); // the second save waits for the first

    await act(async () => first.resolve(json({})));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls.slice(1).map((c) => c.body?.action)).toEqual(["solve", "unsolve"]);
    expect(result.current[3]?.solved).toBe(false);
  });

  it("keeps a change made while an older load was still on its way", async () => {
    const load = deferred<Response>();
    mockFetch(() => load.promise);
    const { result } = renderHook(() => store.useProgress(true), { wrapper: signedIn("a@example.com") });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    act(() => {
      store.toggleProgress({ leetcodeId: 3 }, "bookmarked");
    });
    await act(async () =>
      load.resolve(
        json([
          { leetcodeId: 3, solved: false, bookmarked: false, solvedAt: null },
          { leetcodeId: 4, solved: true, bookmarked: false, solvedAt: null },
        ])
      )
    );
    await waitFor(() => expect(result.current[4]?.solved).toBe(true));
    expect(result.current[3]?.bookmarked).toBe(true);
  });

  it("never shows one account's ticks to the next account in the same tab", async () => {
    mockFetch(() => json([{ leetcodeId: 1, solved: true, bookmarked: false, solvedAt: null }]));
    const seen: Record<number, unknown>[] = [];
    function Probe() {
      seen.push(store.useProgress(true));
      return null;
    }
    const { rerender } = render(
      <AuthProvider initialUser={{ email: "first@example.com", name: "First" }}>
        <Probe />
      </AuthProvider>
    );
    await waitFor(() => expect(seen.at(-1)?.[1]).toBeTruthy());

    mockFetch(() => json([{ leetcodeId: 2, solved: true, bookmarked: false, solvedAt: null }]));
    const switchedAt = seen.length;
    rerender(
      <AuthProvider initialUser={{ email: "second@example.com", name: "Second" }}>
        <Probe />
      </AuthProvider>
    );
    await waitFor(() => expect(seen.at(-1)?.[2]).toBeTruthy());
    // from the first render as the second account on, the first account's tick is never there
    const afterSwitch = seen.slice(switchedAt);
    expect(afterSwitch.length).toBeGreaterThan(0);
    expect(afterSwitch.every((s) => !s[1])).toBe(true);
  });

  it("sends a signed-out visitor to sign in instead of saving", () => {
    const calls = mockFetch(() => json([]));
    function SignedOut({ children }: { children: React.ReactNode }) {
      return <AuthProvider initialUser={null}>{children}</AuthProvider>;
    }
    window.history.replaceState(null, "", "/companies/amazon?tf=1year");
    const { result } = renderHook(() => store.useToggleProgress(), { wrapper: SignedOut });
    act(() => {
      result.current({ leetcodeId: 1 }, "solved");
    });
    expect(push).toHaveBeenCalledWith("/sign-in?next=%2Fcompanies%2Famazon%3Ftf%3D1year");
    expect(calls).toHaveLength(0);
  });
});
