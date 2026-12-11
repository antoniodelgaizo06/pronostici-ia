import type { PoissonResult } from "./math";

export type Team = { id: number; name: string; logo: string; g: number | null };
export type Fx = { id: number; date: string; st: string; lg: { id: number; name: string; logo: string; season: number }; h: Team; a: Team; ready?: boolean };
export type Day = { date: string; updated_at: string; fixtures: Fx[] };
export type TS = { form: string[]; gol: number; subiti: number; corner: number; corner_conc: number; tiri: number; porta: number };
export type PlayerXI = { num: number | null; nome: string; pos: string };
export type TeamLineup = { modulo: string; allenatore: string; titolari: PlayerXI[] };
export type OddsPair = { snai?: number | null; eplay24?: number | null };
export type ShotPick = { giocatore: string; squadra: string; mercato: string; fiducia: number; motivo: string; quote?: OddsPair };

export type Analysis = {
  fixture: Fx;
  stats: { h: TS; a: TS };
  injuries: { h: string[]; a: string[] };
  lineups?: { ufficiali: boolean; h: TeamLineup; a: TeamLineup };
  poisson?: PoissonResult;
  ai: {
    pronostico_principale: { segno: string; fiducia: number; quote?: OddsPair };
    mercati_gol: {
      over_under_2_5: { scelta: string; fiducia: number; quote?: OddsPair };
      gol_nogol: { scelta: string; fiducia: number; quote?: OddsPair };
    };
    mercati_corner: { stima: number; linea: number; scelta: string; fiducia: number; quote?: OddsPair };
    stima_tiri: {
      casa_totali: number;
      trasferta_totali: number;
      casa_porta: number;
      trasferta_porta: number;
      totale_match?: number;
      linea_totali?: number;
      scelta_totali?: string;
      fiducia_totali?: number;
      quote_totali?: OddsPair;
      totale_porta?: number;
      linea_porta?: number;
      scelta_porta?: string;
      fiducia_porta?: number;
      quote_porta?: OddsPair;
    };
    tiratori?: ShotPick[];
    probabili_formazioni?: { h: TeamLineup; a: TeamLineup };
    risultato_esatto: {
      principale: string;
      alternativo: string;
      quote_principale?: OddsPair;
      quote_alternativo?: OddsPair;
    };
    analisi_tattica: string;
  };
};
