import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { calculatePoisson } from "@/lib/math";
import type { Analysis, Fx, OddsPair, PlayerXI, TS, TeamLineup } from "@/lib/types";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

type JsonObj = Record<string, unknown>;

const asObj = (v: unknown): JsonObj =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObj) : {};

const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const toNum = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const parsed = parseFloat(v.replace(",", ".").replace(/[^0-9.-]/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const toOdd = (v: unknown): number | null => {
  const n = toNum(v);
  return n != null && n > 1.01 && n < 250 ? Math.round(n * 100) / 100 : null;
};

const normalizeOdds = (raw: unknown): OddsPair | undefined => {
  const r = asObj(raw);
  const snai = toOdd(r.snai ?? r.SNAI);
  const eplay24 = toOdd(r.eplay24 ?? r["e-play24"] ?? r.EPlay24 ?? r["E-Play24"]);
  if (snai == null && eplay24 == null) return undefined;
  return { snai, eplay24 };
};

const normalizeLineup = (raw: unknown): TeamLineup => {
  const r = asObj(raw);
  const list: PlayerXI[] = asArr(r.titolari)
    .slice(0, 11)
    .map((item) => {
      const p = asObj(item);
      return {
        num: toNum(p.num),
        nome: String(p.nome || p.name || "Giocatore").trim(),
        pos: String(p.pos || "C").trim().toUpperCase(),
      };
    });
  return {
    modulo: String(r.modulo || r.formation || "4-3-3").trim(),
    allenatore: String(r.allenatore || r.coach || "").trim(),
    titolari: list,
  };
};

function extractJson(text: string): JsonObj {
  const cleaned = text.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Risposta IA non valida (JSON mancante).");
  }
  return asObj(JSON.parse(cleaned.slice(start, end + 1)));
}

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

function detectApiSportsKey(): { directKey?: string; rapidKey?: string } {
  const explicitDirect =
    process.env.API_FOOTBALL_KEY ||
    process.env.APISPORTS_KEY ||
    process.env.API_SPORTS_KEY ||
    process.env.FOOTBALL_API_KEY ||
    process.env.X_APISPORTS_KEY;

  if (explicitDirect) return { directKey: explicitDirect };
  if (process.env.RAPIDAPI_KEY) return { rapidKey: process.env.RAPIDAPI_KEY };

  for (const [k, v] of Object.entries(process.env)) {
    if (!v) continue;
    const up = k.toUpperCase();
    if (up.includes("HOST") || up.includes("URL")) continue;
    if (up.includes("RAPIDAPI")) return { rapidKey: v };
    if (up.includes("APISPORTS") || (up.includes("FOOTBALL") && up.includes("KEY"))) {
      return { directKey: v };
    }
  }
  return {};
}

async function fetchApiFootball(path: string): Promise<unknown[] | null> {
  const { directKey, rapidKey } = detectApiSportsKey();
  if (!directKey && !rapidKey) return null;

  const baseUrl = directKey
    ? "https://v3.football.api-sports.io"
    : "https://api-football-v1.p.rapidapi.com/v3";

  const headers: Record<string, string> = directKey
    ? { "x-apisports-key": directKey }
    : {
        "x-rapidapi-key": rapidKey!,
        "x-rapidapi-host": "api-football-v1.p.rapidapi.com",
      };

  try {
    const res = await fetch(`${baseUrl}${path}`, { headers, cache: "no-store" });
    if (!res.ok) return null;
    const json = asObj(await res.json());
    return Array.isArray(json.response) && json.response.length > 0 ? json.response : null;
  } catch {
    return null;
  }
}

async function findFixtureFallback(
  sb: ReturnType<typeof getSupabase>,
  req: NextRequest,
  fixtureId: number
): Promise<Fx | null> {
  if (sb) {
    for (const table of ["days", "fixtures", "schedule"]) {
      try {
        const { data } = await sb.from(table).select("*");
        if (Array.isArray(data)) {
          for (const row of data) {
            const r = asObj(row);
            const list = Array.isArray(r.fixtures) ? r.fixtures : [r];
            for (const item of list) {
              const f = asObj(item);
              if (Number(f.id) === fixtureId && f.h && f.a) {
                return f as unknown as Fx;
              }
            }
          }
        }
      } catch {
        // Prova tabella successiva
      }
    }
  }

  try {
    const res = await fetch(`${req.nextUrl.origin}/api/fixtures`, {
      headers: { cookie: req.headers.get("cookie") || "" },
      cache: "no-store",
    });
    if (res.ok) {
      const json = asObj(await res.json());
      for (const dayRaw of asArr(json.days)) {
        const day = asObj(dayRaw);
        for (const fxRaw of asArr(day.fixtures)) {
          const f = asObj(fxRaw);
          if (Number(f.id) === fixtureId && f.h && f.a) {
            return f as unknown as Fx;
          }
        }
      }
    }
  } catch {
    // Ignora
  }

  return null;
}

function parseSnaiOddsFromApi(oddsResponse: unknown[] | null) {
  const result: {
    matchWinner?: Record<string, number>;
    overUnder25?: Record<string, number>;
    btts?: Record<string, number>;
    exactScore?: Record<string, number>;
  } = {};

  if (!oddsResponse || !oddsResponse.length) return result;
  const first = asObj(oddsResponse[0]);
  const bookmakers = asArr(first.bookmakers);
  const snaiRaw = bookmakers.find((b) =>
    String(asObj(b).name || "").toLowerCase().includes("snai")
  );
  const snai = asObj(snaiRaw);
  const bets = asArr(snai.bets);
  if (!bets.length) return result;

  for (const betRaw of bets) {
    const bet = asObj(betRaw);
    const name = String(bet.name || "").toLowerCase();
    const vals = asArr(bet.values);
    const map: Record<string, number> = {};
    for (const vRaw of vals) {
      const v = asObj(vRaw);
      const odd = toOdd(v.odd);
      if (odd) map[String(v.value)] = odd;
    }

    if (name === "match winner" || bet.id === 1) result.matchWinner = map;
    else if (name.includes("goals over/under") || bet.id === 5) result.overUnder25 = map;
    else if (name.includes("both teams score") || bet.id === 8) result.btts = map;
    else if (name.includes("exact score") || bet.id === 10) result.exactScore = map;
  }

  return result;
}

function buildRecentStats(fixtures: unknown[] | null, teamId: number): TS | null {
  if (!fixtures || !fixtures.length) return null;
  const finished = fixtures.filter((item) => {
    const m = asObj(item);
    const fx = asObj(m.fixture);
    const st = asObj(fx.status);
    return ["FT", "AET", "PEN"].includes(String(st.short || ""));
  });
  if (!finished.length) return null;

  const form: string[] = [];
  let gf = 0;
  let ga = 0;

  for (const item of finished.slice(0, 5)) {
    const m = asObj(item);
    const teams = asObj(m.teams);
    const home = asObj(teams.home);
    const goals = asObj(m.goals);
    const isHome = toNum(home.id) === teamId;
    const scored = Number(isHome ? goals.home : goals.away) || 0;
    const conceded = Number(isHome ? goals.away : goals.home) || 0;
    gf += scored;
    ga += conceded;
    form.push(scored > conceded ? "V" : scored < conceded ? "P" : "N");
  }

  const n = finished.slice(0, 5).length || 1;
  return {
    form: form.reverse(),
    gol: Math.round((gf / n) * 100) / 100,
    subiti: Math.round((ga / n) * 100) / 100,
    corner: 5.0,
    corner_conc: 4.5,
    tiri: 12.5,
    porta: 4.3,
  };
}

async function discoverGeminiModels(apiKey: string): Promise<string[]> {
  const defaults = ["gemini-3.8-flash", "gemini-3-flash-preview", "gemini-2.5-flash", "gemini-2.0-flash"];
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`,
      { cache: "no-store" }
    );
    if (!res.ok) return defaults;
    const json = asObj(await res.json());
    const models = asArr(json.models)
      .map((m) => asObj(m))
      .filter((m) => {
        const methods = asArr(m.supportedGenerationMethods).map(String);
        const name = String(m.name || "").toLowerCase();
        return (
          methods.includes("generateContent") &&
          name.includes("gemini") &&
          !name.includes("embedding") &&
          !name.includes("aqa") &&
          !name.includes("imagen") &&
          !name.includes("veo") &&
          !name.includes("tts") &&
          !name.includes("audio") &&
          !name.includes("robotics") &&
          !name.includes("computer-use")
        );
      })
      .map((m) => String(m.name || "").replace(/^models\//, ""));

    if (!models.length) return defaults;

    const priority = ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3-flash", "gemini-2.5-flash", "flash", "pro"];
    models.sort((a, b) => {
      const ia = priority.findIndex((p) => a.includes(p));
      const ib = priority.findIndex((p) => b.includes(p));
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

    return Array.from(new Set(["gemini-3.8-flash", ...models]));
  } catch {
    return defaults;
  }
}

async function callGeminiWithSearch(prompt: string): Promise<JsonObj> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY mancante nelle variabili d'ambiente.");

  const models = await discoverGeminiModels(apiKey);
  const errors: string[] = [];

  for (const model of models.slice(0, 6)) {
    for (const useSearch of [true, false]) {
      try {
        const body: Record<string, unknown> = {
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.25 },
        };
        if (useSearch) {
          body.tools = [{ google_search: {} }];
        }

        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }
        );

        if (!res.ok) {
          const errText = await res.text();
          errors.push(`${model}${useSearch ? "+search" : ""} (${res.status}): ${errText.slice(0, 140)}`);
          if (res.status === 404) break;
          continue;
        }

        const data = asObj(await res.json());
        const candidates = asArr(data.candidates);
        const content = asObj(asObj(candidates[0]).content);
        const parts = asArr(content.parts);
        const textPart = parts
          .map((p) => asObj(p))
          .filter((p) => typeof p.text === "string" && !p.thought)
          .map((p) => String(p.text))
          .join("\n");

        if (!textPart) {
          errors.push(`${model}: risposta vuota`);
          continue;
        }

        return extractJson(textPart);
      } catch (e: unknown) {
        errors.push(`${model}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  throw new Error(`Errore analisi IA: ${errors.slice(0, 2).join(" | ")}`);
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (process.env.APP_PASSWORD && req.cookies.getAll().length === 0) {
      return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
    }

    const { id } = await context.params;
    const fixtureId = Number(id);
    if (!Number.isFinite(fixtureId) || fixtureId <= 0) {
      return NextResponse.json({ error: "ID partita non valido" }, { status: 400 });
    }

    const refresh = req.nextUrl.searchParams.get("refresh") === "1";
    const sb = getSupabase();

    if (sb && !refresh) {
      try {
        const { data: cached } = await sb
          .from("analyses")
          .select("data")
          .eq("fixture_id", fixtureId)
          .maybeSingle();
        if (cached?.data?.poisson && cached?.data?.ai) {
          return NextResponse.json(cached.data);
        }
      } catch {
        // Ignora differenze schema tabella cache
      }
    }

    let fixture: Fx | null = null;
    const fxRaw = await fetchApiFootball(`/fixtures?id=${fixtureId}`);

    if (fxRaw && fxRaw.length > 0) {
      const item = asObj(fxRaw[0]);
      const fxInfo = asObj(item.fixture);
      const fxStatus = asObj(fxInfo.status);
      const lgInfo = asObj(item.league);
      const teamsInfo = asObj(item.teams);
      const homeInfo = asObj(teamsInfo.home);
      const awayInfo = asObj(teamsInfo.away);
      const goalsInfo = asObj(item.goals);

      fixture = {
        id: Number(fxInfo.id) || fixtureId,
        date: String(fxInfo.date || new Date().toISOString()),
        st: String(fxStatus.short || "NS"),
        lg: {
          id: Number(lgInfo.id) || 0,
          name: String(lgInfo.name || "Campionato"),
          logo: String(lgInfo.logo || ""),
          season: Number(lgInfo.season) || 2026,
        },
        h: {
          id: Number(homeInfo.id) || 0,
          name: String(homeInfo.name || "Casa"),
          logo: String(homeInfo.logo || ""),
          g: toNum(goalsInfo.home),
        },
        a: {
          id: Number(awayInfo.id) || 0,
          name: String(awayInfo.name || "Trasferta"),
          logo: String(awayInfo.logo || ""),
          g: toNum(goalsInfo.away),
        },
        ready: true,
      };
    } else {
      fixture = await findFixtureFallback(sb, req, fixtureId);
    }

    if (!fixture) {
      return NextResponse.json(
        { error: "Partita non trovata nel palinsesto. Torna alla Home e premi Aggiorna lista." },
        { status: 404 }
      );
    }

    const [lineupsRaw, homeLastRaw, awayLastRaw, oddsRaw] = await Promise.all([
      fetchApiFootball(`/fixtures/lineups?fixture=${fixtureId}`),
      fixture.h.id ? fetchApiFootball(`/fixtures?team=${fixture.h.id}&last=5`) : Promise.resolve(null),
      fixture.a.id ? fetchApiFootball(`/fixtures?team=${fixture.a.id}&last=5`) : Promise.resolve(null),
      fetchApiFootball(`/odds?fixture=${fixtureId}`),
    ]);

    const snaiApiOdds = parseSnaiOddsFromApi(oddsRaw);

    const homeStatsBase: TS = buildRecentStats(homeLastRaw, fixture.h.id) || {
      form: ["V", "N", "V", "P", "V"],
      gol: 1.5,
      subiti: 1.1,
      corner: 5.2,
      corner_conc: 4.4,
      tiri: 13.0,
      porta: 4.5,
    };

    const awayStatsBase: TS = buildRecentStats(awayLastRaw, fixture.a.id) || {
      form: ["N", "V", "P", "V", "N"],
      gol: 1.25,
      subiti: 1.25,
      corner: 4.6,
      corner_conc: 4.8,
      tiri: 11.5,
      porta: 4.0,
    };

    const poisson = calculatePoisson(
      homeStatsBase.gol,
      homeStatsBase.subiti,
      awayStatsBase.gol,
      awayStatsBase.subiti
    );

    const hasOfficialLineups = Array.isArray(lineupsRaw) && lineupsRaw.length >= 2;
    let officialLineups: { ufficiali: boolean; h: TeamLineup; a: TeamLineup } | undefined;

    if (hasOfficialLineups) {
      const mapOfficial = (entryRaw: unknown): TeamLineup => {
        const entry = asObj(entryRaw);
        const coach = asObj(entry.coach);
        return {
          modulo: String(entry.formation || "4-3-3"),
          allenatore: String(coach.name || ""),
          titolari: asArr(entry.startXI).map((x) => {
            const player = asObj(asObj(x).player);
            return {
              num: toNum(player.number),
              nome: String(player.name || ""),
              pos: String(player.pos || "C"),
            };
          }),
        };
      };
      const homeEntry =
        lineupsRaw.find((l) => toNum(asObj(asObj(l).team).id) === fixture!.h.id) || lineupsRaw[0];
      const awayEntry =
        lineupsRaw.find((l) => toNum(asObj(asObj(l).team).id) === fixture!.a.id) || lineupsRaw[1];
      officialLineups = {
        ufficiali: true,
        h: mapOfficial(homeEntry),
        a: mapOfficial(awayEntry),
      };
    }

    const matchDateIt = new Date(fixture.date).toLocaleString("it-IT", {
      timeZone: "Europe/Rome",
      dateStyle: "full",
      timeStyle: "short",
    });

    const prompt = `Sei un analista calcistico professionista e quotista sportivo italiano.
Analizza la partita **${fixture.h.name} vs ${fixture.a.name}** (${fixture.lg.name}), programmata per **${matchDateIt}**.

REGOLE OBBLIGATORIE (STAGIONE 2026/2027):
1. USA OBBLIGATORIAMENTE Google Search per verificare le rose aggiornate alla **stagione 2026/2027**, i trasferimenti estivi/invernali reali, gli infortunati, gli squalificati, le medie gol/tiri reali delle ultime 5 partite e le probabili/ufficiali formazioni di questa giornata. Non usare mai rose delle stagioni passate.
2. PARTI DAL MODELLO MATEMATICO DI POISSON:
   - Gol attesi (xG Poisson): ${fixture.h.name} ${poisson.lambdaH} vs ${fixture.a.name} ${poisson.lambdaA}
   - Probabilità 1X2: 1 = ${poisson.prob1}%, X = ${poisson.probX}%, 2 = ${poisson.prob2}%
   - Doppia Chance: 1X = ${poisson.prob1X}%, X2 = ${poisson.probX2}%, 12 = ${poisson.prob12}%
   - Over 2.5 = ${poisson.over25}%, Under 2.5 = ${poisson.under25}%
   - Gol = ${poisson.gol}%, NoGol = ${poisson.nogol}%
   - Top risultati esatti matematici: ${poisson.risultatiEsatti.map((r) => `${r.risultato} (${r.probabilita}%)`).join(", ")}
3. QUOTE BOOKMAKER ITALIANI (SOLO SNAI ED E-PLAY24):
   - Quote SNAI rilevate dal feed API: ${JSON.stringify(snaiApiOdds)}
   - Cerca online su Google le quote reali aggiornate di **SNAI** ed **E-Play24** per questa partita su 1X2 / Doppia Chance, Over/Under 2.5, Gol/NoGol, Corner, Tiri e Risultato Esatto. Se per un mercato specifico (es. singoli tiratori o linee tiri) una delle due quote non è reperibile online, imposta quel campo a null.
4. ${
      hasOfficialLineups
        ? `Le formazioni UFFICIALI sono già uscite: ${JSON.stringify(officialLineups)}. Usale per l'analisi tattica e i tiratori.`
        : `Le formazioni ufficiali non sono ancora uscite: ricava le PROBABILI FORMAZIONI 2026/2027 reali dal web (11 titolari per squadra con numero di maglia se noto, ruolo P/D/C/A, modulo e allenatore).`
    }

Restituisci ESCLUSIVAMENTE un oggetto JSON valido con questa struttura esatta:
{
  "stats_aggiornate": {
    "h": { "form": ["V","N","V","P","V"], "gol": 1.6, "subiti": 1.0, "corner": 5.4, "corner_conc": 4.2, "tiri": 13.5, "porta": 4.8 },
    "a": { "form": ["P","V","N","V","N"], "gol": 1.3, "subiti": 1.2, "corner": 4.7, "corner_conc": 4.9, "tiri": 11.8, "porta": 4.1 }
  },
  "infortuni": {
    "h": ["Nome Giocatore (motivo)"],
    "a": ["Nome Giocatore (motivo)"]
  },
  "probabili_formazioni": {
    "h": {
      "modulo": "4-3-3",
      "allenatore": "Nome Allenatore",
      "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }]
    },
    "a": {
      "modulo": "4-2-3-1",
      "allenatore": "Nome Allenatore",
      "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }]
    }
  },
  "pronostico_principale": {
    "segno": "1X",
    "fiducia": 74,
    "quote": { "snai": 1.45, "eplay24": 1.48 }
  },
  "mercati_gol": {
    "over_under_2_5": { "scelta": "Over", "fiducia": 66, "quote": { "snai": 1.80, "eplay24": 1.83 } },
    "gol_nogol": { "scelta": "Gol", "fiducia": 68, "quote": { "snai": 1.72, "eplay24": 1.75 } }
  },
  "mercati_corner": {
    "stima": 10,
    "linea": 9.5,
    "scelta": "Over",
    "fiducia": 64,
    "quote": { "snai": 1.75, "eplay24": 1.78 }
  },
  "stima_tiri": {
    "casa_totali": 14,
    "trasferta_totali": 11,
    "casa_porta": 5,
    "trasferta_porta": 4,
    "totale_match": 25,
    "linea_totali": 23.5,
    "scelta_totali": "Over",
    "fiducia_totali": 67,
    "quote_totali": { "snai": 1.80, "eplay24": null },
    "totale_porta": 9,
    "linea_porta": 8.5,
    "scelta_porta": "Over",
    "fiducia_porta": 65,
    "quote_porta": { "snai": 1.85, "eplay24": null }
  },
  "tiratori": [
    {
      "giocatore": "Nome Cognome",
      "squadra": "${fixture.h.name}",
      "mercato": "Over 1.5 Tiri in porta",
      "fiducia": 71,
      "quote": { "snai": 2.10, "eplay24": null },
      "motivo": "Motivazione tecnica basata sulla media tiri 2026/2027 e sull'avversario."
    }
  ],
  "risultato_esatto": {
    "principale": "2-1",
    "alternativo": "1-1",
    "quote_principale": { "snai": 8.50, "eplay24": 8.75 },
    "quote_alternativo": { "snai": 6.50, "eplay24": 6.75 }
  },
  "analisi_tattica": "Analisi tattica sintetica ma dettagliata (4-6 righe) su moduli 2026/2027, assenze chiave, ritmi gara e coerenza con le probabilità Poisson."
}`;

    const aiRaw = await callGeminiWithSearch(prompt);
    const statsUpd = asObj(aiRaw.stats_aggiornate);

    const mergeStats = (base: TS, updRaw: unknown): TS => {
      const upd = asObj(updRaw);
      return {
        form: Array.isArray(upd.form) && upd.form.length ? upd.form.slice(0, 5).map(String) : base.form,
        gol: toNum(upd.gol) ?? base.gol,
        subiti: toNum(upd.subiti) ?? base.subiti,
        corner: toNum(upd.corner) ?? base.corner,
        corner_conc: toNum(upd.corner_conc) ?? base.corner_conc,
        tiri: toNum(upd.tiri) ?? base.tiri,
        porta: toNum(upd.porta) ?? base.porta,
      };
    };

    const finalStats = {
      h: mergeStats(homeStatsBase, statsUpd.h),
      a: mergeStats(awayStatsBase, statsUpd.a),
    };

    const finalPoisson = calculatePoisson(
      finalStats.h.gol,
      finalStats.h.subiti,
      finalStats.a.gol,
      finalStats.a.subiti
    );

    const probLineups = asObj(aiRaw.probabili_formazioni);
    const finalLineups = officialLineups || {
      ufficiali: false,
      h: normalizeLineup(probLineups.h),
      a: normalizeLineup(probLineups.a),
    };

    const mainRaw = asObj(aiRaw.pronostico_principale);
    const mainSign = String(mainRaw.segno || "1X").trim();
    const apiSnaiMain =
      snaiApiOdds.matchWinner?.[
        mainSign === "1" ? "Home" : mainSign === "2" ? "Away" : mainSign === "X" ? "Draw" : ""
      ] ?? null;

    const aiMainQuotes = normalizeOdds(mainRaw.quote);
    const mergedMainQuotes: OddsPair | undefined =
      apiSnaiMain != null || aiMainQuotes
        ? {
            snai: apiSnaiMain ?? aiMainQuotes?.snai ?? null,
            eplay24: aiMainQuotes?.eplay24 ?? null,
          }
        : undefined;

    const injuriesRaw = asObj(aiRaw.infortuni);
    const golRaw = asObj(aiRaw.mercati_gol);
    const ouRaw = asObj(golRaw.over_under_2_5);
    const ggRaw = asObj(golRaw.gol_nogol);
    const cornerRaw = asObj(aiRaw.mercati_corner);
    const shotsRaw = asObj(aiRaw.stima_tiri);
    const exactRaw = asObj(aiRaw.risultato_esatto);

    const analysis: Analysis = {
      fixture,
      stats: finalStats,
      injuries: {
        h: asArr(injuriesRaw.h).map(String),
        a: asArr(injuriesRaw.a).map(String),
      },
      lineups: finalLineups,
      poisson: finalPoisson,
      ai: {
        pronostico_principale: {
          segno: mainSign,
          fiducia: toNum(mainRaw.fiducia) ?? finalPoisson.prob1X,
          quote: mergedMainQuotes,
        },
        mercati_gol: {
          over_under_2_5: {
            scelta: String(ouRaw.scelta || "Over"),
            fiducia: toNum(ouRaw.fiducia) ?? finalPoisson.over25,
            quote: normalizeOdds(ouRaw.quote),
          },
          gol_nogol: {
            scelta: String(ggRaw.scelta || "Gol"),
            fiducia: toNum(ggRaw.fiducia) ?? finalPoisson.gol,
            quote: normalizeOdds(ggRaw.quote),
          },
        },
        mercati_corner: {
          stima: toNum(cornerRaw.stima) ?? 9.5,
          linea: toNum(cornerRaw.linea) ?? 9.5,
          scelta: String(cornerRaw.scelta || "Over"),
          fiducia: toNum(cornerRaw.fiducia) ?? 62,
          quote: normalizeOdds(cornerRaw.quote),
        },
        stima_tiri: {
          casa_totali: toNum(shotsRaw.casa_totali) ?? 13,
          trasferta_totali: toNum(shotsRaw.trasferta_totali) ?? 11,
          casa_porta: toNum(shotsRaw.casa_porta) ?? 5,
          trasferta_porta: toNum(shotsRaw.trasferta_porta) ?? 4,
          totale_match: toNum(shotsRaw.totale_match) ?? 24,
          linea_totali: toNum(shotsRaw.linea_totali) ?? 23.5,
          scelta_totali: String(shotsRaw.scelta_totali || "Over"),
          fiducia_totali: toNum(shotsRaw.fiducia_totali) ?? 65,
          quote_totali: normalizeOdds(shotsRaw.quote_totali),
          totale_porta: toNum(shotsRaw.totale_porta) ?? 9,
          linea_porta: toNum(shotsRaw.linea_porta) ?? 8.5,
          scelta_porta: String(shotsRaw.scelta_porta || "Over"),
          fiducia_porta: toNum(shotsRaw.fiducia_porta) ?? 63,
          quote_porta: normalizeOdds(shotsRaw.quote_porta),
        },
        tiratori: asArr(aiRaw.tiratori)
          .slice(0, 4)
          .map((item) => {
            const t = asObj(item);
            return {
              giocatore: String(t.giocatore || ""),
              squadra: String(t.squadra || ""),
              mercato: String(t.mercato || "Over 0.5 Tiri in porta"),
              fiducia: toNum(t.fiducia) ?? 65,
              motivo: String(t.motivo || ""),
              quote: normalizeOdds(t.quote),
            };
          }),
        risultato_esatto: {
          principale: String(
            exactRaw.principale || finalPoisson.risultatiEsatti[0]?.risultato || "1-1"
          ),
          alternativo: String(
            exactRaw.alternativo || finalPoisson.risultatiEsatti[1]?.risultato || "2-1"
          ),
          quote_principale: normalizeOdds(exactRaw.quote_principale),
          quote_alternativo: normalizeOdds(exactRaw.quote_alternativo),
        },
        analisi_tattica: String(
          aiRaw.analisi_tattica ||
            "Analisi completata incrociando il modello matematico di Poisson con le statistiche aggiornate 2026/2027."
        ),
      },
    };

    if (sb) {
      try {
        await sb.from("analyses").upsert({
          fixture_id: fixtureId,
          data: analysis,
          updated_at: new Date().toISOString(),
        });
      } catch {
        // Ignora differenze schema tabella cache
      }
    }

    return NextResponse.json(analysis);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Errore durante la generazione dell'analisi.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
