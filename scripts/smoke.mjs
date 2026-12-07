#!/usr/bin/env node
/**
 * Smoke test for the deployed site: the checks a visitor's first minute would hit. It makes the
 * same requests a signed-out visitor makes, so it never signs in and never changes anyone's data.
 *
 *   npm run smoke                                   # the live site
 *   SMOKE_URL=http://127.0.0.1:3000 npm run smoke   # any other deployment
 *
 * Each check is tried up to SMOKE_ATTEMPTS times (default 3), SMOKE_RETRY_MS apart (default 10 s),
 * so a deployment still taking over its domain, or a cold start, is not reported as a failure.
 * The checks run side by side, so even a site that does not answer at all is reported within about
 * 80 seconds (3 tries x 20 s timeout + 2 waits). Exits 1 when any check still fails. On GitHub
 * Actions it also writes a summary table.
 */
import { appendFileSync } from "node:fs";

const BASE = (process.env.SMOKE_URL || "https://www.thedreamers.in").replace(/\/+$/, "");
const ATTEMPTS = Math.max(1, Number(process.env.SMOKE_ATTEMPTS) || 3);
const RETRY_MS = Math.max(0, Number(process.env.SMOKE_RETRY_MS ?? 10_000));

async function get(path) {
  const res = await fetch(BASE + path, {
    redirect: "manual",
    headers: { "user-agent": "the-dreamers-smoke-test" },
    signal: AbortSignal.timeout(20_000),
  });
  // React separates runs of text with <!-- --> in the HTML it serves
  const body = (await res.text()).replaceAll("<!-- -->", "");
  return { res, body };
}

function must(ok, message) {
  if (!ok) throw new Error(message);
}
const status = (res, want) => must(res.status === want, `expected HTTP ${want}, got ${res.status}`);

const checks = [
  {
    name: "Home page loads with the counts from the database",
    path: "/",
    check: ({ res, body }) => {
      status(res, 200);
      must(body.includes("Company-wise"), "the headline is missing");
      must(/\d[\d,]* questions asked by \d[\d,]* companies/.test(body), "no question counts: the database did not answer");
    },
  },
  {
    name: "Security headers are sent",
    path: "/",
    check: ({ res }) => {
      must(res.headers.get("x-frame-options") === "DENY", "X-Frame-Options is not DENY");
      must(res.headers.get("x-content-type-options") === "nosniff", "X-Content-Type-Options is not nosniff");
      must(Boolean(res.headers.get("referrer-policy")), "Referrer-Policy is missing");
    },
  },
  {
    name: "Sign-in page loads",
    path: "/sign-in",
    check: ({ res, body }) => {
      status(res, 200);
      must(body.includes("Continue with Google"), "the Google button is missing");
    },
  },
  {
    name: "Suvichar page loads",
    path: "/suvichar",
    check: ({ res }) => status(res, 200),
  },
  {
    name: "Signed-out visitors are sent to sign in",
    path: "/companies",
    check: ({ res }) => {
      status(res, 307);
      const to = res.headers.get("location") ?? "";
      must(to.endsWith("/sign-in?next=%2Fcompanies"), `sent to ${to || "nowhere"}`);
    },
  },
  {
    name: "Search API refuses signed-out callers",
    path: "/api/search?q=two",
    check: ({ res }) => status(res, 401),
  },
  {
    name: "Progress API refuses signed-out callers",
    path: "/api/progress",
    check: ({ res }) => status(res, 401),
  },
  {
    name: "Google sign-in starts and keeps the page to come back to",
    path: "/api/auth/google?next=%2Fquestions",
    check: ({ res }) => {
      status(res, 307);
      must((res.headers.get("location") ?? "").startsWith("https://accounts.google.com/"), "does not go to Google");
      const cookie = res.headers.getSetCookie().find((c) => c.startsWith("g_next="));
      must(cookie && decodeURIComponent(cookie.split(";")[0].slice("g_next=".length)) === "/questions", "the return path was not kept");
    },
  },
  {
    name: "Unknown pages show the 404 page",
    path: "/smoke-test-missing-page",
    check: ({ res, body }) => {
      status(res, 404);
      must(body.includes("This page is not on the list"), "the 404 page is missing");
    },
  },
];

async function run(c) {
  let last = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      c.check(await get(c.path));
      return { ...c, ok: true, attempts: attempt };
    } catch (err) {
      // fetch reports DNS, TLS and connection failures as "fetch failed": name the cause
      const cause = err instanceof Error && err.cause instanceof Error ? err.cause : null;
      const code = cause && "code" in cause ? ` (${cause.code})` : "";
      last = err instanceof Error ? (cause ? `${err.message}: ${cause.message}${code}` : err.message) : String(err);
      if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }
  return { ...c, ok: false, attempts: ATTEMPTS, error: last };
}

console.log(`Smoke test: ${BASE}\n`);
const results = await Promise.all(checks.map(run));
for (const r of results) {
  const retried = r.ok && r.attempts > 1 ? ` (after ${r.attempts} tries)` : "";
  console.log(`${r.ok ? "ok  " : "FAIL"}  ${r.name}  ${r.path}${retried}${r.ok ? "" : `\n      ${r.error}`}`);
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = results.map((r) => `| ${r.ok ? "✅" : "❌"} | ${r.name} | \`${r.path}\` | ${r.ok ? "" : r.error} |`);
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [`### Smoke test: ${BASE}`, "", "| | Check | Path | Problem |", "|---|---|---|---|", ...rows, ""].join("\n")
  );
}
process.exitCode = failed.length ? 1 : 0;
