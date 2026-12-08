import { NextResponse } from "next/server";
import { emailIsAdmin } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { RULES, rateLimit } from "@/lib/rate-limit";
import { connectDB } from "@/lib/db";
import { Company } from "@/models/Company";
import { Question } from "@/models/Question";
import { slugify } from "@/lib/utils";
import { TAGS, clearCache } from "@/lib/cache";

async function guard() {
  const user = await getSession();
  if (!user || !emailIsAdmin(user.email)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return rateLimit([[RULES.admin, user.userId]]);
}

export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const { name, slug, logoUrl } = await req.json();
  if (!name) return NextResponse.json({ error: "name required" }, { status: 400 });
  await connectDB();
  const finalSlug = slugify(slug || name);
  const count = await Company.countDocuments({});
  const doc = await Company.findOneAndUpdate(
    { slug: finalSlug },
    { $set: { name, logoUrl: logoUrl ?? "" }, $setOnInsert: { order: count } },
    { upsert: true, new: true }
  );
  // the list, the names shown in each problem's panel, and the home page's company count
  await clearCache([TAGS.companyList, TAGS.companyNames, TAGS.stats]);
  return NextResponse.json(doc);
}

export async function PATCH(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const { slug, name, logoUrl } = await req.json();
  if (!slug) return NextResponse.json({ error: "slug required" }, { status: 400 });
  await connectDB();
  const set: Record<string, unknown> = {};
  if (name !== undefined) set.name = name;
  if (logoUrl !== undefined) set.logoUrl = logoUrl;
  await Company.updateOne({ slug }, { $set: set });
  await clearCache([TAGS.companyList, TAGS.companyNames]);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const slug = new URL(req.url).searchParams.get("slug");
  if (!slug) return NextResponse.json({ error: "slug required" }, { status: 400 });
  await connectDB();
  await Promise.all([Company.deleteOne({ slug }), Question.deleteMany({ company: slug })]);
  // its questions are gone too, which changes the ranking, other problems' panels and the counts
  await clearCache([TAGS.companyList, TAGS.companyNames, TAGS.questions]);
  return NextResponse.json({ ok: true });
}
