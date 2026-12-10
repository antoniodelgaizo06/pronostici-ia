import { NextResponse } from "next/server";
import { authed, sb } from "@/lib/server";
import { buildAnalysis } from "@/lib/analysis";
import type { Fx } from "@/lib/types";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await authed())) return NextResponse.json({ error: "auth" }, { status: 401 });
  const id = Number((await params).id), db = sb();
  const force = new URL(req.url).searchParams.get("refresh") === "1";
  try {
    if (!force) {
      const { data: hit } = await db.from("match_analyses").select("analysis").eq("fixture_id", id).maybeSingle();
      if (hit) return NextResponse.json(hit.analysis);
    }
    const { data: rows } = await db.from("daily_fixtures").select("data");
    const f: Fx | undefined = (rows || []).flatMap((r: any) => r.data).find((x: Fx) => x.id === id);
    if (!f) return NextResponse.json({ error: "Partita non presente nel palinsesto: aggiorna la lista." }, { status: 404 });
    const analysis = await buildAnalysis(f);
    await db.from("match_analyses").upsert({ fixture_id: id, analysis });
    return NextResponse.json(analysis);
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
