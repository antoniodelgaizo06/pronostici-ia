import { GoogleGenAI } from "@google/genai";
import { af } from "./server";
import type { Analysis, Fx, TS } from "./types";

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

export async function buildAnalysis(f: Fx): Promise<Analysis> {
  const h = await team(f.h.id), a = await team(f.a.id);
  const injuries = { h: [] as string[], a: [] as string[] };
  const prompt = `Sei un analista di calcio. Partita: ${f.h.name} (casa) vs ${f.a.name} (trasferta), ${f.lg.name} (${f.date}).
Dati base squadre (ultime 5 gare disponibili):
CASA: ${JSON.stringify({ form: h.form, gol: h.gol, subiti: h.subiti })}
TRASFERTA: ${JSON.stringify({ form: a.form, gol: a.gol, subiti: a.subiti })}
Valuta lo stile di gioco, la forza delle rose e il contesto attuale nella competizione ${f.lg.name} per stimare anche corner e tiri.
Rispondi SOLO con JSON valido con questa struttura (fiducia = intero 0-100, segno tra "1","X","2","1X","X2","12"):
{"pronostico_principale":{"segno":"1","fiducia":70},"mercati_gol":{"over_under_2_5":{"scelta":"Over","fiducia":60},"gol_nogol":{"scelta":"Gol","fiducia":60}},"mercati_corner":{"stima":9.5,"linea":9.5,"scelta":"Over","fiducia":55},"stima_tiri":{"casa_totali":13,"trasferta_totali":9,"casa_porta":5,"trasferta_porta":3},"risultato_esatto":{"principale":"2-1","alternativo":"1-1"},"analisi_tattica":"4-5 righe in italiano"}`;
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const res = await ai.models.generateContent({ model: "gemini-3.5-flash-lite", contents: prompt, config: { responseMimeType: "application/json" } });
  const parsed = JSON.parse((res.text || "").replace(/```json|```/g, "").trim());
  return { fixture: f, stats: { h, a }, injuries, ai: parsed };
}
