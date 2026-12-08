import { NextResponse } from "next/server";
import { emailIsAdmin } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { RULES, rateLimit } from "@/lib/rate-limit";
import { ALL_TAGS, clearCache } from "@/lib/cache";

/**
 * The admin "Clear cache" button: throws away every cached copy of database reads, so the next
 * visit to each page reads the database again. For after `npm run seed`, which writes to the
 * database directly; edits made in the admin page clear their own copies already.
 */
export async function POST() {
  const user = await getSession();
  if (!user || !emailIsAdmin(user.email)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const limited = await rateLimit([[RULES.admin, user.userId]]);
  if (limited) return limited;
  await clearCache(ALL_TAGS);
  return NextResponse.json({ ok: true });
}
