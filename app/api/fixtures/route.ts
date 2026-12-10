import { NextResponse } from "next/server";
import { LEAGUES, addDays, af, authed, romeDay, sb, slim } from "@/lib/server";
import type { Fx } from "@/lib/types";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  if (!(await authed())) return NextResponse.json({ error: "auth" }, { status: 401 });
  try {
    const force = new URL(req.url).searchParams.get("refresh") === "1";
    const db = sb(), t = romeDay(), days: any[] = [];
    const dates = Array.from({ length: 7 }, (_, i) => addDays(t, i));
    for (const date of dates) {
      const { data: row } = await db.from("daily_fixtures").select("*").eq("date", date).maybeSingle();
      let fx: Fx[] = row?.data ?? [], at: string = row?.updated_at;
      if (force || !row || Date.now() - Date.parse(row.updated_at) > 12 * 36e5) {
        const res = await af(`/fixtures?date=${date}&timezone=Europe/Rome`);
        fx = res.filter((x) => LEAGUES.includes(x.league.id)).map(slim).sort((a, b) => a.date.localeCompare(b.date));
        at = new Date().toISOString();
        await db.from("daily_fixtures").upsert({ date, data: fx, updated_at: at });
      }
      days.push({ date, updated_at: at, fixtures: fx });
    }
    const ids = days.flatMap((d) => d.fixtures.map((f: Fx) => f.id));
    const { data: an } = ids.length ? await db.from("match_analyses").select("fixture_id").in("fixture_id", ids) : { data: [] };
    const ready = new Set((an || []).map((a: any) => a.fixture_id));
    days.forEach((d) => d.fixtures.forEach((f: Fx) => (f.ready = ready.has(f.id))));
    return NextResponse.json({ days });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
