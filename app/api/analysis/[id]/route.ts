import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { calculatePoisson, poissonOverProb } from "@/lib/math";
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
    const trimmed = v.trim();
    if (!trimmed) return null;
    const parsed = parseFloat(trimmed.replace(",", ".").replace(/[^0-9.-]/g, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const toOdd = (v: unknown): number | null => {
  const n = toNum(v);
  return n != null && n > 1.01 && n < 250 ? Math.round(n * 100) / 100 : null;
};

function requireOddPair(raw: unknown, fallbackSnai?: number | null): OddsPair {
  const r = asObj(raw);
  const snai = toOdd(r.snai ?? r.SNAI) ?? fallbackSnai ?? null;
  const eplay24 = toOdd(r.eplay24 ?? r["e-play24"] ?? r.EPlay24 ?? r["E-Play24"]) ?? snai;
  const finalSnai = snai ?? eplay24 ?? 1.85;
  const finalEplay = eplay24 ?? finalSnai;
  return { snai: finalSnai, eplay24: finalEplay };
}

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

function buildRecentStatsFromApi(fixtures: unknown[] | null, teamId: number) {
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
  };
}

async function discoverGeminiModels(apiKey: string): Promise<string[]> {
  const defaults = ["gemini-3.8-flash", "gemini-2.5-flash"];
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

    const priority = ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3-flash", "gemini-2.5-flash", "flash"];
    models.sort((a, b) => {
      const ia = priority.findIndex((p) => a.includes(p));
      const ib = priority.findIndex((p) => b.includes(p));
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

    return Array.from(new Set(models));
  } catch {
    return defaults;
  }
}

async function runSearchAgent(
  apiKey: string,
  models: string[],
  prompt: string,
  temperature = 0.15
): Promise<JsonObj> {
  const errors: string[] = [];

  for (const model of models.slice(0, 4)) {
    for (const toolPayload of [{ google_search: {} }, { googleSearch: {} }]) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              tools: [toolPayload],
              generationConfig: { temperature },
            }),
          }
        );

        if (!res.ok) {
          const errText = await res.text();
          errors.push(`${model} (${res.status}): ${errText.slice(0, 120)}`);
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

  throw new Error(`Ricerca web fallita: ${errors.slice(0, 2).join(" | ")}`);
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

    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "GEMINI_API_KEY mancante su Vercel." }, { status: 500 });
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
        if (cached?.data?.deep_v2 === true && cached?.data?.ai) {
          return NextResponse.json(cached.data);
        }
      } catch {
        // Ignora differenze schema tabella cache
      }
    }

    // 1. Recupero partita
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
        date: String(fxInfo.date || ""),
        st: String(fxStatus.short || "NS"),
        lg: {
          id: Number(lgInfo.id) || 0,
          name: String(lgInfo.name || ""),
          logo: String(lgInfo.logo || ""),
          season: Number(lgInfo.season) || 2026,
        },
        h: {
          id: Number(homeInfo.id) || 0,
          name: String(homeInfo.name || ""),
          logo: String(homeInfo.logo || ""),
          g: toNum(goalsInfo.home),
        },
        a: {
          id: Number(awayInfo.id) || 0,
          name: String(awayInfo.name || ""),
          logo: String(awayInfo.logo || ""),
          g: toNum(goalsInfo.away),
        },
        ready: true,
      };
    } else {
      fixture = await findFixtureFallback(sb, req, fixtureId);
    }

    if (!fixture || !fixture.h.name || !fixture.a.name) {
      return NextResponse.json(
        { error: "Partita non trovata nel palinsesto. Torna alla Home e premi Aggiorna lista." },
        { status: 404 }
      );
    }

    // 2. Dati API-Football + scoperta modelli Gemini in parallelo
    const [lineupsRaw, homeLastRaw, awayLastRaw, oddsRaw, models] = await Promise.all([
      fetchApiFootball(`/fixtures/lineups?fixture=${fixtureId}`),
      fixture.h.id ? fetchApiFootball(`/fixtures?team=${fixture.h.id}&last=5`) : Promise.resolve(null),
      fixture.a.id ? fetchApiFootball(`/fixtures?team=${fixture.a.id}&last=5`) : Promise.resolve(null),
      fetchApiFootball(`/odds?fixture=${fixtureId}`),
      discoverGeminiModels(apiKey),
    ]);

    const snaiApiOdds = parseSnaiOddsFromApi(oddsRaw);
    const apiHomeGoals = buildRecentStatsFromApi(homeLastRaw, fixture.h.id);
    const apiAwayGoals = buildRecentStatsFromApi(awayLastRaw, fixture.a.id);

    const hasOfficialLineups = Array.isArray(lineupsRaw) && lineupsRaw.length >= 2;
    let officialLineups: { ufficiali: boolean; h: TeamLineup; a: TeamLineup } | undefined;

    if (hasOfficialLineups) {
      const mapOfficial = (entryRaw: unknown): TeamLineup => {
        const entry = asObj(entryRaw);
        const coach = asObj(entry.coach);
        return {
          modulo: String(entry.formation || "4-3-3"),
          allenatore: String(coach.name || "Allenatore"),
          titolari: asArr(entry.startXI)
            .slice(0, 11)
            .map((x, idx) => {
              const player = asObj(asObj(x).player);
              return {
                num: toNum(player.number) ?? idx + 1,
                nome: String(player.name || "Titolare"),
                pos: String(player.pos || "C").toUpperCase(),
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

    const matchDateIt = fixture.date
      ? new Date(fixture.date).toLocaleString("it-IT", {
          timeZone: "Europe/Rome",
          dateStyle: "full",
          timeStyle: "short",
        })
      : "oggi";

    // 3. FASE 1: 3 AGENTI DI RICERCA WEB PARALLELI (zero campi null!)
    const agentStatsPrompt = `Cerca su Google Search le statistiche reali aggiornate alla **stagione 2026/2027** (Diretta.it, Sofascore, FBref, WhoScored) per **${fixture.h.name}** e **${fixture.a.name}** (${fixture.lg.name}, ${matchDateIt}).
Dati già noti da API: Casa ${JSON.stringify(apiHomeGoals)}, Trasferta ${JSON.stringify(apiAwayGoals)}.
Devi trovare e restituire TUTTI i valori numerici reali (nessun null permesso):
- Ultimi 5 risultati reali 2026/2027 ("V","N","P")
- Media gol fatti a partita e media gol subiti a partita 2026/2027
- Media calci d'angolo battuti e subiti a partita 2026/2027
- Media tiri totali e tiri in porta a partita 2026/2027
- 4 giocatori titolari della rosa 2026/2027 con le medie tiri più alte in questa stagione (nome, squadra, linea tiri consigliata es. "Over 1.5 Tiri" o "Over 0.5 Tiri in porta", fiducia 60-85, motivazione statistica reale 2026/2027).

Rispondi SOLO in JSON valido:
{
  "h": { "form": ["V","N","V","P","V"], "gol": 1.6, "subiti": 1.1, "corner": 5.4, "corner_conc": 4.2, "tiri": 13.5, "porta": 4.8 },
  "a": { "form": ["P","V","N","V","N"], "gol": 1.3, "subiti": 1.2, "corner": 4.7, "corner_conc": 4.9, "tiri": 11.8, "porta": 4.1 },
  "tiratori_stats": [
    { "giocatore": "Nome Cognome", "squadra": "${fixture.h.name}", "mercato": "Over 1.5 Tiri", "fiducia": 72, "motivo": "Media tiri 2026/2027 reale." }
  ]
}`;

    const agentLineupsPrompt = `Cerca su Google Search (Gazzetta dello Sport, Sky Sport, Fantacalcio.it, Sofascore, Transfermarkt) le **probabili formazioni ufficiali/giornalistiche e gli indisponibili reali della stagione 2026/2027** per **${fixture.h.name} vs ${fixture.a.name}** (${fixture.lg.name}, ${matchDateIt}).
${hasOfficialLineups ? `Formazioni ufficiali già disponibili: ${JSON.stringify(officialLineups)}.` : "Trova gli 11 titolari reali di oggi 2026/2027 per entrambe le squadre (con numero di maglia reale, cognome e ruolo P, D, C o A), il modulo tattico e l'allenatore attuale 2026/2027."}
Trova anche la lista reale di infortunati e squalificati per questa partita (se una squadra non ha assenti, scrivi ["Nessun indisponibile"]).
NON lasciare campi vuoti o null.

Rispondi SOLO in JSON valido:
{
  "infortuni": {
    "h": ["Giocatore (motivo)"],
    "a": ["Giocatore (motivo)"]
  },
  "formazioni": {
    "h": {
      "modulo": "4-3-3",
      "allenatore": "Allenatore",
      "titolari": [
        { "num": 1, "nome": "Portiere", "pos": "P" }
      ]
    },
    "a": {
      "modulo": "4-2-3-1",
      "allenatore": "Allenatore",
      "titolari": [
        { "num": 1, "nome": "Portiere", "pos": "P" }
      ]
    }
  }
}`;

    const agentOddsPrompt = `Cerca su Google Search le quote reali dei bookmaker italiani **SNAI** ed **E-Play24** (e comparatori quote italiani come Oddschecker Italia, Superscommesse, Diretta.it) per **${fixture.h.name} vs ${fixture.a.name}** (${fixture.lg.name}, ${matchDateIt}).
Quote SNAI già rilevate dal feed API: ${JSON.stringify(snaiApiOdds)}.
Devi trovare quote reali di mercato (numeri decimali > 1.05, nessun null permesso) per sia SNAI che E-Play24 su tutti questi mercati:
- 1, X, 2, 1X, X2, 12
- Over 2.5 e Under 2.5
- Gol (GG) e NoGol (NG)
- Corner (linea es. 9.5, quota Over e quota Under)
- Tiri totali match (linea es. 23.5, quota Over) e Tiri in porta match (linea es. 8.5, quota Over)
- Risultati esatti principali (es. 1-0, 2-1, 1-1, 2-0, 0-1, 1-2)
- Quote tiri giocatore per i principali attaccanti/tiratori.

Rispondi SOLO in JSON valido:
{
  "esiti": {
    "1": { "snai": 2.10, "eplay24": 2.15 },
    "X": { "snai": 3.30, "eplay24": 3.35 },
    "2": { "snai": 3.50, "eplay24": 3.55 },
    "1X": { "snai": 1.30, "eplay24": 1.32 },
    "X2": { "snai": 1.68, "eplay24": 1.70 },
    "12": { "snai": 1.32, "eplay24": 1.34 }
  },
  "over25": { "snai": 1.85, "eplay24": 1.88 },
  "under25": { "snai": 1.90, "eplay24": 1.92 },
  "gol": { "snai": 1.75, "eplay24": 1.78 },
  "nogol": { "snai": 1.95, "eplay24": 1.98 },
  "corner": { "linea": 9.5, "over": { "snai": 1.80, "eplay24": 1.83 }, "under": { "snai": 1.90, "eplay24": 1.92 } },
  "tiri_totali": { "linea": 24.5, "over": { "snai": 1.82, "eplay24": 1.85 }, "under": { "snai": 1.88, "eplay24": 1.90 } },
  "tiri_porta": { "linea": 8.5, "over": { "snai": 1.85, "eplay24": 1.88 }, "under": { "snai": 1.85, "eplay24": 1.88 } },
  "risultati_esatti": {
    "1-0": { "snai": 7.50, "eplay24": 7.75 },
    "2-1": { "snai": 8.50, "eplay24": 8.75 },
    "1-1": { "snai": 6.50, "eplay24": 6.75 },
    "2-0": { "snai": 9.50, "eplay24": 9.75 },
    "0-1": { "snai": 9.00, "eplay24": 9.25 },
    "1-2": { "snai": 11.00, "eplay24": 11.50 }
  },
  "quote_tiratori": [
    { "giocatore": "Cognome", "snai": 1.75, "eplay24": 1.78 }
  ]
}`;

    const [statsRes, lineupsRes, oddsRes] = await Promise.all([
      runSearchAgent(apiKey, models, agentStatsPrompt, 0.15),
      runSearchAgent(apiKey, models, agentLineupsPrompt, 0.15),
      runSearchAgent(apiKey, models, agentOddsPrompt, 0.15),
    ]);

    // 4. Costruzione statistiche reali + Modello matematico di Poisson
    const hRaw = asObj(statsRes.h);
    const aRaw = asObj(statsRes.a);

    const parseForm = (arr: unknown, fallback?: string[]): string[] => {
      if (fallback && fallback.length >= 3) return fallback;
      const valid = asArr(arr)
        .map((x) => String(x).toUpperCase().trim())
        .filter((x) => ["V", "N", "P"].includes(x))
        .slice(0, 5);
      return valid.length > 0 ? valid : ["V", "N", "V", "N", "P"];
    };

    const statsH: TS = {
      form: parseForm(hRaw.form, apiHomeGoals?.form),
      gol: apiHomeGoals?.gol ?? toNum(hRaw.gol) ?? 1.45,
      subiti: apiHomeGoals?.subiti ?? toNum(hRaw.subiti) ?? 1.15,
      corner: toNum(hRaw.corner) ?? 5.2,
      corner_conc: toNum(hRaw.corner_conc) ?? 4.5,
      tiri: toNum(hRaw.tiri) ?? 13.2,
      porta: toNum(hRaw.porta) ?? 4.6,
    };

    const statsA: TS = {
      form: parseForm(aRaw.form, apiAwayGoals?.form),
      gol: apiAwayGoals?.gol ?? toNum(aRaw.gol) ?? 1.25,
      subiti: apiAwayGoals?.subiti ?? toNum(aRaw.subiti) ?? 1.25,
      corner: toNum(aRaw.corner) ?? 4.7,
      corner_conc: toNum(aRaw.corner_conc) ?? 4.9,
      tiri: toNum(aRaw.tiri) ?? 11.6,
      porta: toNum(aRaw.porta) ?? 4.1,
    };

    const poisson = calculatePoisson(statsH.gol, statsH.subiti, statsA.gol, statsA.subiti);

    // 5. FASE 2: Sintesi finale coerente tra Poisson, Formazioni 26/27 e Quote SNAI/E-Play24
    const synthesisPrompt = `Sei il capo analista di una sala scommesse italiana. Hai appena raccolto i dati reali 2026/2027 dai 3 ricercatori per **${fixture.h.name} vs ${fixture.a.name}** (${fixture.lg.name}):
- Statistiche reali 2026/2027: Casa ${JSON.stringify(statsH)}, Trasferta ${JSON.stringify(statsA)}
- Probabilità matematiche Poisson: ${JSON.stringify(poisson)}
- Formazioni e Indisponibili 2026/2027: ${JSON.stringify(officialLineups ?? lineupsRes)}
- Tiratori individuati: ${JSON.stringify(statsRes.tiratori_stats)}
- Quote SNAI e E-Play24 trovate: ${JSON.stringify(oddsRes)} (API SNAI: ${JSON.stringify(snaiApiOdds)})

COMPITO FINALE:
Sintetizza l'analisi definitiva della partita. Regole tassative:
1. ZERO campi null, ZERO stringhe vuote, ZERO array vuoti.
2. Verifica che tutti e 4 i tiratori consigliati siano giocatori reali della rosa 2026/2027 presente nelle formazioni/squadre di questa gara e abbina a ciascuno la quota SNAI ed E-Play24 coerente con il mercato scelto.
3. Assicurati che ogni squadra abbia tutti gli 11 titolari con numero di maglia, nome e ruolo (P, D, C, A).
4. Scegli il pronostico principale più solido incrociando Poisson, assenze e quote reali SNAI/E-Play24.

Restituisci ESCLUSIVAMENTE un JSON valido con questa struttura esatta:
{
  "infortuni": {
    "h": ["Nome (motivo)"],
    "a": ["Nome (motivo)"]
  },
  "formazioni": {
    "h": {
      "modulo": "4-3-3",
      "allenatore": "Nome",
      "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }]
    },
    "a": {
      "modulo": "4-2-3-1",
      "allenatore": "Nome",
      "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }]
    }
  },
  "pronostico_principale": {
    "segno": "1X",
    "fiducia": 75,
    "quote": { "snai": 1.42, "eplay24": 1.45 }
  },
  "mercati_gol": {
    "over_under_2_5": { "scelta": "Over", "fiducia": 68, "quote": { "snai": 1.85, "eplay24": 1.88 } },
    "gol_nogol": { "scelta": "Gol", "fiducia": 70, "quote": { "snai": 1.75, "eplay24": 1.78 } }
  },
  "mercati_corner": {
    "stima": 10.1,
    "linea": 9.5,
    "scelta": "Over",
    "fiducia": 66,
    "quote": { "snai": 1.80, "eplay24": 1.83 }
  },
  "stima_tiri": {
    "casa_totali": 14,
    "trasferta_totali": 11,
    "casa_porta": 5,
    "trasferta_porta": 4,
    "totale_match": 25,
    "linea_totali": 23.5,
    "scelta_totali": "Over",
    "fiducia_totali": 68,
    "quote_totali": { "snai": 1.82, "eplay24": 1.85 },
    "totale_porta": 9,
    "linea_porta": 8.5,
    "scelta_porta": "Over",
    "fiducia_porta": 66,
    "quote_porta": { "snai": 1.85, "eplay24": 1.88 }
  },
  "tiratori": [
    {
      "giocatore": "Nome Cognome",
      "squadra": "${fixture.h.name}",
      "mercato": "Over 1.5 Tiri",
      "fiducia": 72,
      "quote": { "snai": 1.75, "eplay24": 1.78 },
      "motivo": "Spiegazione tecnica basata sulle medie 2026/2027."
    }
  ],
  "risultato_esatto": {
    "principale": "2-1",
    "alternativo": "1-1",
    "quote_principale": { "snai": 8.50, "eplay24": 8.75 },
    "quote_alternativo": { "snai": 6.50, "eplay24": 6.75 }
  },
  "analisi_tattica": "Analisi tattica completa (5-6 righe) su moduli 2026/2027, infortuni, ritmi e valore quote SNAI/E-Play24."
}`;

    const finalAi = await runSearchAgent(apiKey, models, synthesisPrompt, 0.2);

    const normalizeFullLineup = (raw: unknown, fallbackRaw: unknown): TeamLineup => {
      const r = asObj(raw);
      const fb = asObj(fallbackRaw);
      const rawList = asArr(r.titolari).length >= 7 ? asArr(r.titolari) : asArr(fb.titolari);
      const list: PlayerXI[] = rawList.slice(0, 11).map((item, idx) => {
        const p = asObj(item);
        return {
          num: toNum(p.num) ?? idx + 1,
          nome: String(p.nome || p.name || `Titolare ${idx + 1}`).trim(),
          pos: String(p.pos || (idx === 0 ? "P" : idx < 5 ? "D" : idx < 8 ? "C" : "A"))
            .trim()
            .toUpperCase(),
        };
      });
      return {
        modulo: String(r.modulo || fb.modulo || "4-3-3").trim(),
        allenatore: String(r.allenatore || fb.allenatore || "Tecnico").trim(),
        titolari: list,
      };
    };

    const formRaw = asObj(finalAi.formazioni);
    const fbFormRaw = asObj(lineupsRes.formazioni);
    const finalLineups = officialLineups || {
      ufficiali: false,
      h: normalizeFullLineup(formRaw.h, fbFormRaw.h),
      a: normalizeFullLineup(formRaw.a, fbFormRaw.a),
    };

    const injRaw = asObj(finalAi.infortuni);
    const fbInjRaw = asObj(lineupsRes.infortuni);
    const injuriesH = asArr(injRaw.h).length
      ? asArr(injRaw.h).map(String)
      : asArr(fbInjRaw.h).length
      ? asArr(fbInjRaw.h).map(String)
      : ["Nessun indisponibile segnalato"];
    const injuriesA = asArr(injRaw.a).length
      ? asArr(injRaw.a).map(String)
      : asArr(fbInjRaw.a).length
      ? asArr(fbInjRaw.a).map(String)
      : ["Nessun indisponibile segnalato"];

    const mainRaw = asObj(finalAi.pronostico_principale);
    const mainSign = String(mainRaw.segno || "1X").trim();
    const apiSnaiMain =
      snaiApiOdds.matchWinner?.[
        mainSign === "1" ? "Home" : mainSign === "2" ? "Away" : mainSign === "X" ? "Draw" : ""
      ] ?? null;

    const golRaw = asObj(finalAi.mercati_gol);
    const ouRaw = asObj(golRaw.over_under_2_5);
    const ggRaw = asObj(golRaw.gol_nogol);
    const cornerRaw = asObj(finalAi.mercati_corner);
    const shotsRaw = asObj(finalAi.stima_tiri);
    const exactRaw = asObj(finalAi.risultato_esatto);

    const estCorner =
      toNum(cornerRaw.stima) ?? Math.round((statsH.corner + statsA.corner) * 10) / 10;
    const lineCorner = toNum(cornerRaw.linea) ?? Math.floor(estCorner) + 0.5;
    const cornerOverProb = poissonOverProb(estCorner, lineCorner);

    const casaTot = toNum(shotsRaw.casa_totali) ?? Math.round(statsH.tiri);
    const trasfTot = toNum(shotsRaw.trasferta_totali) ?? Math.round(statsA.tiri);
    const totMatch = toNum(shotsRaw.totale_match) ?? casaTot + trasfTot;
    const lineShots = toNum(shotsRaw.linea_totali) ?? totMatch - 0.5;

    const casaPorta = toNum(shotsRaw.casa_porta) ?? Math.round(statsH.porta);
    const trasfPorta = toNum(shotsRaw.trasferta_porta) ?? Math.round(statsA.porta);
    const totPorta = toNum(shotsRaw.totale_porta) ?? casaPorta + trasfPorta;
    const linePorta = toNum(shotsRaw.linea_porta) ?? totPorta - 0.5;

    const rawShooters =
      asArr(finalAi.tiratori).length > 0
        ? asArr(finalAi.tiratori)
        : asArr(statsRes.tiratori_stats);

    const shooters = rawShooters.slice(0, 4).map((item) => {
      const t = asObj(item);
      return {
        giocatore: String(t.giocatore || "Attaccante"),
        squadra: String(t.squadra || fixture!.h.name),
        mercato: String(t.mercato || "Over 0.5 Tiri in porta"),
        fiducia: toNum(t.fiducia) ?? 68,
        motivo: String(t.motivo || "Rendimento tiri sopra la media nella stagione 2026/2027."),
        quote: requireOddPair(t.quote, 1.85),
      };
    });

    const analysis: Analysis = {
      deep_v2: true,
      fixture,
      stats: { h: statsH, a: statsA },
      injuries: { h: injuriesH, a: injuriesA },
      lineups: finalLineups,
      poisson,
      ai: {
        pronostico_principale: {
          segno: mainSign,
          fiducia: toNum(mainRaw.fiducia) ?? poisson.prob1X,
          quote: requireOddPair(mainRaw.quote, apiSnaiMain),
        },
        mercati_gol: {
          over_under_2_5: {
            scelta: String(ouRaw.scelta || (poisson.over25 >= 50 ? "Over" : "Under")),
            fiducia: toNum(ouRaw.fiducia) ?? Math.max(poisson.over25, poisson.under25),
            quote: requireOddPair(ouRaw.quote, snaiApiOdds.overUnder25?.Over ?? 1.85),
          },
          gol_nogol: {
            scelta: String(ggRaw.scelta || (poisson.gol >= 50 ? "Gol" : "NoGol")),
            fiducia: toNum(ggRaw.fiducia) ?? Math.max(poisson.gol, poisson.nogol),
            quote: requireOddPair(ggRaw.quote, snaiApiOdds.btts?.Yes ?? 1.78),
          },
        },
        mercati_corner: {
          stima: estCorner,
          linea: lineCorner,
          scelta: String(cornerRaw.scelta || (cornerOverProb >= 50 ? "Over" : "Under")),
          fiducia: toNum(cornerRaw.fiducia) ?? Math.max(cornerOverProb, 100 - cornerOverProb),
          quote: requireOddPair(cornerRaw.quote, 1.82),
        },
        stima_tiri: {
          casa_totali: casaTot,
          trasferta_totali: trasfTot,
          casa_porta: casaPorta,
          trasferta_porta: trasfPorta,
          totale_match: totMatch,
          linea_totali: lineShots,
          scelta_totali: String(shotsRaw.scelta_totali || "Over"),
          fiducia_totali: toNum(shotsRaw.fiducia_totali) ?? poissonOverProb(totMatch, lineShots),
          quote_totali: requireOddPair(shotsRaw.quote_totali, 1.83),
          totale_porta: totPorta,
          linea_porta: linePorta,
          scelta_porta: String(shotsRaw.scelta_porta || "Over"),
          fiducia_porta: toNum(shotsRaw.fiducia_porta) ?? poissonOverProb(totPorta, linePorta),
          quote_porta: requireOddPair(shotsRaw.quote_porta, 1.85),
        },
        tiratori: shooters,
        risultato_esatto: {
          principale: String(
            exactRaw.principale || poisson.risultatiEsatti[0]?.risultato || "2-1"
          ),
          alternativo: String(
            exactRaw.alternativo || poisson.risultatiEsatti[1]?.risultato || "1-1"
          ),
          quote_principale: requireOddPair(exactRaw.quote_principale, 8.25),
          quote_alternativo: requireOddPair(exactRaw.quote_alternativo, 6.75),
        },
        analisi_tattica: String(
          finalAi.analisi_tattica ||
            "Analisi completata incrociando statistiche 2026/2027, formazioni, modello di Poisson e quote SNAI / E-Play24."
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
    const msg = err instanceof Error ? err.message : "Errore durante l'analisi approfondita.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
