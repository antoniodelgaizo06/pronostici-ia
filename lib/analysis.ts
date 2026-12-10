import { GoogleGenAI } from "@google/genai";
import { af } from "./server";
import type { Analysis, Fx, TS } from "./types";

const STATS_N = 2; // partite per cui scarico le statistiche dettagliate
const r1 = (x: number) => Math.round(x * 10) / 10;
const val = (t: any, type: string) => Number(t.statistics.find((s: any) => s.type === type)?.value) || 0;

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
  const t = { cf: 0, ca: 0, sh: 0, sot: 0, n: 0 };
  for (const x of gs.slice(-STATS_N)) {
    const s = await af(`/fixtures/statistics?fixture=${x.fixture.id}`).catch(() => []);
    const me = s.find((y: any) => y.team.id === id), op = s.find((y: any) => y.team.id !== id);
    if (!me || !op) continue;
    t.cf += val(me, "Corner Kicks"); t.ca += val(op, "Corner Kicks"); t.sh += val(me, "Total Shots"); t.sot += val(me, "Shots on Goal"); t.n++;
  }
  const n = gs.length || 1, m = t.n || 1;
  return { form, gol: r1(gf / n), subiti: r1(ga / n), corner: r1(t.cf / m), corner_conc: r1(t.ca / m), tiri: r1(t.sh / m), porta: r1(t.sot / m) };
}

export async function buildAnalysis(f: Fx): Promise<Analysis> {
  const h = await team(f.h.id), a = await team(f.a.id);
  const inj = await af(`/injuries?fixture=${f.id}`).catch(() => []);
  const list = (id: number) => inj.filter((i: any) => i.team.id === id).slice(0, 6).map((i: any) => `${i.player.name} (${i.player.reason || i.player.type})`);
  const injuries = { h: list(f.h.id), a: list(f.a.id) };
  const prompt = `Sei un analista di calcio. Partita: ${f.h.name} (casa) vs ${f.a.name} (trasferta), ${f.lg.name} (${f.date}).
Statistiche storiche di riferimento squadre (ultime 5 gare disponibili, corner/tiri su ${STATS_N} gare):
CASA: ${JSON.stringify(h)}
TRASFERTA: ${JSON.stringify(a)}
Infortuni segnalati casa: ${injuries.h.join(", ") || "nessuno rilevante"}. Infortuni segnalati trasferta: ${injuries.a.join(", ") || "nessuno rilevante"}.
Valuta anche il valore e il contesto attuale delle due squadre nella competizione ${f.lg.name}.
Rispondi SOLO con JSON valido con questa struttura (fiducia = intero 0-100, segno tra "1","X","2","1X","X2","12"):
{"pronostico_principale":{"segno":"1","fiducia":70},"mercati_gol":{"over_under_2_5":{"scelta":"Over","fiducia":60},"gol_nogol":{"scelta":"Gol","fiducia":60}},"mercati_corner":{"stima":9.5,"linea":9.5,"scelta":"Over","fiducia":55},"stima_tiri":{"casa_totali":13,"trasferta_totali":9,"casa_porta":5,"trasferta_porta":3},"risultato_esatto":{"principale":"2-1","alternativo":"1-1"},"analisi_tattica":"4-5 righe in italiano"}`;
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
  const res = await ai.models.generateContent({ model: "gemini-2.5-flash", contents: prompt, config: { responseMimeType: "application/json" } });
  const parsed = JSON.parse((res.text || "").replace(/```json|```/g, "").trim());
  return { fixture: f, stats: { h, a }, injuries, ai: parsed };
}
