import { NextResponse } from "next/server";
import { emailIsAdmin } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { RULES, rateLimit } from "@/lib/rate-limit";
import { connectDB } from "@/lib/db";
import { Question } from "@/models/Question";
import { Company } from "@/models/Company";
import { escapeRegex, slugify } from "@/lib/utils";
import { TAGS, clearCache } from "@/lib/cache";

async function guard() {
  const user = await getSession();
  if (!user || !emailIsAdmin(user.email)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return rateLimit([[RULES.admin, user.userId]]);
}

async function recount(company: string) {
  const ids = await Question.distinct("leetcodeId", { company });
  await Company.updateOne({ slug: company }, { $set: { questionCount: ids.length } });
}

/** The cached copies one question row appears in: its company's lists, its problem's panel, the ranking and the counts. */
function questionTags(company: unknown, leetcodeId: unknown): string[] {
  const tags: string[] = [TAGS.companyList, TAGS.ranking, TAGS.stats];
  if (typeof company === "string" && company) tags.push(TAGS.company(company));
  const n = Number(leetcodeId);
  if (leetcodeId !== undefined && leetcodeId !== null && Number.isInteger(n)) tags.push(TAGS.question(n));
  return tags;
}

export async function GET(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  await connectDB();
  const sp = new URL(req.url).searchParams;
  const company = sp.get("company");
  const q = sp.get("q");
  const filter: Record<string, unknown> = {};
  if (company) filter.company = company;
  if (q) filter.title = { $regex: escapeRegex(q.slice(0, 80)), $options: "i" };
  const docs = await Question.find(filter).sort({ frequency: -1 }).limit(300).lean();
  return NextResponse.json(docs);
}

export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const b = await req.json();
  if (!b.company || typeof b.leetcodeId !== "number" || !b.title) {
    return NextResponse.json({ error: "company, leetcodeId, title required" }, { status: 400 });
  }
  await connectDB();
  const doc = await Question.findOneAndUpdate(
    { company: b.company, timeframe: b.timeframe || "alltime", leetcodeId: b.leetcodeId },
    {
      $set: {
        title: b.title,
        slug: slugify(b.title),
        difficulty: b.difficulty || "Medium",
        acceptance: Number(b.acceptance) || 0,
        frequency: Number(b.frequency) || 0,
        link: b.link || "",
      },
    },
    { upsert: true, new: true }
  );
  await recount(b.company);
  await clearCache(questionTags(b.company, b.leetcodeId));
  return NextResponse.json(doc);
}

export async function PATCH(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const { id, ...updates } = await req.json();
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  await connectDB();
  if (updates.title) updates.slug = slugify(updates.title);
  // the row as it was, to know which copies showed it
  const before = await Question.findByIdAndUpdate(id, { $set: updates }).lean<{ company?: string; leetcodeId?: number }>();
  if (before) {
    const tags = questionTags(before.company, before.leetcodeId);
    // an edit can also move the row to another company or problem number
    if (updates.company !== undefined || updates.leetcodeId !== undefined) {
      tags.push(...questionTags(updates.company, updates.leetcodeId));
    }
    await clearCache(tags);
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  await connectDB();
  const doc = await Question.findByIdAndDelete(id).lean<{ company?: string; leetcodeId?: number }>();
  if (doc?.company) await recount(doc.company);
  if (doc) await clearCache(questionTags(doc.company, doc.leetcodeId));
  return NextResponse.json({ ok: true });
}
