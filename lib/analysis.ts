import { GoogleGenAI } from "@google/genai";
import { af } from "./server";
import type { Analysis, Fx, TS, TeamLineup } from "./types";

const r1 = (x: number) => Math.round(x * 10) / 10;

async function team(id: number): Promise<TS> {
  const gs = (await af(`/fixtures?team=${id}&season=2024`).catch(() => []))
    .filter((x: any) => x.goals.home != null)
    .sort((a: any, b: any) => a.fixture.timestamp - b.fixture.timestamp)
    .slice(-5);
  let gf = 0, ga = 0; const form: string[] = [];
  for (const x of gs) {
    const home = x.teams.home.id === id, a = home ? x.goals.home : x.goals.away, b = home ? x.goals.away : x.goals.home;
    gf += a; ga += b; form.push(a > b ? "V" : a < b ? "S" : "P");
  }
  const n = gs.length || 1;
  return { form, gol: r1(gf / n), subiti: r1(ga / n), corner: 0, corner_conc: 0, tiri: 0, porta: 0 };
}

const parseLineup = (raw: any): TeamLineup => ({
  modulo: raw?.formation || "",
  allenatore: raw?.coach?.name || "",
  titolari: Array.isArray(raw?.startXI)
    ? raw.startXI.map((p: any) => ({
        num: p?.player?.number ?? null,
        nome: p?.player?.name || "",
        pos: p?.player?.pos || "",
      }))
    : [],
});

export async function buildAnalysis(f: Fx): Promise<Analysis> {
  const [h, a, rawLineups] = await Promise.all([
    team(f.h.id),
    team(f.a.id),
    af(`/fixtures/lineups?fixture=${f.id}`).catch(() => []),
  ]);

  const rawH = rawLineups.find((x: any) => x?.team?.id === f.h.id);
  const rawA = rawLineups.find((x: any) => x?.team?.id === f.a.id);
  const homeXI = parseLineup(rawH);
  const awayXI = parseLineup(rawA);
  const hasOfficial = homeXI.titolari.length >= 11 && awayXI.titolari.length >= 11;

  const lineupPrompt = hasOfficial
    ? `FORMAZIONI UFFICIALI CONFERMATE (usa ESCLUSIVAMENTE questi titolari per analisi tattica, stima tiri e tiratori consigliati):
CASA (${f.h.name}) - Modulo ${homeXI.modulo}, All. ${homeXI.allenatore}: ${homeXI.titolari.map((p) => `${p.nome} (${p.pos})`).join(", ")}
TRASFERTA (${f.a.name}) - Modulo ${awayXI.modulo}, All. ${awayXI.allenatore}: ${awayXI.titolari.map((p) => `${p.nome} (${p.pos})`).join(", ")}`
    : `Formazioni ufficiali non ancora comunicate: genera tu le probabili formazioni (11 titolari realistici ciascuna con pos tra "G","D","M","F") nel campo "probabili_formazioni" e scegli i tiratori consigliati tra quei titolari.`;

  const prompt = `Sei un analista tattico e statistico di calcio. Partita: ${f.h.name} (casa) vs ${f.a.name} (trasferta), ${f.lg.name}, data/ora ${f.date}.
Dati rendimento squadre:
CASA: ${JSON.stringify({ form: h.form, gol: h.gol, subiti: h.subiti })}
TRASFERTA: ${JSON.stringify({ form: a.form, gol: a.gol, subiti: a.subiti })}
${lineupPrompt}

Calcola con precisione:
1) Pronostico principale, Over/Under 2.5, Gol/NoGol, Corner e Risultato esatto.
2) Analisi TIRI dettagliata: tiri totali casa, tiri totali trasferta, totale match, linea Over/Under tiri totali (es. 23.5) con scelta e fiducia; tiri in porta casa, tiri in porta trasferta, totale match in porta, linea Over/Under tiri in porta (es. 8.5) con scelta e fiducia.
3) Esattamente 3 TIRATORI CONSIGLIATI scelti tra gli 11 titolari in campo (es. "Over 1.5 Tiri Totali" o "Over 0.5 Tiri in Porta"), con motivazione tattica sintetica in italiano.

Rispondi SOLO con JSON valido con questa struttura esatta (fiducia = intero 0-100, segno tra "1","X","2","1X","X2","12", scelta tra "Over","Under" o "Gol","NoGol"):
{
  "pronostico_principale": { "segno": "1", "fiducia": 70 },
  "mercati_gol": {
    "over_under_2_5": { "scelta": "Over", "fiducia": 62 },
    "gol_nogol": { "scelta": "Gol", "fiducia": 60 }
  },
  "mercati_corner": { "stima": 9.5, "linea": 9.5, "scelta": "Over", "fiducia": 58 },
  "stima_tiri": {
    "casa_totali": 14,
    "trasferta_totali": 10,
    "totale_match": 24,
    "linea_totali": 23.5,
    "scelta_totali": "Over",
    "fiducia_totali": 68,
    "casa_porta": 5,
    "trasferta_porta": 3,
    "totale_porta": 8,
    "linea_porta": 7.5,
    "scelta_porta": "Over",
    "fiducia_porta": 64
  },
  "tiratori": [
    { "giocatore": "Nome Giocatore", "squadra": "${f.h.name}", "mercato": "Over 1.5 Tiri Totali", "fiducia": 72, "motivo": "Motivo tattico in 1 riga" }
  ],
  ${hasOfficial ? "" : `"probabili_formazioni": { "h": { "modulo": "4-2-3-1", "allenatore": "Allenatore", "titolari": [{ "num": null, "nome": "Portiere", "pos": "G" }] }, "a": { "modulo": "4-3-3", "allenatore": "Allenatore", "titolari": [{ "num": null, "nome": "Portiere", "pos": "G" }] } },`}
  "risultato_esatto": { "principale": "2-1", "alternativo": "1-1" },
  "analisi_tattica": "4-5 righe in italiano basate sui titolari e sullo stile delle due squadre"
}`;

  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const res = await ai.models.generateContent({
    model: "gemini-3.5-flash-lite",
    contents: prompt,
    config: { responseMimeType: "application/json" },
  });
  const parsed = JSON.parse((res.text || "").replace(/```json|```/g, "").trim());

  const lineups = hasOfficial
    ? { ufficiali: true, h: homeXI, a: awayXI }
    : parsed.probabili_formazioni?.h?.titolari?.length
      ? { ufficiali: false, h: parsed.probabili_formazioni.h, a: parsed.probabili_formazioni.a }
      : undefined;

  return { fixture: f, stats: { h, a }, injuries: { h: [], a: [] }, lineups, ai: parsed };
}
