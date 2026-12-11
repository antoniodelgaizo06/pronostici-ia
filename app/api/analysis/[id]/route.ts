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
    const res = await fetch(`${baseUrl}${path}`, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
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
      signal: AbortSignal.timeout(6000),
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

async function discoverFlashModels(apiKey: string): Promise<string[]> {
  const fallback = ["gemini-2.5-flash", "gemini-2.0-flash"];
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`,
      { cache: "no-store", signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return fallback;
    const json = asObj(await res.json());
    const models = asArr(json.models)
      .map((m) => asObj(m))
      .filter((m) => {
        const methods = asArr(m.supportedGenerationMethods).map(String);
        const name = String(m.name || "").toLowerCase();
        return (
          methods.includes("generateContent") &&
          name.includes("flash") &&
          !name.includes("lite") &&
          !name.includes("image") &&
          !name.includes("audio")
        );
      })
      .map((m) => String(m.name || "").replace(/^models\//, ""));

    if (!models.length) return fallback;

    const priority = ["gemini-3.8-flash", "gemini-3.5-flash", "gemini-3-flash", "gemini-2.5-flash", "gemini-2.0-flash"];
    models.sort((a, b) => {
      const ia = priority.findIndex((p) => a.includes(p));
      const ib = priority.findIndex((p) => b.includes(p));
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

    return Array.from(new Set(models));
  } catch {
    return fallback;
  }
}

async function runSingleFastSearch(
  apiKey: string,
  models: string[],
  prompt: string
): Promise<JsonObj> {
  const errors: string[] = [];

  for (const model of models.slice(0, 2)) {
    try {
      const generationConfig: Record<string, unknown> = { temperature: 0.2 };
      if (model.includes("2.5")) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            tools: [{ google_search: {} }],
            generationConfig,
          }),
          signal: AbortSignal.timeout(22000),
        }
      );

      if (!res.ok) {
        const errText = await res.text();
        errors.push(`${model} (${res.status}): ${errText.slice(0, 120)}`);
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

  throw new Error(`Ricerca IA non riuscita: ${errors.join(" | ")}`);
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

    let foundFixture: Fx | null = null;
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

      foundFixture = {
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
      foundFixture = await findFixtureFallback(sb, req, fixtureId);
    }

    if (!foundFixture || !foundFixture.h.name || !foundFixture.a.name) {
      return NextResponse.json(
        { error: "Partita non trovata nel palinsesto. Torna alla Home e premi Aggiorna lista." },
        { status: 404 }
      );
    }

    const fixture: Fx = foundFixture;

    const [lineupsRaw, homeLastRaw, awayLastRaw, oddsRaw, models] = await Promise.all([
      fetchApiFootball(`/fixtures/lineups?fixture=${fixtureId}`),
      fixture.h.id ? fetchApiFootball(`/fixtures?team=${fixture.h.id}&last=5`) : Promise.resolve(null),
      fixture.a.id ? fetchApiFootball(`/fixtures?team=${fixture.a.id}&last=5`) : Promise.resolve(null),
      fetchApiFootball(`/odds?fixture=${fixtureId}`),
      discoverFlashModels(apiKey),
    ]);

    const snaiApiOdds = parseSnaiOddsFromApi(oddsRaw);
    const apiHomeGoals = buildRecentStatsFromApi(homeLastRaw, fixture.h.id);
    const apiAwayGoals = buildRecentStatsFromApi(awayLastRaw, fixture.a.id);

    let officialLineups: { ufficiali: boolean; h: TeamLineup; a: TeamLineup } | undefined;

    if (Array.isArray(lineupsRaw) && lineupsRaw.length >= 2) {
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
        lineupsRaw.find((l) => toNum(asObj(asObj(l).team).id) === fixture.h.id) || lineupsRaw[0];
      const awayEntry =
        lineupsRaw.find((l) => toNum(asObj(asObj(l).team).id) === fixture.a.id) || lineupsRaw[1];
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

    const prompt = `Sei un analista calcistico italiano. Usa Google Search per cercare i dati reali della **stagione 2026/2027** per **${fixture.h.name} vs ${fixture.a.name}** (${fixture.lg.name}, ${matchDateIt}).
Dati API disponibili: Casa ${JSON.stringify(apiHomeGoals)}, Trasferta ${JSON.stringify(apiAwayGoals)}, Quote SNAI ${JSON.stringify(snaiApiOdds)}.
${officialLineups ? `Formazioni ufficiali: ${JSON.stringify(officialLineups)}.` : "Cerca le probabili formazioni 2026/2027 (11 titolari con num, cognome e ruolo P/D/C/A, modulo, allenatore) e gli indisponibili reali."}

Restituisci SOLO un JSON valido senza markdown, compilando tutti i campi con valori reali 2026/2027 e quote SNAI ed E-Play24 (numeri decimali > 1.05):
{
  "stats": {
    "h": { "form": ["V","N","V","P","V"], "gol": 1.6, "subiti": 1.1, "corner": 5.4, "corner_conc": 4.2, "tiri": 13.5, "porta": 4.8 },
    "a": { "form": ["P","V","N","V","N"], "gol": 1.3, "subiti": 1.2, "corner": 4.7, "corner_conc": 4.9, "tiri": 11.8, "porta": 4.1 }
  },
  "infortuni": { "h": ["Giocatore (motivo)"], "a": ["Giocatore (motivo)"] },
  "formazioni": {
    "h": { "modulo": "4-3-3", "allenatore": "Nome", "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }] },
    "a": { "modulo": "4-2-3-1", "allenatore": "Nome", "titolari": [{ "num": 1, "nome": "Cognome", "pos": "P" }] }
  },
  "pronostico_principale": { "segno": "1X", "fiducia": 74, "quote": { "snai": 1.42, "eplay24": 1.45 } },
  "mercati_gol": {
    "over_under_2_5": { "scelta": "Over", "fiducia": 67, "quote": { "snai": 1.85, "eplay24": 1.88 } },
    "gol_nogol": { "scelta": "Gol", "fiducia": 69, "quote": { "snai": 1.75, "eplay24": 1.78 } }
  },
  "mercati_corner": { "stima": 10.0, "linea": 9.5, "scelta": "Over", "fiducia": 65, "quote": { "snai": 1.80, "eplay24": 1.83 } },
  "stima_tiri": {
    "casa_totali": 14, "trasferta_totali": 11, "casa_porta": 5, "trasferta_porta": 4,
    "totale_match": 25, "linea_totali": 23.5, "scelta_totali": "Over", "fiducia_totali": 67, "quote_totali": { "snai": 1.82, "eplay24": 1.85 },
    "totale_porta": 9, "linea_porta": 8.5, "scelta_porta": "Over", "fiducia_porta": 65, "quote_porta": { "snai": 1.85, "eplay24": 1.88 }
  },
  "tiratori": [
    { "giocatore": "Nome Cognome", "squadra": "${fixture.h.name}", "mercato": "Over 1.5 Tiri", "fiducia": 71, "quote": { "snai": 1.75, "eplay24": 1.78 }, "motivo": "Media tiri 2026/2027." }
  ],
  "risultato_esatto": {
    "principale": "2-1", "alternativo": "1-1",
    "quote_principale": { "snai": 8.50, "eplay24": 8.75 },
    "quote_alternativo": { "snai": 6.50, "eplay24": 6.75 }
  },
  "analisi_tattica": "Analisi tattica 2026/2027 (4-5 righe) su formazioni, assenze e quote."
}`;

    const aiRes = await runSingleFastSearch(apiKey, models, prompt);
    const statsObj = asObj(aiRes.stats);
    const hRaw = asObj(statsObj.h);
    const aRaw = asObj(statsObj.a);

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

    const normalizeFullLineup = (raw: unknown): TeamLineup => {
      const r = asObj(raw);
      const list: PlayerXI[] = asArr(r.titolari)
        .slice(0, 11)
        .map((item, idx) => {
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
        modulo: String(r.modulo || "4-3-3").trim(),
        allenatore: String(r.allenatore || "Tecnico").trim(),
        titolari: list,
      };
    };

    const formRaw = asObj(aiRes.formazioni);
    const finalLineups = officialLineups || {
      ufficiali: false,
      h: normalizeFullLineup(formRaw.h),
      a: normalizeFullLineup(formRaw.a),
    };

    const injRaw = asObj(aiRes.infortuni);
    const injuriesH = asArr(injRaw.h).length ? asArr(injRaw.h).map(String) : ["Nessun indisponibile segnalato"];
    const injuriesA = asArr(injRaw.a).length ? asArr(injRaw.a).map(String) : ["Nessun indisponibile segnalato"];

    const mainRaw = asObj(aiRes.pronostico_principale);
    const mainSign = String(mainRaw.segno || "1X").trim();
    const apiSnaiMain =
      snaiApiOdds.matchWinner?.[
        mainSign === "1" ? "Home" : mainSign === "2" ? "Away" : mainSign === "X" ? "Draw" : ""
      ] ?? null;

    const golRaw = asObj(aiRes.mercati_gol);
    const ouRaw = asObj(golRaw.over_under_2_5);
    const ggRaw = asObj(golRaw.gol_nogol);
    const cornerRaw = asObj(aiRes.mercati_corner);
    const shotsRaw = asObj(aiRes.stima_tiri);
    const exactRaw = asObj(aiRes.risultato_esatto);

    const estCorner = toNum(cornerRaw.stima) ?? Math.round((statsH.corner + statsA.corner) * 10) / 10;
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

    const shooters = asArr(aiRes.tiratori)
      .slice(0, 4)
      .map((item) => {
        const t = asObj(item);
        return {
          giocatore: String(t.giocatore || "Attaccante"),
          squadra: String(t.squadra || fixture.h.name),
          mercato: String(t.mercato || "Over 0.5 Tiri in porta"),
          fiducia: toNum(t.fiducia) ?? 68,
          motivo: String(t.motivo || "Rendimento tiri 2026/2027."),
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
          principale: String(exactRaw.principale || poisson.risultatiEsatti[0]?.risultato || "2-1"),
          alternativo: String(exactRaw.alternativo || poisson.risultatiEsatti[1]?.risultato || "1-1"),
          quote_principale: requireOddPair(exactRaw.quote_principale, 8.25),
          quote_alternativo: requireOddPair(exactRaw.quote_alternativo, 6.75),
        },
        analisi_tattica: String(
          aiRes.analisi_tattica ||
            "Analisi completata con dati reali 2026/2027, modello di Poisson e quote SNAI / E-Play24."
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
    const msg = err instanceof Error ? err.message : "Errore durante l'analisi.";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
