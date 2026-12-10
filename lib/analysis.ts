import { GoogleGenAI } from "@google/genai";
import { af } from "./server";
import type { Analysis, Fx, TS, TeamLineup } from "./types";

const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

const normTS = (raw: any): TS => ({
  form: Array.isArray(raw?.form) ? raw.form.slice(0, 5).map((x: any) => String(x).toUpperCase()) : [],
  gol: Number(raw?.gol) || 0,
  subiti: Number(raw?.subiti) || 0,
  corner: 0,
  corner_conc: 0,
  tiri: 0,
  porta: 0,
});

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

async function generateWithRetry(ai: GoogleGenAI, prompt: string): Promise<string> {
  const attempts: Array<{ model: string; search: boolean }> = [
    { model: "gemini-3-flash", search: true },
    { model: "gemini-3.5-flash-lite", search: true },
    { model: "gemini-3-flash", search: false },
    { model: "gemini-3.5-flash-lite", search: false },
  ];
  for (let i = 0; i < attempts.length; i++) {
    try {
      const res = await ai.models.generateContent({
        model: attempts[i].model,
        contents: prompt,
        config: attempts[i].search
          ? { tools: [{ googleSearch: {} }] }
          : { responseMimeType: "application/json" },
      });
      if (res.text) return res.text;
    } catch (e: any) {
      const msg = String(e?.message || e);
      if (
        msg.includes("503") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("429") ||
        msg.includes("NOT_FOUND") ||
        msg.includes("INVALID_ARGUMENT")
      ) {
        await wait(1200 * (i + 1));
        continue;
      }
      throw e;
    }
  }
  throw new Error("Server IA momentaneamente intasati. Riprova tra 15 secondi.");
}

export async function buildAnalysis(f: Fx): Promise<Analysis> {
  const rawLineups = await af(`/fixtures/lineups?fixture=${f.id}`).catch(() => []);

  const rawH = rawLineups.find((x: any) => x?.team?.id === f.h.id);
  const rawA = rawLineups.find((x: any) => x?.team?.id === f.a.id);
  const homeXI = parseLineup(rawH);
  const awayXI = parseLineup(rawA);
  const hasOfficial = homeXI.titolari.length >= 11 && awayXI.titolari.length >= 11;

  const lineupPrompt = hasOfficial
    ? `FORMAZIONI UFFICIALI CONFERMATE (usa ESCLUSIVAMENTE questi titolari per analisi tattica, stima tiri e tiratori consigliati):
CASA (${f.h.name}) - Modulo ${homeXI.modulo}, All. ${homeXI.allenatore}: ${homeXI.titolari.map((p) => `${p.nome} (${p.pos})`).join(", ")}
TRASFERTA (${f.a.name}) - Modulo ${awayXI.modulo}, All. ${awayXI.allenatore}: ${awayXI.titolari.map((p) => `${p.nome} (${p.pos})`).join(", ")}`
    : `Formazioni ufficiali non ancora uscite: cerca sul web le probabili formazioni aggiornate per questa gara e inserisci gli 11 titolari reali di ciascuna squadra nel campo "probabili_formazioni" (pos tra "G","D","M","F"), scegliendo i tiratori consigliati solo tra quei titolari.`;

  const prompt = `Sei un analista calcistico professionista. Cerca su Google informazioni aggiornate e reali sulla partita:
${f.h.name} (casa) vs ${f.a.name} (trasferta) — Competizione: ${f.lg.name} — Data e ora: ${f.date}.

Verifica sul web prima di rispondere:
- Gli ultimi 5 risultati ufficiali reali di ${f.h.name} e ${f.a.name} nella stagione in corso, la media gol fatti e gol subiti a partita, e la posizione in classifica.
- Eventuali infortunati, squalificati o turnover previsti per questa specifica gara.
- Le medie reali di tiri totali, tiri in porta e calci d'angolo delle due squadre nella stagione attuale.
${lineupPrompt}

Sii realistico e coerente con i veri valori in campo (non forzare Over o segni improbabili se i dati recenti dicono il contrario).
Restituisci ESCLUSIVAMENTE un oggetto JSON valido (senza testo prima o dopo) con questa struttura esatta (fiducia = intero 0-100, segno tra "1","X","2","1X","X2","12", scelta tra "Over","Under" o "Gol","NoGol"):
{
  "stats_h": { "form": ["V","P","V","S","V"], "gol": 1.6, "subiti": 0.8 },
  "stats_a": { "form": ["S","P","V","S","P"], "gol": 1.1, "subiti": 1.4 },
  "pronostico_principale": { "segno": "1", "fiducia": 72 },
  "mercati_gol": {
    "over_under_2_5": { "scelta": "Over", "fiducia": 64 },
    "gol_nogol": { "scelta": "Gol", "fiducia": 61 }
  },
  "mercati_corner": { "stima": 9.5, "linea": 9.5, "scelta": "Over", "fiducia": 58 },
  "stima_tiri": {
    "casa_totali": 14,
    "trasferta_totali": 10,
    "totale_match": 24,
    "linea_totali": 23.5,
    "scelta_totali": "Over",
    "fiducia_totali": 66,
    "casa_porta": 5,
    "trasferta_porta": 3,
    "totale_porta": 8,
    "linea_porta": 7.5,
    "scelta_porta": "Over",
    "fiducia_porta": 63
  },
  "tiratori": [
    { "giocatore": "Nome Giocatore", "squadra": "${f.h.name}", "mercato": "Over 1.5 Tiri Totali", "fiducia": 72, "motivo": "Motivo tattico basato sui dati reali in 1 riga" }
  ],
  ${hasOfficial ? "" : `"probabili_formazioni": { "h": { "modulo": "4-2-3-1", "allenatore": "Allenatore", "titolari": [{ "num": null, "nome": "Portiere", "pos": "G" }] }, "a": { "modulo": "4-3-3", "allenatore": "Allenatore", "titolari": [{ "num": null, "nome": "Portiere", "pos": "G" }] } },`}
  "risultato_esatto": { "principale": "2-1", "alternativo": "1-0" },
  "analisi_tattica": "4-5 righe in italiano basate su forma attuale, assenze reali e titolari in campo"
}`;

  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const rawText = await generateWithRetry(ai, prompt);
  const cleaned = rawText.replace(/```json|```/g, "").trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);

  const lineups = hasOfficial
    ? { ufficiali: true, h: homeXI, a: awayXI }
    : parsed.probabili_formazioni?.h?.titolari?.length
      ? { ufficiali: false, h: parsed.probabili_formazioni.h, a: parsed.probabili_formazioni.a }
      : undefined;

  return {
    fixture: f,
    stats: { h: normTS(parsed.stats_h), a: normTS(parsed.stats_a) },
    injuries: { h: [], a: [] },
    lineups,
    ai: parsed,
  };
}
