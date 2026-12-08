import { NextResponse } from "next/server";
import { emailIsAdmin } from "@/lib/auth";
import { getSession } from "@/lib/session";
import { RULES, rateLimit } from "@/lib/rate-limit";
import { connectDB } from "@/lib/db";
import { Thought } from "@/models/Thought";
import { TAGS, clearCache } from "@/lib/cache";

async function guard() {
  const user = await getSession();
  if (!user || !emailIsAdmin(user.email)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return rateLimit([[RULES.admin, user.userId]]);
}

export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const { text, category, author, isFeatured } = await req.json();
  if (!text) return NextResponse.json({ error: "text required" }, { status: 400 });
  await connectDB();
  if (isFeatured) await Thought.updateMany({}, { $set: { isFeatured: false } });
  const doc = await Thought.create({
    text,
    category: category || "Motivation",
    author: author || "The Dreamer",
    isFeatured: Boolean(isFeatured),
  });
  await clearCache([TAGS.thoughts]);
  return NextResponse.json(doc);
}

export async function PATCH(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const { id, isFeatured, text, category } = await req.json();
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  await connectDB();
  if (isFeatured) await Thought.updateMany({}, { $set: { isFeatured: false } });
  const set: Record<string, unknown> = {};
  if (text !== undefined) set.text = text;
  if (category !== undefined) set.category = category;
  if (isFeatured !== undefined) set.isFeatured = Boolean(isFeatured);
  await Thought.updateOne({ _id: id }, { $set: set });
  await clearCache([TAGS.thoughts]);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  await connectDB();
  await Thought.findByIdAndDelete(id);
  await clearCache([TAGS.thoughts]);
  return NextResponse.json({ ok: true });
}
