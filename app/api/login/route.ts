import { NextResponse } from "next/server";
import { token } from "@/lib/server";
export async function POST(req: Request) {
  const { password } = await req.json().catch(() => ({}));
  if (!process.env.APP_ACCESS_PASSWORD || password !== process.env.APP_ACCESS_PASSWORD) return NextResponse.json({ error: "Password errata" }, { status: 401 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set("auth", token(), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30 });
  return res;
}
