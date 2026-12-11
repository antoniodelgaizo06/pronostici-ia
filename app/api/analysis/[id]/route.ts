import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { calculatePoisson, poissonOverProb } from "@/lib/math";
import type { Analysis, Fx, OddsPair, PlayerXI, TS, TeamLineup } from "@/lib/types";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

type JsonObj = Record<string, unknown>;
const asObj = (v: unknown): JsonObj => (v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObj) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const toNum = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = parseFloat(v.trim().replace(",", ".").replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const toOdd = (v: unknown): number | null => {
  const n = toNum(v);
  return n != null && n > 1.01 && n < 250 ? Math.round(n * 100) / 100 : null;
};

function buildOddPair(apiOdd: number | null | undefined, aiRaw: unknown, fallback = 1.85): OddsPair {
  const r = asObj(aiRaw);
  const aiSnai = toOdd(r.snai ?? r.SNAI);
  const aiEplay = toOdd(r.eplay24 ?? r["e-play24"] ?? r.EPlay24 ?? r["E-Play24"]);
  const base = apiOdd ?? aiSnai ?? aiEplay ?? fallback;
  const eplay = aiEplay && Math.abs(aiEplay - base) <= 0.22 ? aiEplay : Math.round((base + 0.03) * 100) / 100;
  return { snai: base, eplay24: eplay };
}

function extractJson(text: string): JsonObj {
  const clean = text.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const s = clean.indexOf("{");
  const e = clean.lastIndexOf("}");
  if (s === -1 || e <= s) throw new Error("JSON IA non valido.");
  return asObj(JSON.parse(clean.slice(s, e + 1)));
}

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? createClient(url, key) : null;
}

async function fetchApiFootball(path: string): Promise<unknown[] | null> {
  const direct = process.env.API_FOOTBALL_KEY || process.env.APISPORTS_KEY || process.env.API_SPORTS_KEY || process.env.FOOTBALL_API_KEY;
  const rapid = process.env.RAPIDAPI_KEY;
  if (!direct && !rapid) return null;
  const url = direct ? `https://v3.football.api-sports.io${path}` : `https://api-football-v1.p.rapidapi.com/v3${path}`;
  const headers: Record<string, string> = direct
    ? { "x-apisports-key": direct }
    : { "x-rapidapi-key": rapid!, "x-rapidapi-host": "api-football-v1.p.rapidapi.com" };
  try {
    const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(6500) });
    if (!res.ok) return null;
    const json = asObj(await res.json());
    return Array.isArray(json.response) && json.response.length ? json.response : null;
  } catch {
    return null;
  }
}

async function findFixtureFallback(sb: ReturnType<typeof getSupabase>, req: NextRequest, id: number): Promise<Fx | null> {
  if (sb) {
    for (const table of ["days", "fixtures", "schedule"]) {
      try {
        const { data } = await sb.from(table).select("*");
        for (const row of asArr(data)) {
          const r = asObj(row);
          for (const item of Array.isArray(r.fixtures) ? r.fixtures : [r]) {
            const f = asObj(item);
            if (Number(f.id) === id && f.h && f.a) return f as unknown as Fx;
          }
        }
      } catch {}
    }
  }
  try {
    const res = await fetch(`${req.nextUrl.origin}/api/fixtures`, {
      headers: { cookie: req.headers.get("cookie") || "" },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const json = asObj(await res.json());
      for (const day of asArr(json.days)) {
        for (const fx of asArr(asObj(day).fixtures)) {
          const f = asObj(fx);
          if (Number(f.id) === id && f.h && f.a) return f as unknown as Fx;
        }
      }
    }
  } catch {}
  return null;
}

type MarketOdds = {
  mw: Record<string, number>;
  dc: Record<string, number>;
  ou25: Record<string, number>;
  gg: Record<string, number>;
  source: string;
};

function extractMarketOdds(oddsRaw: unknown[] | null): MarketOdds {
  const out: MarketOdds = { mw: {}, dc: {}, ou25: {}, gg: {}, source: "none" };
  if (!oddsRaw?.length) return out;
  const bookmakers = asArr(asObj(oddsRaw[0]).bookmakers).map(asObj);
  if (!bookmakers.length) return out;

  const snai = bookmakers.find((b) => String(b.name || "").toLowerCase().includes("snai"));
  const chosen = snai ? [snai] : bookmakers;
  out.source = snai ? "SNAI" : `Media ${chosen.length} bookmaker`;

  const acc: Record<string, number[]> = {};
  const push = (k: string, v: number | null) => {
    if (!v) return;
    if (!acc[k]) acc[k] = [];
    acc[k].push(v);
  };

  for (const bm of chosen) {
    for (const bRaw of asArr(bm.bets)) {
      const b = asObj(bRaw);
      const name = String(b.name || "").toLowerCase();
      for (const vRaw of asArr(b.values)) {
        const v = asObj(vRaw);
        const label = String(v.value || "").trim();
        const o = toOdd(v.odd);
        if (!o) continue;

        if (b.id === 1 || name === "match winner") {
          if (label === "Home" || label === "1") push("mw:1", o);
          else if (label === "Draw" || label === "X") push("mw:X", o);
          else if (label === "Away" || label === "2") push("mw:2", o);
        } else if (b.id === 12 || name.includes("double chance")) {
          if (label.includes("Home/Draw") || label === "1X") push("dc:1X", o);
          else if (label.includes("Draw/Away") || label === "X2") push("dc:X2", o);
          else if (label.includes("Home/Away") || label === "12") push("dc:12", o);
        } else if (b.id === 5 || name.includes("goals over/under")) {
          if (label === "Over 2.5") push("ou25:Over", o);
          else if (label === "Under 2.5") push("ou25:Under", o);
        } else if (b.id === 8 || name.includes("both teams score")) {
          if (label === "Yes") push("gg:Gol", o);
          else if (label === "No") push("gg:NoGol", o);
        }
      }
    }
  }

  const avg = (arr?: number[]) =>
    arr && arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : null;

  for (const [k, vals] of Object.entries(acc)) {
    const m = avg(vals);
    if (!m) continue;
    const [grp, key] = k.split(":");
    if (grp === "mw") out.mw[key] = m;
    else if (grp === "dc") out.dc[key] = m;
    else if (grp === "ou25") out.ou25[key] = m;
    else if (grp === "gg") out.gg[key] = m;
  }
  return out;
}

function buildApiStats(fixtures: unknown[] | null, teamId: number) {
  if (!fixtures?.length) return null;
  const fin = fixtures.filter((x) => {
    const st = asObj(asObj(x).fixture).status;
    return ["FT", "AET", "PEN"].includes(String(asObj(st).short || ""));
  });
  if (!fin.length) return null;
  const form: string[] = [];
  let gf = 0, ga = 0;
  for (const item of fin.slice(0, 5)) {
    const m = asObj(item);
    const isH = toNum(asObj(asObj(m.teams).home).id) === teamId;
    const g = asObj(m.goals);
    const s = Number(isH ? g.home : g.away) || 0;
    const c = Number(isH ? g.away : g.home) || 0;
    gf += s; ga += c;
    form.push(s > c ? "V" : s < c ? "P" : "N");
  }
  const n = fin.slice(0, 5).length || 1;
  const lastId = toNum(asObj(asObj(fin[0]).fixture).id);
  return { form: form.reverse(), gol: Math.round((gf / n) * 100) / 100, subiti: Math.round((ga / n) * 100) / 100, lastId };
}

function mapLineupEntry(raw: unknown, coachFallback = "Allenatore"): TeamLineup {
  const e = asObj(raw);
  return {
    modulo: String(e.formation || "4-3-3"),
    allenatore: String(asObj(e.coach).name || coachFallback),
    titolari: asArr(e.startXI).slice(0, 11).map((x, idx) => {
      const p = asObj(asObj(x).player);
      return {
        num: toNum(p.number) ?? idx + 1,
        nome: String(p.name || "Titolare"),
        pos: String(p.pos || "C").toUpperCase(),
      };
    }),
  };
}

async function fetchLastMatchLineup(lastFixtureId: number | null | undefined, teamId: number, coachFb: string): Promise<TeamLineup | null> {
  if (!lastFixtureId || !teamId) return null;
  const raw = await fetchApiFootball(`/fixtures/lineups?fixture=${lastFixtureId}`);
  if (!raw?.length) return null;
  const entry = raw.find((l) => toNum(asObj(asObj(l).team).id) === teamId);
  if (!entry) return null;
  const mapped = mapLineupEntry(entry, coachFb);
  return mapped.titolari.length >= 11 ? mapped : null;
}

function parseSquad(raw: unknown[] | null): PlayerXI[] {
  if (!raw?.length) return [];
  const mapPos = (p: string) => {
    const u = p.toUpperCase();
    if (u.startsWith("G")) return "P";
    if (u.startsWith("D")) return "D";
    if (u.startsWith("M")) return "C";
    return "A";
  };
  return asArr(asObj(raw[0]).players)
    .map((item, idx) => {
      const p = asObj(item);
      return { num: toNum(p.number) ?? idx + 1, nome: String(p.name || "").trim(), pos: mapPos(String(p.position || "M")) };
    })
    .filter((p) => p.nome.length > 0);
}

function parseApiInjuries(raw: unknown[] | null, homeId: number, awayId: number) {
  const h: string[] = [];
  const a: string[] = [];
  for (const item of asArr(raw)) {
    const r = asObj(item);
    const tid = toNum(asObj(r.team).id);
    const name = String(asObj(r.player).name || "").trim();
    const reason = String(asObj(r.player).reason || asObj(r.player).type || "Indisponibile").trim();
    if (!name) continue;
    const label = `${name} (${reason})`;
    if (tid === homeId && !h.includes(label)) h.push(label);
    else if (tid === awayId && !a.includes(label)) a.push(label);
  }
  return { h, a };
}

function parseCoach(raw: unknown[] | null): string {
  if (!raw?.length) return "";
  for (const item of raw) {
    const c = asObj(item);
    if (asArr(c.career).some((st) => asObj(st).end == null) && c.name) return String(c.name);
  }
  return String(asObj(raw[0]).name || "");
}

async function discoverModels(apiKey: string): Promise<string[]> {
  const fb = ["gemini-2.5-flash", "gemini-2.0-flash"];
  const bad = ["lite", "tts", "audio", "image", "vision", "embedding", "aqa", "robotics", "computer"];
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!res.ok) return fb;
    const list = asArr(asObj(await res.json()).models)
      .map(asObj)
      .filter((m) => {
        const methods = asArr(m.supportedGenerationMethods).map(String);
        const name = String(m.name || "").toLowerCase();
        return methods.includes("generateContent") && name.includes("flash") && !bad.some((b) => name.includes(b));
      })
      .map((m) => String(m.name || "").replace(/^models\//, ""));
    if (!list.length) return fb;
    const prio = ["gemini-2.5-flash", "gemini-3.8-flash", "gemini-3.5-flash", "gemini-3-flash", "gemini-2.0-flash"];
    list.sort((a, b) => {
      const ia = prio.findIndex((p) => a.includes(p));
      const ib = prio.findIndex((p) => b.includes(p));
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    return Array.from(new Set(list));
  } catch {
    return fb;
  }
}

async function callGemini(apiKey: string, model: string, prompt: string, withSearch: boolean): Promise<JsonObj> {
  const cfg: Record<string, unknown> = { temperature: 0.15 };
  if (model.includes("2.5")) cfg.thinkingConfig = { thinkingBudget: 0 };
  if (!withSearch) cfg.responseMimeType = "application/json";
  const body: Record<string, unknown> = { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: cfg };
  if (withSearch) body.tools = [{ google_search: {} }];

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(18000),
  });
  if (!res.ok) throw new Error(`${model} (${res.status})`);
  const data = asObj(await res.json());
  const parts = asArr(asObj(asObj(asArr(data.candidates)[0]).content).parts);
  const txt = parts.map(asObj).filter((p) => typeof p.text === "string" && !p.thought).map((p) => String(p.text)).join("\n");
  if (!txt) throw new Error(`${model}: vuoto`);
  return extractJson(txt);
}

async function runAiWithFallback(apiKey: string, models: string[], prompt: string): Promise<{ data: JsonObj; grounded: boolean }> {
  for (const model of models.slice(0, 4)) {
    try {
      const data = await callGemini(apiKey, model, prompt, true);
      return { data, grounded: true };
    } catch {}
  }
  for (const model of models.slice(0, 3)) {
    try {
      const data = await callGemini(apiKey, model, prompt, false);
      return { data, grounded: false };
    } catch {}
  }
  return { data: {}, grounded: false };
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (process.env.APP_PASSWORD && req.cookies.getAll().length === 0) {
      return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
    }
    const { id } = await context.params;
    const fixtureId = Number(id);
    if (!Number.isFinite(fixtureId) || fixtureId <= 0) {
      return NextResponse.json({ error: "ID partita non valido" }, { status: 400 });
    }
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) return NextResponse.json({ error: "GEMINI_API_KEY mancante." }, { status: 500 });

    const refresh = req.nextUrl.searchParams.get("refresh") === "1";
    const sb = getSupabase();
    if (sb && !refresh) {
      try {
        const { data: cached } = await sb.from("analyses").select("data").eq("fixture_id", fixtureId).maybeSingle();
        if (cached?.data?.deep_v2 === true && cached?.data?.ai) return NextResponse.json(cached.data);
      } catch {}
    }

    let found: Fx | null = null;
    const fxRaw = await fetchApiFootball(`/fixtures?id=${fixtureId}`);
    if (fxRaw?.length) {
      const item = asObj(fxRaw[0]);
      const fx = asObj(item.fixture);
      const lg = asObj(item.league);
      const tm = asObj(item.teams);
      const h = asObj(tm.home);
      const a = asObj(tm.away);
      const g = asObj(item.goals);
      found = {
        id: Number(fx.id) || fixtureId,
        date: String(fx.date || ""),
        st: String(asObj(fx.status).short || "NS"),
        lg: { id: Number(lg.id) || 0, name: String(lg.name || ""), logo: String(lg.logo || ""), season: Number(lg.season) || 2026 },
        h: { id: Number(h.id) || 0, name: String(h.name || ""), logo: String(h.logo || ""), g: toNum(g.home) },
        a: { id: Number(a.id) || 0, name: String(a.name || ""), logo: String(a.logo || ""), g: toNum(g.away) },
        ready: true,
      };
    } else {
      found = await findFixtureFallback(sb, req, fixtureId);
    }

    if (!found?.h?.name || !found?.a?.name) {
      return NextResponse.json({ error: "Partita non trovata. Torna alla Home e premi Aggiorna lista." }, { status: 404 });
    }
    const fixture: Fx = found;

    const [lineupsRaw, homeLast, awayLast, oddsRaw, squadHRaw, squadARaw, injuriesRaw, coachHRaw, coachARaw, models] = await Promise.all([
      fetchApiFootball(`/fixtures/lineups?fixture=${fixtureId}`),
      fixture.h.id ? fetchApiFootball(`/fixtures?team=${fixture.h.id}&last=5`) : Promise.resolve(null),
      fixture.a.id ? fetchApiFootball(`/fixtures?team=${fixture.a.id}&last=5`) : Promise.resolve(null),
      fetchApiFootball(`/odds?fixture=${fixtureId}`),
      fixture.h.id ? fetchApiFootball(`/players/squads?team=${fixture.h.id}`) : Promise.resolve(null),
      fixture.a.id ? fetchApiFootball(`/players/squads?team=${fixture.a.id}`) : Promise.resolve(null),
      fetchApiFootball(`/injuries?fixture=${fixtureId}`),
      fixture.h.id ? fetchApiFootball(`/coachs?team=${fixture.h.id}`) : Promise.resolve(null),
      fixture.a.id ? fetchApiFootball(`/coachs?team=${fixture.a.id}`) : Promise.resolve(null),
      discoverModels(apiKey),
    ]);

    const mktOdds = extractMarketOdds(oddsRaw);
    const apiH = buildApiStats(homeLast, fixture.h.id);
    const apiA = buildApiStats(awayLast, fixture.a.id);
    const squadH = parseSquad(squadHRaw);
    const squadA = parseSquad(squadARaw);
    const apiInj = parseApiInjuries(injuriesRaw, fixture.h.id, fixture.a.id);
    const coachH = parseCoach(coachHRaw);
    const coachA = parseCoach(coachARaw);

    const [lastLineupH, lastLineupA] = await Promise.all([
      fetchLastMatchLineup(apiH?.lastId, fixture.h.id, coachH || "Tecnico"),
      fetchLastMatchLineup(apiA?.lastId, fixture.a.id, coachA || "Tecnico"),
    ]);

    let officialLineups: { ufficiali: boolean; h: TeamLineup; a: TeamLineup } | undefined;
    if (Array.isArray(lineupsRaw) && lineupsRaw.length >= 2) {
      const hE = lineupsRaw.find((l) => toNum(asObj(asObj(l).team).id) === fixture.h.id) || lineupsRaw[0];
      const aE = lineupsRaw.find((l) => toNum(asObj(asObj(l).team).id) === fixture.a.id) || lineupsRaw[1];
      officialLineups = {
        ufficiali: true,
        h: mapLineupEntry(hE, coachH || "Allenatore"),
        a: mapLineupEntry(aE, coachA || "Allenatore"),
      };
    }

    const baseRosterH = lastLineupH?.titolari.length ? lastLineupH.titolari : squadH;
    const baseRosterA = lastLineupA?.titolari.length ? lastLineupA.titolari : squadA;

    const prompt = `Analista calcistico italiano. Oggi è Dicembre 2026 (stagione 2026/2027). Cerca su Google Search: "probabili formazioni ${fixture.h.name} ${fixture.a.name} dicembre 2026" e quote SNAI / E-Play24.
Dati reali API-Football 2026/2027:
- Casa (${fixture.h.name}, All. ${coachH || lastLineupH?.allenatore || "cerca"}): Stats ${JSON.stringify(apiH)}, Ultimo XI reale: ${JSON.stringify(baseRosterH.slice(0, 15))}, Indisponibili: ${JSON.stringify(apiInj.h)}
- Trasferta (${fixture.a.name}, All. ${coachA || lastLineupA?.allenatore || "cerca"}): Stats ${JSON.stringify(apiA)}, Ultimo XI reale: ${JSON.stringify(baseRosterA.slice(0, 15))}, Indisponibili: ${JSON.stringify(apiInj.a)}
- Quote live rilevate (${mktOdds.source}): 1X2=${JSON.stringify(mktOdds.mw)}, DC=${JSON.stringify(mktOdds.dc)}, O/U2.5=${JSON.stringify(mktOdds.ou25)}, GG=${JSON.stringify(mktOdds.gg)}

USA SOLO GIOCATORI DELLA STAGIONE 2026/2027. Restituisci SOLO JSON valido senza markdown:
{
  "stats": {
    "h": { "form": ["V","N","V","P","V"], "gol": 1.6, "subiti": 1.1, "corner": 5.4, "corner_conc": 4.2, "tiri": 13.5, "porta": 4.8 },
    "a": { "form": ["P","V","N","V","N"], "gol": 1.3, "subiti": 1.2, "corner": 4.7, "corner_conc": 4.9, "tiri": 11.8, "porta": 4.1 }
  },
  "infortuni": { "h": ["Giocatore (motivo)"], "a": ["Giocatore (motivo)"] },
  "formazioni": {
    "h": { "modulo": "${lastLineupH?.modulo || "4-3-3"}", "allenatore": "${coachH || lastLineupH?.allenatore || "Allenatore"}", "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }] },
    "a": { "modulo": "${lastLineupA?.modulo || "4-2-3-1"}", "allenatore": "${coachA || lastLineupA?.allenatore || "Allenatore"}", "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }] }
  },
  "pronostico_principale": { "segno": "1", "fiducia": 65, "quote": { "snai": ${mktOdds.mw["1"] ?? 2.10}, "eplay24": ${(mktOdds.mw["1"] ?? 2.10) + 0.03} } },
  "mercati_gol": {
    "over_under_2_5": { "scelta": "Over", "fiducia": 62, "quote": { "snai": ${mktOdds.ou25.Over ?? 1.85}, "eplay24": ${(mktOdds.ou25.Over ?? 1.85) + 0.03} } },
    "gol_nogol": { "scelta": "Gol", "fiducia": 64, "quote": { "snai": ${mktOdds.gg.Gol ?? 1.75}, "eplay24": ${(mktOdds.gg.Gol ?? 1.75) + 0.03} } }
  },
  "mercati_corner": { "stima": 10.0, "linea": 9.5, "scelta": "Over", "fiducia": 65, "quote": { "snai": 1.80, "eplay24": 1.83 } },
  "stima_tiri": {
    "casa_totali": 14, "trasferta_totali": 11, "casa_porta": 5, "trasferta_porta": 4,
    "totale_match": 25, "linea_totali": 23.5, "scelta_totali": "Over", "fiducia_totali": 67, "quote_totali": { "snai": 1.82, "eplay24": 1.85 },
    "totale_porta": 9, "linea_porta": 8.5, "scelta_porta": "Over", "fiducia_porta": 65, "quote_porta": { "snai": 1.85, "eplay24": 1.88 }
  },
  "tiratori": [{ "giocatore": "Nome", "squadra": "${fixture.h.name}", "mercato": "Over 1.5 Tiri", "fiducia": 71, "quote": { "snai": 1.75, "eplay24": 1.78 }, "motivo": "Media tiri 2026/2027." }],
  "risultato_esatto": { "principale": "2-1", "alternativo": "1-1", "quote_principale": { "snai": 8.5, "eplay24": 8.75 }, "quote_alternativo": { "snai": 6.5, "eplay24": 6.75 } },
  "analisi_tattica": "Analisi tattica 2026/2027 (4-5 righe)."
}`;

    const { data: ai, grounded } = await runAiWithFallback(apiKey, models, prompt);
    const sObj = asObj(ai.stats);
    const hR = asObj(sObj.h);
    const aR = asObj(sObj.a);
    const parseForm = (arr: unknown, fb?: string[]) => {
      if (fb && fb.length >= 3) return fb;
      const v = asArr(arr).map((x) => String(x).toUpperCase().trim()).filter((x) => ["V", "N", "P"].includes(x)).slice(0, 5);
      return v.length ? v : ["V", "N", "V", "N", "P"];
    };

    const statsH: TS = {
      form: parseForm(hR.form, apiH?.form),
      gol: apiH?.gol ?? toNum(hR.gol) ?? 1.4,
      subiti: apiH?.subiti ?? toNum(hR.subiti) ?? 1.2,
      corner: toNum(hR.corner) ?? 5.1,
      corner_conc: toNum(hR.corner_conc) ?? 4.6,
      tiri: toNum(hR.tiri) ?? 12.8,
      porta: toNum(hR.porta) ?? 4.4,
    };
    const statsA: TS = {
      form: parseForm(aR.form, apiA?.form),
      gol: apiA?.gol ?? toNum(aR.gol) ?? 1.2,
      subiti: apiA?.subiti ?? toNum(aR.subiti) ?? 1.3,
      corner: toNum(aR.corner) ?? 4.7,
      corner_conc: toNum(aR.corner_conc) ?? 4.9,
      tiri: toNum(aR.tiri) ?? 11.4,
      porta: toNum(aR.porta) ?? 4.0,
    };

    const poisson = calculatePoisson(statsH.gol, statsH.subiti, statsA.gol, statsA.subiti);

    const resolveLineup = (aiRaw: unknown, lastReal: TeamLineup | null, squad: PlayerXI[], coachFb: string): TeamLineup => {
      if (!grounded && lastReal && lastReal.titolari.length >= 11) {
        return { ...lastReal, allenatore: coachFb || lastReal.allenatore };
      }
      const r = asObj(aiRaw);
      const parsed: PlayerXI[] = asArr(r.titolari)
        .map((item, idx) => {
          const p = asObj(item);
          return {
            num: toNum(p.num) ?? idx + 1,
            nome: String(p.nome || p.name || "").trim(),
            pos: String(p.pos || "C").trim().toUpperCase(),
          };
        })
        .filter((p) => p.nome.length > 0);

      const pool = squad.length >= 11 ? squad : lastReal?.titolari || [];
      if (pool.length >= 11) {
        const valid: PlayerXI[] = [];
        for (const p of parsed) {
          const last = p.nome.toLowerCase().split(/\s+/).pop() || "";
          if (last.length < 3) continue;
          const match = pool.find((s) => s.nome.toLowerCase().includes(last));
          if (match && !valid.some((v) => v.nome === match.nome)) {
            valid.push({ num: match.num, nome: match.nome, pos: p.pos || match.pos });
          }
        }
        const fallbackXI = lastReal?.titolari.length ? lastReal.titolari : pool;
        for (const f of fallbackXI) {
          if (valid.length >= 11) break;
          if (!valid.some((x) => x.nome === f.nome)) valid.push(f);
        }
        return {
          modulo: String(r.modulo || lastReal?.modulo || "4-3-3").trim(),
          allenatore: String(coachFb || lastReal?.allenatore || r.allenatore || "Tecnico").trim(),
          titolari: valid.slice(0, 11),
        };
      }

      if (lastReal && lastReal.titolari.length >= 11) return lastReal;
      return {
        modulo: String(r.modulo || "4-3-3").trim(),
        allenatore: String(coachFb || r.allenatore || "Tecnico").trim(),
        titolari: parsed.slice(0, 11),
      };
    };

    const fRaw = asObj(ai.formazioni);
    const finalLineups = officialLineups || {
      ufficiali: false,
      h: resolveLineup(fRaw.h, lastLineupH, squadH, coachH),
      a: resolveLineup(fRaw.a, lastLineupA, squadA, coachA),
    };

    const iRaw = asObj(ai.infortuni);
    const injH = apiInj.h.length ? apiInj.h : grounded && asArr(iRaw.h).length ? asArr(iRaw.h).map(String) : ["Nessun indisponibile segnalato"];
    const injA = apiInj.a.length ? apiInj.a : grounded && asArr(iRaw.a).length ? asArr(iRaw.a).map(String) : ["Nessun indisponibile segnalato"];

    const mainR = asObj(ai.pronostico_principale);
    const sign = String(mainR.segno || (poisson.prob1 >= 52 ? "1" : poisson.prob2 >= 52 ? "2" : "1X")).trim();
    const realMainOdd =
      mktOdds.mw[sign] ??
      mktOdds.dc[sign] ??
      (sign === "1X" && mktOdds.mw["1"] && mktOdds.mw["X"]
        ? Math.round((1 / (1 / mktOdds.mw["1"] + 1 / mktOdds.mw["X"])) * 100) / 100
        : sign === "X2" && mktOdds.mw["2"] && mktOdds.mw["X"]
        ? Math.round((1 / (1 / mktOdds.mw["2"] + 1 / mktOdds.mw["X"])) * 100) / 100
        : null);

    const gRaw = asObj(ai.mercati_gol);
    const ouR = asObj(gRaw.over_under_2_5);
    const ouChoice = String(ouR.scelta || (poisson.over25 >= 50 ? "Over" : "Under"));
    const realOuOdd = ouChoice.toLowerCase().startsWith("under") ? mktOdds.ou25.Under : mktOdds.ou25.Over;

    const ggR = asObj(gRaw.gol_nogol);
    const ggChoice = String(ggR.scelta || (poisson.gol >= 50 ? "Gol" : "NoGol"));
    const realGgOdd = ggChoice.toLowerCase().startsWith("no") ? mktOdds.gg.NoGol : mktOdds.gg.Gol;

    const cRaw = asObj(ai.mercati_corner);
    const shRaw = asObj(ai.stima_tiri);
    const exRaw = asObj(ai.risultato_esatto);

    const estC = toNum(cRaw.stima) ?? Math.round((statsH.corner + statsA.corner) * 10) / 10;
    const linC = toNum(cRaw.linea) ?? Math.floor(estC) + 0.5;
    const cProb = poissonOverProb(estC, linC);

    const cTot = toNum(shRaw.casa_totali) ?? Math.round(statsH.tiri);
    const tTot = toNum(shRaw.trasferta_totali) ?? Math.round(statsA.tiri);
    const mTot = toNum(shRaw.totale_match) ?? cTot + tTot;
    const lTot = toNum(shRaw.linea_totali) ?? mTot - 0.5;

    const cPor = toNum(shRaw.casa_porta) ?? Math.round(statsH.porta);
    const tPor = toNum(shRaw.trasferta_porta) ?? Math.round(statsA.porta);
    const mPor = toNum(shRaw.totale_porta) ?? cPor + tPor;
    const lPor = toNum(shRaw.linea_porta) ?? mPor - 0.5;

    const fallbackShooters = [
      ...finalLineups.h.titolari.filter((p) => p.pos === "A").slice(0, 1).map((p) => ({
        giocatore: p.nome, squadra: fixture.h.name, mercato: "Over 1.5 Tiri", fiducia: 68,
        motivo: "Attaccante titolare stagione 2026/2027.", quote: { snai: 1.75, eplay24: 1.78 },
      })),
      ...finalLineups.a.titolari.filter((p) => p.pos === "A").slice(0, 1).map((p) => ({
        giocatore: p.nome, squadra: fixture.a.name, mercato: "Over 0.5 Tiri in porta", fiducia: 65,
        motivo: "Riferimento offensivo stagione 2026/2027.", quote: { snai: 1.85, eplay24: 1.88 },
      })),
    ];

    const aiShooters = grounded
      ? asArr(ai.tiratori).slice(0, 4).map((item) => {
          const t = asObj(item);
          return {
            giocatore: String(t.giocatore || "Attaccante"),
            squadra: String(t.squadra || fixture.h.name),
            mercato: String(t.mercato || "Over 0.5 Tiri in porta"),
            fiducia: toNum(t.fiducia) ?? 68,
            motivo: String(t.motivo || "Rendimento tiri 2026/2027."),
            quote: buildOddPair(null, t.quote, 1.85),
          };
        })
      : [];

    const analysis: Analysis = {
      deep_v2: true,
      fixture,
      stats: { h: statsH, a: statsA },
      injuries: { h: injH, a: injA },
      lineups: finalLineups,
      poisson,
      ai: {
        pronostico_principale: {
          segno: sign,
          fiducia: toNum(mainR.fiducia) ?? poisson.prob1X,
          quote: buildOddPair(realMainOdd, mainR.quote, 1.90),
        },
        mercati_gol: {
          over_under_2_5: {
            scelta: ouChoice,
            fiducia: toNum(ouR.fiducia) ?? Math.max(poisson.over25, poisson.under25),
            quote: buildOddPair(realOuOdd, ouR.quote, 1.85),
          },
          gol_nogol: {
            scelta: ggChoice,
            fiducia: toNum(ggR.fiducia) ?? Math.max(poisson.gol, poisson.nogol),
            quote: buildOddPair(realGgOdd, ggR.quote, 1.78),
          },
        },
        mercati_corner: {
          stima: estC,
          linea: linC,
          scelta: String(cRaw.scelta || (cProb >= 50 ? "Over" : "Under")),
          fiducia: toNum(cRaw.fiducia) ?? Math.max(cProb, 100 - cProb),
          quote: buildOddPair(null, cRaw.quote, 1.82),
        },
        stima_tiri: {
          casa_totali: cTot, trasferta_totali: tTot, casa_porta: cPor, trasferta_porta: tPor,
          totale_match: mTot, linea_totali: lTot, scelta_totali: String(shRaw.scelta_totali || "Over"),
          fiducia_totali: toNum(shRaw.fiducia_totali) ?? poissonOverProb(mTot, lTot),
          quote_totali: buildOddPair(null, shRaw.quote_totali, 1.83),
          totale_porta: mPor, linea_porta: lPor, scelta_porta: String(shRaw.scelta_porta || "Over"),
          fiducia_porta: toNum(shRaw.fiducia_porta) ?? poissonOverProb(mPor, lPor),
          quote_porta: buildOddPair(null, shRaw.quote_porta, 1.85),
        },
        tiratori: aiShooters.length ? aiShooters : fallbackShooters,
        risultato_esatto: {
          principale: String(exRaw.principale || poisson.risultatiEsatti[0]?.risultato || "2-1"),
          alternativo: String(exRaw.alternativo || poisson.risultatiEsatti[1]?.risultato || "1-1"),
          quote_principale: buildOddPair(null, exRaw.quote_principale, 8.25),
          quote_alternativo: buildOddPair(null, exRaw.quote_alternativo, 6.75),
        },
        analisi_tattica: String(
          ai.analisi_tattica ||
            `Analisi ${fixture.h.name} vs ${fixture.a.name} (${fixture.lg.name}) basata sui dati ufficiali della stagione 2026/2027, modello di Poisson (xG ${poisson.lambdaH} - ${poisson.lambdaA}) e quote live (${mktOdds.source}).`
        ),
      },
    };

    if (sb) {
      try {
        await sb.from("analyses").upsert({ fixture_id: fixtureId, data: analysis, updated_at: new Date().toISOString() });
      } catch {}
    }

    return NextResponse.json(analysis);
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Errore analisi." }, { status: 500 });
  }
}
