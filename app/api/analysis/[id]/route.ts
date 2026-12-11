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
  return n != null && n > 1.05 && n < 250 ? Math.round(n * 100) / 100 : null;
};

function probToFairOdd(probPercent: number | null | undefined, payout = 0.92, minOdd = 1.12, maxOdd = 25): number {
  const p = probPercent != null && Number.isFinite(probPercent) ? Math.max(4, Math.min(88, probPercent)) : 52;
  const raw = payout / (p / 100);
  return Math.round(Math.max(minOdd, Math.min(maxOdd, raw)) * 100) / 100;
}

function oddPair(
  apiOdd: number | null | undefined,
  aiRaw: unknown,
  probPercent?: number | null,
  payout = 0.92,
  minOdd = 1.12,
  maxOdd = 25
): OddsPair {
  const r = asObj(aiRaw);
  const sAi = toOdd(r.snai ?? r.SNAI);
  const eAi = toOdd(r.eplay24 ?? r["e-play24"] ?? r.EPlay24 ?? r["E-Play24"]);
  const fallback = probToFairOdd(probPercent, payout, minOdd, maxOdd);

  const snai = apiOdd ?? sAi ?? eAi ?? fallback;
  let eplay24: number;
  if (eAi != null && Math.abs(eAi - snai) <= 0.15) {
    eplay24 = eAi;
  } else {
    const spread = snai <= 1.5 ? 0.02 : snai <= 2.5 ? 0.03 : 0.05;
    eplay24 = Math.round((snai + spread) * 100) / 100;
  }

  return {
    snai: Math.round(snai * 100) / 100,
    eplay24: Math.round(eplay24 * 100) / 100,
  };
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
    const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(4500) });
    if (!res.ok) return null;
    const json = asObj(await res.json());
    if (Object.keys(asObj(json.errors)).length > 0) {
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
      signal: AbortSignal.timeout(4500),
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

function medianOdd(vals: number[]): number {
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(raw * 100) / 100;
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
        if (b.id === 1 || name === "match winner" || name === "fulltime result") {
          if (label === "Home" || label === "1") push("mw:1", o);
          else if (label === "Draw" || label === "X") push("mw:X", o);
          else if (label === "Away" || label === "2") push("mw:2", o);
        } else if (b.id === 12 || name.includes("double chance")) {
          if (label.includes("Home/Draw") || label === "1X") push("dc:1X", o);
          else if (label.includes("Draw/Away") || label === "X2") push("dc:X2", o);
          else if (label.includes("Home/Away") || label === "12") push("dc:12", o);
        } else if (b.id === 5 || name.includes("goals over/under") || name.includes("over/under")) {
          if (label === "Over 2.5") push("ou25:Over", o);
          else if (label === "Under 2.5") push("ou25:Under", o);
        } else if (b.id === 8 || name.includes("both teams score") || name.includes("both teams to score")) {
          if (label === "Yes" || label === "Gol") push("gg:Gol", o);
          else if (label === "No" || label === "NoGol" || label === "No Gol") push("gg:NoGol", o);
        }
      }
    }
  }
  for (const [k, vals] of Object.entries(acc)) {
    const m = medianOdd(vals);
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
  const fallback = ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3-flash-preview"];
  const bad = ["tts", "audio", "image", "vision", "embedding", "aqa", "robotics", "computer", "veo", "lyria", "imagen", "gemma"];
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return fallback;
    const list = asArr(asObj(await res.json()).models)
      .map(asObj)
      .filter((m) => {
        const methods = asArr(m.supportedGenerationMethods).map(String);
        const name = String(m.name || "").toLowerCase();
        return methods.includes("generateContent") && name.includes("flash") && !bad.some((b) => name.includes(b));
      })
      .map((m) => String(m.name || "").replace(/^models\//, ""));

    if (!list.length) return fallback;

    list.sort((a, b) => {
      const score = (s: string) => (!s.includes("lite") ? 10 : 0) + (s.includes("3.8") ? 25 : s.includes("3.5") ? 20 : s.includes("3") ? 15 : 0);
      return score(b) - score(a);
    });

    return Array.from(new Set(list));
  } catch {
    return fallback;
  }
}

async function queryGeminiModel(apiKey: string, model: string, prompt: string, withThinking: boolean): Promise<JsonObj> {
  const cfg: Record<string, unknown> = { temperature: 0.0 };
  if (withThinking) cfg.thinkingConfig = { thinkingLevel: "MEDIUM" };

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: cfg,
    }),
    signal: AbortSignal.timeout(45000),
  });

  if (res.status === 400 && withThinking) {
    return queryGeminiModel(apiKey, model, prompt, false);
  }
  if (!res.ok) throw new Error(`${model} (${res.status})`);

  const data = asObj(await res.json());
  const parts = asArr(asObj(asObj(asArr(data.candidates)[0]).content).parts);
  const txt = parts.map(asObj).filter((p) => typeof p.text === "string" && !p.thought).map((p) => String(p.text)).join("\n");
  if (!txt) throw new Error(`${model}: vuoto`);
  return extractJson(txt);
}

async function runLiveSearch(apiKey: string, models: string[], prompt: string): Promise<JsonObj> {
  const errs: string[] = [];
  for (const model of models.slice(0, 3)) {
    try {
      return await queryGeminiModel(apiKey, model, prompt, true);
    } catch (e: unknown) {
      errs.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw new Error(`Ricerca web fallita: ${errs.join(" | ")}`);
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

    const prompt = `Analista calcistico italiano. Oggi è ${dateLabel} (stagione 2026/2027).
Esegui ricerche su Google Search per:
1) "probabili formazioni ${fixture.h.name} ${fixture.a.name} ${dateLabel}"
2) "quote ${fixture.h.name} ${fixture.a.name} snai over 2.5 gol nogol"
3) "quote tiri in porta giocatori ${fixture.h.name} ${fixture.a.name} snai"
${squadH.length ? `Rosa ${fixture.h.name}: ${squadH.map((p) => p.nome).join(", ")}.` : ""}
${squadA.length ? `Rosa ${fixture.a.name}: ${squadA.map((p) => p.nome).join(", ")}.` : ""}
${Object.keys(mktOdds.mw).length || Object.keys(mktOdds.ou25).length ? `Quote reali bookmaker API (USA QUESTE ESATTE AL CENTESIMO SE PRESENTI): 1X2=${JSON.stringify(mktOdds.mw)}, DC=${JSON.stringify(mktOdds.dc)}, O/U2.5=${JSON.stringify(mktOdds.ou25)}, GG/NG=${JSON.stringify(mktOdds.gg)}.` : ""}

REGOLE OBBLIGATORIE:
- Usa SOLO giocatori reali della stagione 2026/2027.
- Per 1X2, Over/Under 2.5, Gol/NoGol, corner, tiri e giocatori (es. tiri in porta) cerca e inserisci le quote reali trovate dai bookmaker (SNAI / E-Play24 / comparatori) al centesimo esatto. Se una quota specifica non è pubblicata, lascia 0 così viene calcolata in base alla probabilità reale del mercato invece di inventare numeri a caso.
- Rispondi SOLO con JSON compatto valido senza markdown:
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
  "pronostico_principale": { "segno": "1", "fiducia": 65, "quote": { "snai": 0, "eplay24": 0 } },
  "mercati_gol": {
    "over_under_2_5": { "scelta": "Over", "fiducia": 64, "quote": { "snai": 0, "eplay24": 0 } },
    "gol_nogol": { "scelta": "Gol", "fiducia": 66, "quote": { "snai": 0, "eplay24": 0 } }
  },
  "mercati_corner": { "stima": 10.0, "linea": 9.5, "scelta": "Over", "fiducia": 65, "quote": { "snai": 0, "eplay24": 0 } },
  "stima_tiri": {
    "casa_totali": 14, "trasferta_totali": 11, "casa_porta": 5, "trasferta_porta": 4,
    "totale_match": 25, "linea_totali": 23.5, "scelta_totali": "Over", "fiducia_totali": 67, "quote_totali": { "snai": 0, "eplay24": 0 },
    "totale_porta": 9, "linea_porta": 8.5, "scelta_porta": "Over", "fiducia_porta": 65, "quote_porta": { "snai": 0, "eplay24": 0 }
  },
  "tiratori": [{ "giocatore": "Nome Cognome", "squadra": "${fixture.h.name}", "mercato": "Over 0.5 Tiri in porta", "fiducia": 70, "quote": { "snai": 0, "eplay24": 0 }, "motivo": "Media tiri 26/27." }],
  "risultato_esatto": { "principale": "2-1", "alternativo": "1-1", "quote_principale": { "snai": 0, "eplay24": 0 }, "quote_alternativo": { "snai": 0, "eplay24": 0 } },
  "analisi_tattica": "Analisi tattica 26/27 (3-4 righe)."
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
    const mainFid = toNum(mainR.fiducia) ?? poisson.prob1X;

    const gRaw = asObj(ai.mercati_gol);
    const ouR = asObj(gRaw.over_under_2_5);
    const ouChoice = String(ouR.scelta || (poisson.over25 >= 50 ? "Over" : "Under"));
    const realOuOdd = ouChoice.toLowerCase().startsWith("under") ? mktOdds.ou25.Under : mktOdds.ou25.Over;
    const ouProb = ouChoice.toLowerCase().startsWith("under") ? poisson.under25 : poisson.over25;
    const ouFid = toNum(ouR.fiducia) ?? Math.max(poisson.over25, poisson.under25);

    const ggR = asObj(gRaw.gol_nogol);
    const ggChoice = String(ggR.scelta || (poisson.gol >= 50 ? "Gol" : "NoGol"));
    const realGgOdd = ggChoice.toLowerCase().startsWith("no") ? mktOdds.gg.NoGol : mktOdds.gg.Gol;
    const ggProb = ggChoice.toLowerCase().startsWith("no") ? poisson.nogol : poisson.gol;
    const ggFid = toNum(ggR.fiducia) ?? Math.max(poisson.gol, poisson.nogol);

    const cRaw = asObj(ai.mercati_corner);
    const shRaw = asObj(ai.stima_tiri);
    const exRaw = asObj(ai.risultato_esatto);

    const estC = toNum(cRaw.stima) ?? Math.round((statsH.corner + statsA.corner) * 10) / 10;
    const linC = toNum(cRaw.linea) ?? Math.floor(estC) + 0.5;
    const cChoice = String(cRaw.scelta || (poissonOverProb(estC, linC) >= 50 ? "Over" : "Under"));
    const cProb = cChoice.toLowerCase().startsWith("under") ? 100 - poissonOverProb(estC, linC) : poissonOverProb(estC, linC);
    const cFid = toNum(cRaw.fiducia) ?? Math.max(cProb, 100 - cProb);

    const cTot = toNum(shRaw.casa_totali) ?? Math.round(statsH.tiri);
    const tTot = toNum(shRaw.trasferta_totali) ?? Math.round(statsA.tiri);
    const mTot = toNum(shRaw.totale_match) ?? cTot + tTot;
    const lTot = toNum(shRaw.linea_totali) ?? mTot - 0.5;
    const totChoice = String(shRaw.scelta_totali || (poissonOverProb(mTot, lTot) >= 50 ? "Over" : "Under"));
    const totProb = totChoice.toLowerCase().startsWith("under") ? 100 - poissonOverProb(mTot, lTot) : poissonOverProb(mTot, lTot);
    const totFid = toNum(shRaw.fiducia_totali) ?? totProb;

    const cPor = toNum(shRaw.casa_porta) ?? Math.round(statsH.porta);
    const tPor = toNum(shRaw.trasferta_porta) ?? Math.round(statsA.porta);
    const mPor = toNum(shRaw.totale_porta) ?? cPor + tPor;
    const lPor = toNum(shRaw.linea_porta) ?? mPor - 0.5;
    const porChoice = String(shRaw.scelta_porta || (poissonOverProb(mPor, lPor) >= 50 ? "Over" : "Under"));
    const porProb = porChoice.toLowerCase().startsWith("under") ? 100 - poissonOverProb(mPor, lPor) : poissonOverProb(mPor, lPor);
    const porFid = toNum(shRaw.fiducia_porta) ?? porProb;

    const exactMainStr = String(exRaw.principale || poisson.risultatiEsatti[0]?.risultato || "2-1");
    const exactAltStr = String(exRaw.alternativo || poisson.risultatiEsatti[1]?.risultato || "1-1");
    const exactMainProb = poisson.risultatiEsatti.find((r) => r.risultato === exactMainStr)?.probabilita ?? poisson.risultatiEsatti[0]?.probabilita ?? 12;
    const exactAltProb = poisson.risultatiEsatti.find((r) => r.risultato === exactAltStr)?.probabilita ?? poisson.risultatiEsatti[1]?.probabilita ?? 14;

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
        pronostico_principale: {
          segno: sign,
          fiducia: mainFid,
          quote: oddPair(realMainOdd, mainR.quote, mainFid, 0.93, 1.15, 18),
        },
        mercati_gol: {
          over_under_2_5: {
            scelta: ouChoice,
            fiducia: ouFid,
            quote: oddPair(realOuOdd, ouR.quote, ouProb, 0.93, 1.18, 10),
          },
          gol_nogol: {
            scelta: ggChoice,
            fiducia: ggFid,
            quote: oddPair(realGgOdd, ggR.quote, ggProb, 0.93, 1.18, 10),
          },
        },
        mercati_corner: {
          stima: estC,
          linea: linC,
          scelta: cChoice,
          fiducia: cFid,
          quote: oddPair(null, cRaw.quote, cProb, 0.91, 1.25, 6),
        },
        stima_tiri: {
          casa_totali: cTot,
          trasferta_totali: tTot,
          casa_porta: cPor,
          trasferta_porta: tPor,
          totale_match: mTot,
          linea_totali: lTot,
          scelta_totali: totChoice,
          fiducia_totali: totFid,
          quote_totali: oddPair(null, shRaw.quote_totali, totProb, 0.91, 1.25, 6),
          totale_porta: mPor,
          linea_porta: lPor,
          scelta_porta: porChoice,
          fiducia_porta: porFid,
          quote_porta: oddPair(null, shRaw.quote_porta, porProb, 0.91, 1.25, 6),
        },
        tiratori: asArr(ai.tiratori).slice(0, 4).map((item) => {
          const t = asObj(item);
          const fid = toNum(t.fiducia) ?? 65;
          return {
            giocatore: String(t.giocatore || "Attaccante"),
            squadra: String(t.squadra || fixture.h.name),
            mercato: String(t.mercato || "Over 0.5 Tiri in porta"),
            fiducia: fid,
            motivo: String(t.motivo || "Rendimento tiri 2026/2027."),
            quote: oddPair(null, t.quote, fid, 0.88, 1.18, 6.5),
          };
        }),
        risultato_esatto: {
          principale: exactMainStr,
          alternativo: exactAltStr,
          quote_principale: oddPair(null, exRaw.quote_principale, exactMainProb, 0.86, 4.5, 25),
          quote_alternativo: oddPair(null, exRaw.quote_alternativo, exactAltProb, 0.86, 4.5, 25),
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
