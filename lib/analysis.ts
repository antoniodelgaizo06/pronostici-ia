import type { Analysis, Fx, OddsPair, PlayerXI, TS, TeamLineup } from "./types";

type JsonObj = Record<string, unknown>;
const asObj = (v: unknown): JsonObj => (v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObj) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const toNum = (v: unknown, fb = 0): number => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = parseFloat(v.trim().replace(",", ".").replace(/[^0-9.-]/g, ""));
    if (Number.isFinite(n)) return n;
  }
  return fb;
};

const normOdd = (raw: unknown, fb = 1.85): OddsPair => {
  const r = asObj(raw);
  const s = toNum(r.snai ?? r.SNAI, 0);
  const e = toNum(r.eplay24 ?? r["e-play24"] ?? r.EPlay24 ?? r["E-Play24"], 0);
  const snai = s > 1.01 ? Math.round(s * 100) / 100 : fb;
  const eplay24 = e > 1.01 ? Math.round(e * 100) / 100 : Math.round((snai + 0.02) * 100) / 100;
  return { snai, eplay24 };
};

const normTS = (raw: unknown): TS => {
  const r = asObj(raw);
  const f = asArr(r.form)
    .map((x) => String(x).toUpperCase().trim())
    .filter((x) => ["V", "N", "P"].includes(x))
    .slice(0, 5);
  return {
    form: f.length ? f : ["V", "N", "V", "N", "P"],
    gol: toNum(r.gol, 1.4),
    subiti: toNum(r.subiti, 1.2),
    corner: toNum(r.corner, 5.0),
    corner_conc: toNum(r.corner_conc, 4.6),
    tiri: toNum(r.tiri, 12.5),
    porta: toNum(r.porta, 4.3),
  };
};

const normXI = (raw: unknown): TeamLineup => {
  const r = asObj(raw);
  const titolari: PlayerXI[] = asArr(r.titolari)
    .map((item, idx) => {
      const p = asObj(item);
      return {
        num: toNum(p.num, idx + 1),
        nome: String(p.nome || p.name || "").trim(),
        pos: String(p.pos || (idx === 0 ? "P" : idx < 5 ? "D" : idx < 8 ? "C" : "A")).trim().toUpperCase(),
      };
    })
    .filter((p) => p.nome.length > 0)
    .slice(0, 11);

  return {
    modulo: String(r.modulo || "4-3-3").trim(),
    allenatore: String(r.allenatore || "Tecnico").trim(),
    titolari,
  };
};

export function buildFallbackAnalysis(fixture: Fx, raw: unknown): Analysis {
  const parsed = asObj(raw);
  const fRaw = asObj(parsed.formazioni);
  const lineups =
    fRaw.h || fRaw.a
      ? {
          ufficiali: Boolean(fRaw.ufficiali),
          h: normXI(fRaw.h),
          a: normXI(fRaw.a),
        }
      : undefined;

  const mainR = asObj(parsed.pronostico_principale);
  const gRaw = asObj(parsed.mercati_gol);
  const ouR = asObj(gRaw.over_under_2_5);
  const ggR = asObj(gRaw.gol_nogol);
  const cRaw = asObj(parsed.mercati_corner);
  const shRaw = asObj(parsed.stima_tiri);
  const exRaw = asObj(parsed.risultato_esatto);

  return {
    fixture,
    stats: { h: normTS(parsed.stats_h), a: normTS(parsed.stats_a) },
    injuries: { h: [], a: [] },
    lineups: lineups ?? {
      ufficiali: false,
      h: { modulo: "4-3-3", allenatore: "Tecnico", titolari: [] },
      a: { modulo: "4-3-3", allenatore: "Tecnico", titolari: [] },
    },
    ai: {
      pronostico_principale: {
        segno: String(mainR.segno || "1X"),
        fiducia: toNum(mainR.fiducia, 65),
        quote: normOdd(mainR.quote, 1.8),
      },
      mercati_gol: {
        over_under_2_5: {
          scelta: String(ouR.scelta || "Over"),
          fiducia: toNum(ouR.fiducia, 62),
          quote: normOdd(ouR.quote, 1.8),
        },
        gol_nogol: {
          scelta: String(ggR.scelta || "Gol"),
          fiducia: toNum(ggR.fiducia, 64),
          quote: normOdd(ggR.quote, 1.75),
        },
      },
      mercati_corner: {
        stima: toNum(cRaw.stima, 9.8),
        linea: toNum(cRaw.linea, 9.5),
        scelta: String(cRaw.scelta || "Over"),
        fiducia: toNum(cRaw.fiducia, 63),
        quote: normOdd(cRaw.quote, 1.8),
      },
      stima_tiri: {
        casa_totali: toNum(shRaw.casa_totali, 13),
        trasferta_totali: toNum(shRaw.trasferta_totali, 11),
        casa_porta: toNum(shRaw.casa_porta, 5),
        trasferta_porta: toNum(shRaw.trasferta_porta, 4),
        totale_match: toNum(shRaw.totale_match, 24),
        linea_totali: toNum(shRaw.linea_totali, 23.5),
        scelta_totali: String(shRaw.scelta_totali || "Over"),
        fiducia_totali: toNum(shRaw.fiducia_totali, 65),
        quote_totali: normOdd(shRaw.quote_totali, 1.8),
        totale_porta: toNum(shRaw.totale_porta, 9),
        linea_porta: toNum(shRaw.linea_porta, 8.5),
        scelta_porta: String(shRaw.scelta_porta || "Over"),
        fiducia_porta: toNum(shRaw.fiducia_porta, 64),
        quote_porta: normOdd(shRaw.quote_porta, 1.82),
      },
      tiratori: asArr(parsed.tiratori).map((item) => {
        const t = asObj(item);
        return {
          giocatore: String(t.giocatore || "Giocatore"),
          squadra: String(t.squadra || fixture.h.name),
          mercato: String(t.mercato || "Over 0.5 Tiri in porta"),
          fiducia: toNum(t.fiducia, 65),
          motivo: String(t.motivo || "Rendimento tiri stagionale."),
          quote: normOdd(t.quote, 1.85),
        };
      }),
      risultato_esatto: {
        principale: String(exRaw.principale || "2-1"),
        alternativo: String(exRaw.alternativo || "1-1"),
        quote_principale: normOdd(exRaw.quote_principale, 8.25),
        quote_alternativo: normOdd(exRaw.quote_alternativo, 6.75),
      },
      analisi_tattica: String(parsed.analisi_tattica || "Analisi tattica completata."),
    },
  };
}
