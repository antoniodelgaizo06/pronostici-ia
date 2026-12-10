export type Team = { id: number; name: string; logo: string; g: number | null };
export type Fx = { id: number; date: string; st: string; lg: { id: number; name: string; logo: string; season: number }; h: Team; a: Team; ready?: boolean };
export type Day = { date: string; updated_at: string; fixtures: Fx[] };
export type TS = { form: string[]; gol: number; subiti: number; corner: number; corner_conc: number; tiri: number; porta: number };
export type Analysis = {
  fixture: Fx; stats: { h: TS; a: TS }; injuries: { h: string[]; a: string[] };
  ai: {
    pronostico_principale: { segno: string; fiducia: number };
    mercati_gol: { over_under_2_5: { scelta: string; fiducia: number }; gol_nogol: { scelta: string; fiducia: number } };
    mercati_corner: { stima: number; linea: number; scelta: string; fiducia: number };
    stima_tiri: { casa_totali: number; trasferta_totali: number; casa_porta: number; trasferta_porta: number };
    risultato_esatto: { principale: string; alternativo: string };
    analisi_tattica: string;
  };
};
