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

function oddPair(apiOdd: number | null | undefined, aiRaw: unknown, fb = 1.85): OddsPair {
  const r = asObj(aiRaw);
  const sAi = toOdd(r.snai ?? r.SNAI);
  const eAi = toOdd(r.eplay24 ?? r["e-play24"] ?? r.EPlay24 ?? r["E-Play24"]);
  const base = apiOdd ?? sAi ?? eAi ?? fb;
  const eplay = eAi && Math.abs(eAi - base) <= 0.25 ? eAi : Math.round((base + 0.03) * 100) / 100;
  return { snai: base, eplay24: eplay };
}

function extractJson(text: string): JsonObj {
  const clean = text.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const s = clean.indexOf("{");
  const e = clean.lastIndexOf("}");
  if (s === -1 || e <= s) throw new Error("Risposta IA non valida.");
  return asObj(JSON.parse(clean.slice(s, e + 1)));
}

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? createClient(url, key) : null;
}

let apiLimitReached = false;

async function fetchApiFootball(path: string): Promise<unknown[] | null> {
  if (apiLimitReached) return null;
  const direct = process.env.API_FOOTBALL_KEY || process.env.APISPORTS_KEY || process.env.API_SPORTS_KEY || process.env.FOOTBALL_API_KEY;
  const rapid = process.env.RAPIDAPI_KEY;
  if (!direct && !rapid) return null;
  const url = direct ? `https://v3.football.api-sports.io${path}` : `https://api-football-v1.p.rapidapi.com/v3${path}`;
  const headers: Record<string, string> = direct
    ? { "x-apisports-key": direct }
    : { "x-rapidapi-key": rapid!, "x-rapidapi-host": "api-football-v1.p.rapidapi.com" };
  try {
    const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const json = asObj(await res.json());
    const errs = asObj(json.errors);
    if (Object.keys(errs).length > 0) {
      apiLimitReached = true;
      return null;
    }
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

function extractMarketOdds(oddsRaw: unknown[] | null) {
  const out: { mw: Record<string, number>; dc: Record<string, number>; ou25: Record<string, number>; gg: Record<string, number> } = {
    mw: {}, dc: {}, ou25: {}, gg: {},
  };
  if (!oddsRaw?.length) return out;
  const bms = asArr(asObj(oddsRaw[0]).bookmakers).map(asObj);
  const snai = bms.find((b) => String(b.name || "").toLowerCase().includes("snai"));
  const chosen = snai ? [snai] : bms;
  const acc: Record<string, number[]> = {};
  const push = (k: string, v: number | null) => { if (v) (acc[k] ??= []).push(v); };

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
  for (const [k, vals] of Object.entries(acc)) {
    const m = Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100;
    const [grp, key] = k.split(":");
    if (grp === "mw") out.mw[key] = m;
    else if (grp === "dc") out.dc[key] = m;
    else if (grp === "ou25") out.ou25[key] = m;
    else if (grp === "gg") out.gg[key] = m;
  }
  return out;
}

function parseSquad(raw: unknown[] | null): PlayerXI[] {
  if (!raw?.length) return [];
  const mapPos = (p: string) => {
    const u = p.toUpperCase();
    return u.startsWith("G") ? "P" : u.startsWith("D") ? "D" : u.startsWith("M") ? "C" : "A";
  };
  return asArr(asObj(raw[0]).players)
    .map((item, idx) => {
      const p = asObj(item);
      return { num: toNum(p.number) ?? idx + 1, nome: String(p.name || "").trim(), pos: mapPos(String(p.position || "M")) };
    })
    .filter((p) => p.nome.length > 0);
}

async function discoverModels(apiKey: string): Promise<string[]> {
  const fallback = ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3-flash"];
  const bad = ["tts", "audio", "image", "vision", "embedding", "aqa", "robotics", "computer", "veo", "lyria", "imagen"];
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return fallback;
    const list = asArr(asObj(await res.json()).models)
      .map(asObj)
      .filter((m) => {
        const methods = asArr(m.supportedGenerationMethods).map(String);
        const name = String(m.name || "").toLowerCase();
        return methods.includes("generateContent") && name.includes("gemini") && !bad.some((b) => name.includes(b));
      })
      .map((m) => String(m.name || "").replace(/^models\//, ""));

    if (!list.length) return fallback;

    list.sort((a, b) => {
      const score = (s: string) => {
        let pts = 0;
        if (s.includes("flash")) pts += 50;
        if (!s.includes("lite")) pts += 20;
        if (s.includes("3.8")) pts += 15;
        else if (s.includes("3.5")) pts += 12;
        else if (s.includes("3")) pts += 10;
        return pts;
      };
      return score(b) - score(a);
    });

    return Array.from(new Set(list));
  } catch {
    return fallback;
  }
}

async function callGemini(apiKey: string, model: string, prompt: string, withSearch: boolean): Promise<JsonObj> {
  const cfg: Record<string, unknown> = { temperature: 0.1 };
  if (!withSearch) cfg.responseMimeType = "application/json";
  const body: Record<string, unknown> = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: cfg,
  };
  if (withSearch) body.tools = [{ google_search: {} }];

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(22000),
  });
  if (!res.ok) throw new Error(`${model} (${res.status})`);
  const data = asObj(await res.json());
  const parts = asArr(asObj(asObj(asArr(data.candidates)[0]).content).parts);
  const txt = parts.map(asObj).filter((p) => typeof p.text === "string" && !p.thought).map((p) => String(p.text)).join("\n");
  if (!txt) throw new Error(`${model}: vuoto`);
  return extractJson(txt);
}

async function runLiveSearch(apiKey: string, models: string[], prompt: string): Promise<JsonObj> {
  const errs: string[] = [];
  for (const m of models.slice(0, 4)) {
    try { return await callGemini(apiKey, m, prompt, true); } catch (e: unknown) { errs.push(e instanceof Error ? e.message : String(e)); }
  }
  for (const m of models.slice(0, 3)) {
    try { return await callGemini(apiKey, m, prompt, false); } catch (e: unknown) { errs.push(e instanceof Error ? e.message : String(e)); }
  }
  throw new Error(`Ricerca live non disponibile: ${errs.join(" | ")}`);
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

    apiLimitReached = false;
    let found = await findFixtureFallback(sb, req, fixtureId);
    if (!found) {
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
      }
    }

    if (!found?.h?.name || !found?.a?.name) {
      return NextResponse.json({ error: "Partita non trovata. Torna alla Home e premi Aggiorna lista." }, { status: 404 });
    }
    const fixture: Fx = found;

    const [oddsRaw, squadHRaw, squadARaw, models] = await Promise.all([
      fetchApiFootball(`/odds?fixture=${fixtureId}`),
      fixture.h.id ? fetchApiFootball(`/players/squads?team=${fixture.h.id}`) : Promise.resolve(null),
      fixture.a.id ? fetchApiFootball(`/players/squads?team=${fixture.a.id}`) : Promise.resolve(null),
      discoverModels(apiKey),
    ]);

    const mktOdds = extractMarketOdds(oddsRaw);
    const squadH = parseSquad(squadHRaw);
    const squadA = parseSquad(squadARaw);

    const dateLabel = fixture.date
      ? new Date(fixture.date).toLocaleDateString("it-IT", { timeZone: "Europe/Rome", day: "numeric", month: "long", year: "numeric" })
      : "11 dicembre 2026";

    const prompt = `Sei un analista calcistico italiano. Oggi è ${dateLabel} (stagione 2026/2027).
Cerca su Google Search le informazioni aggiornate ad oggi (${dateLabel}):
1) "probabili formazioni ${fixture.h.name} ${fixture.a.name} ${dateLabel}"
2) "quote ${fixture.h.name} ${fixture.a.name} snai"
3) "rosa ${fixture.h.name} 2026 2027" e "rosa ${fixture.a.name} 2026 2027"
${squadH.length ? `Rosa API ${fixture.h.name}: ${squadH.map((p) => p.nome).join(", ")}.` : ""}
${squadA.length ? `Rosa API ${fixture.a.name}: ${squadA.map((p) => p.nome).join(", ")}.` : ""}
${Object.keys(mktOdds.mw).length ? `Quote live API: 1X2=${JSON.stringify(mktOdds.mw)}, O/U2.5=${JSON.stringify(mktOdds.ou25)}, GG=${JSON.stringify(mktOdds.gg)}.` : ""}

REGOLA FONDAMENTALE: Verifica dai risultati web di oggi che ogni singolo titolare e tiratore giochi davvero in ${fixture.h.name} o ${fixture.a.name} a dicembre 2026 (scarta giocatori ceduti nelle estati 2024, 2025 o 2026) e usa le quote reali di oggi.
Restituisci SOLO JSON valido senza markdown:
{
  "stats": {
    "h": { "form": ["V","N","V","P","V"], "gol": 1.6, "subiti": 1.1, "corner": 5.4, "corner_conc": 4.2, "tiri": 13.5, "porta": 4.8 },
    "a": { "form": ["P","V","N","V","N"], "gol": 1.3, "subiti": 1.2, "corner": 4.7, "corner_conc": 4.9, "tiri": 11.8, "porta": 4.1 }
  },
  "infortuni": { "h": ["Giocatore (motivo)"], "a": ["Giocatore (motivo)"] },
  "formazioni": {
    "h": { "modulo": "4-3-3", "allenatore": "Nome Cognome", "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }] },
    "a": { "modulo": "4-2-3-1", "allenatore": "Nome Cognome", "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }] }
  },
  "pronostico_principale": { "segno": "1", "fiducia": 65, "quote": { "snai": 2.25, "eplay24": 2.28 } },
  "mercati_gol": {
    "over_under_2_5": { "scelta": "Over", "fiducia": 64, "quote": { "snai": 1.85, "eplay24": 1.88 } },
    "gol_nogol": { "scelta": "Gol", "fiducia": 66, "quote": { "snai": 1.75, "eplay24": 1.78 } }
  },
  "mercati_corner": { "stima": 10.0, "linea": 9.5, "scelta": "Over", "fiducia": 65, "quote": { "snai": 1.80, "eplay24": 1.83 } },
  "stima_tiri": {
    "casa_totali": 14, "trasferta_totali": 11, "casa_porta": 5, "trasferta_porta": 4,
    "totale_match": 25, "linea_totali": 23.5, "scelta_totali": "Over", "fiducia_totali": 67, "quote_totali": { "snai": 1.82, "eplay24": 1.85 },
    "totale_porta": 9, "linea_porta": 8.5, "scelta_porta": "Over", "fiducia_porta": 65, "quote_porta": { "snai": 1.85, "eplay24": 1.88 }
  },
  "tiratori": [{ "giocatore": "Nome Cognome", "squadra": "${fixture.h.name}", "mercato": "Over 1.5 Tiri", "fiducia": 70, "quote": { "snai": 1.75, "eplay24": 1.78 }, "motivo": "Rendimento tiri 2026/2027." }],
  "risultato_esatto": { "principale": "2-1", "alternativo": "1-1", "quote_principale": { "snai": 8.5, "eplay24": 8.75 }, "quote_alternativo": { "snai": 6.5, "eplay24": 6.75 } },
  "analisi_tattica": "Analisi tattica aggiornata ad oggi (4-5 righe)."
}`;

    const ai = await runLiveSearch(apiKey, models, prompt);
    const sObj = asObj(ai.stats);
    const hR = asObj(sObj.h);
    const aR = asObj(sObj.a);
    const parseForm = (arr: unknown) => {
      const v = asArr(arr).map((x) => String(x).toUpperCase().trim()).filter((x) => ["V", "N", "P"].includes(x)).slice(0, 5);
      return v.length ? v : ["V", "N", "V", "N", "P"];
    };

    const statsH: TS = {
      form: parseForm(hR.form),
      gol: toNum(hR.gol) ?? 1.45,
      subiti: toNum(hR.subiti) ?? 1.15,
      corner: toNum(hR.corner) ?? 5.2,
      corner_conc: toNum(hR.corner_conc) ?? 4.5,
      tiri: toNum(hR.tiri) ?? 13.0,
      porta: toNum(hR.porta) ?? 4.5,
    };
    const statsA: TS = {
      form: parseForm(aR.form),
      gol: toNum(aR.gol) ?? 1.25,
      subiti: toNum(aR.subiti) ?? 1.25,
      corner: toNum(aR.corner) ?? 4.7,
      corner_conc: toNum(aR.corner_conc) ?? 4.9,
      tiri: toNum(aR.tiri) ?? 11.5,
      porta: toNum(aR.porta) ?? 4.0,
    };

    const poisson = calculatePoisson(statsH.gol, statsH.subiti, statsA.gol, statsA.subiti);

    const normXI = (raw: unknown, squad: PlayerXI[]): TeamLineup => {
      const r = asObj(raw);
      const parsed: PlayerXI[] = asArr(r.titolari)
        .map((item, idx) => {
          const p = asObj(item);
          return {
            num: toNum(p.num) ?? idx + 1,
            nome: String(p.nome || p.name || "").trim(),
            pos: String(p.pos || (idx === 0 ? "P" : idx < 5 ? "D" : idx < 8 ? "C" : "A")).trim().toUpperCase(),
          };
        })
        .filter((p) => p.nome.length > 0);

      if (squad.length >= 11) {
        const valid: PlayerXI[] = [];
        for (const p of parsed) {
          const last = p.nome.toLowerCase().split(/\s+/).pop() || "";
          if (last.length < 3) continue;
          const m = squad.find((s) => s.nome.toLowerCase().includes(last));
          if (m && !valid.some((v) => v.nome === m.nome)) valid.push({ num: m.num, nome: m.nome, pos: p.pos || m.pos });
        }
        for (const s of squad) {
          if (valid.length >= 11) break;
          if (!valid.some((v) => v.nome === s.nome)) valid.push(s);
        }
        return { modulo: String(r.modulo || "4-3-3").trim(), allenatore: String(r.allenatore || "Tecnico").trim(), titolari: valid.slice(0, 11) };
      }

      return { modulo: String(r.modulo || "4-3-3").trim(), allenatore: String(r.allenatore || "Tecnico").trim(), titolari: parsed.slice(0, 11) };
    };

    const fRaw = asObj(ai.formazioni);
    const iRaw = asObj(ai.infortuni);
    const mainR = asObj(ai.pronostico_principale);
    const sign = String(mainR.segno || "1X").trim();
    const realMainOdd = mktOdds.mw[sign] ?? mktOdds.dc[sign] ?? null;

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

    const analysis: Analysis = {
      deep_v2: true,
      fixture,
      stats: { h: statsH, a: statsA },
      injuries: {
        h: asArr(iRaw.h).length ? asArr(iRaw.h).map(String) : ["Nessun indisponibile segnalato"],
        a: asArr(iRaw.a).length ? asArr(iRaw.a).map(String) : ["Nessun indisponibile segnalato"],
      },
      lineups: { ufficiali: false, h: normXI(fRaw.h, squadH), a: normXI(fRaw.a, squadA) },
      poisson,
      ai: {
        pronostico_principale: { segno: sign, fiducia: toNum(mainR.fiducia) ?? poisson.prob1X, quote: oddPair(realMainOdd, mainR.quote, 1.90) },
        mercati_gol: {
          over_under_2_5: { scelta: ouChoice, fiducia: toNum(ouR.fiducia) ?? Math.max(poisson.over25, poisson.under25), quote: oddPair(realOuOdd, ouR.quote, 1.85) },
          gol_nogol: { scelta: ggChoice, fiducia: toNum(ggR.fiducia) ?? Math.max(poisson.gol, poisson.nogol), quote: oddPair(realGgOdd, ggR.quote, 1.78) },
        },
        mercati_corner: { stima: estC, linea: linC, scelta: String(cRaw.scelta || (cProb >= 50 ? "Over" : "Under")), fiducia: toNum(cRaw.fiducia) ?? Math.max(cProb, 100 - cProb), quote: oddPair(null, cRaw.quote, 1.82) },
        stima_tiri: {
          casa_totali: cTot, trasferta_totali: tTot, casa_porta: cPor, trasferta_porta: tPor,
          totale_match: mTot, linea_totali: lTot, scelta_totali: String(shRaw.scelta_totali || "Over"), fiducia_totali: toNum(shRaw.fiducia_totali) ?? poissonOverProb(mTot, lTot), quote_totali: oddPair(null, shRaw.quote_totali, 1.83),
          totale_porta: mPor, linea_porta: lPor, scelta_porta: String(shRaw.scelta_porta || "Over"), fiducia_porta: toNum(shRaw.fiducia_porta) ?? poissonOverProb(mPor, lPor), quote_porta: oddPair(null, shRaw.quote_porta, 1.85),
        },
        tiratori: asArr(ai.tiratori).slice(0, 4).map((item) => {
          const t = asObj(item);
          return { giocatore: String(t.giocatore || "Attaccante"), squadra: String(t.squadra || fixture.h.name), mercato: String(t.mercato || "Over 0.5 Tiri in porta"), fiducia: toNum(t.fiducia) ?? 68, motivo: String(t.motivo || "Rendimento tiri 2026/2027."), quote: oddPair(null, t.quote, 1.85) };
        }),
        risultato_esatto: {
          principale: String(exRaw.principale || poisson.risultatiEsatti[0]?.risultato || "2-1"),
          alternativo: String(exRaw.alternativo || poisson.risultatiEsatti[1]?.risultato || "1-1"),
          quote_principale: oddPair(null, exRaw.quote_principale, 8.25),
          quote_alternativo: oddPair(null, exRaw.quote_alternativo, 6.75),
        },
        analisi_tattica: String(ai.analisi_tattica || "Analisi completata con ricerca web 2026/2027 e quote SNAI / E-Play24."),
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
