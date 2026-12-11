 "use client";
import { use, useEffect, useState } from "react";
import Link from "next/link";
import type { Analysis, OddsPair, PlayerXI, TS, TeamLineup } from "@/lib/types";
import { calculatePoisson, isValueBet, poissonOverProb } from "@/lib/math";

const tone = (c: number) =>
  c >= 70 ? { t: "text-em", b: "border-em/50 bg-em/10", l: "Consigliato" }
  : c >= 50 ? { t: "text-am", b: "border-am/50 bg-am/10", l: "Fiducia media" }
  : { t: "text-zinc-400", b: "border-line bg-bg/40", l: "Fiducia bassa" };

const posIt = (p: string) => ({ G: "P", D: "D", M: "C", F: "A" }[p?.toUpperCase()] || p || "•");
const posRank = (p: string) => ({ G: 0, P: 0, D: 1, M: 2, C: 2, F: 3, A: 3 }[p?.toUpperCase()] ?? 2);

function OddsBadges({ quote, fiducia }: { quote: OddsPair; fiducia?: number }) {
  const val = fiducia != null && isValueBet(fiducia, Math.max(quote.snai, quote.eplay24));
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-2">
      <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 border border-zinc-700/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-200 num">
        <span className="text-[10px] font-bold text-emerald-400">SNAI</span>@{quote.snai.toFixed(2)}
      </span>
      <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 border border-zinc-700/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-200 num">
        <span className="text-[10px] font-bold text-amber-400">E-PLAY24</span>@{quote.eplay24.toFixed(2)}
      </span>
      {val && <span className="rounded-lg bg-em/20 border border-em/60 px-2 py-0.5 text-[10px] font-extrabold uppercase text-em">Valore</span>}
    </div>
  );
}

function Bar({ label, h, a }: { label: string; h: number; a: number }) {
  const tot = h + a || 1;
  return (
    <div className="mb-4">
      <div className="flex justify-between num text-sm mb-1.5">
        <b className="text-base">{h}</b><span className="text-zinc-400">{label}</span><b className="text-base">{a}</b>
      </div>
      <div className="flex gap-1 h-2.5">
        <div className="flex-1 flex justify-end rounded-full bg-line overflow-hidden"><div className="h-full bg-em rounded-full" style={{ width: `${(h / tot) * 100}\%` }} /></div> <div className="flex-1 rounded-full bg-line overflow-hidden"><div className="h-full bg-am rounded-full" style={{ width: `${(a / tot) * 100}%` }} /></div>
      </div>
    </div>
  );
}

const Card = ({ title, right, children, cls = "" }: { title: string; right?: React.ReactNode; children: React.ReactNode; cls?: string }) => (
  <section className={`rounded-2xl bg-card border border-line p-5 mb-4 ${cls}`}>
    <div className="flex items-center justify-between gap-2 mb-3">
      <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">{title}</h3>
      {right}
    </div>
    {children}
  </section>
);

const Pick = ({ v, c }: { v: string; c: number }) => {
  const k = tone(c);
  return <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-semibold text-sm ${k.b}${k.t}`}>{v}<span className="num text-xs opacity-85">{c}%</span></span>;
};

const Form = ({ s }: { s: TS }) => (
  <div className="flex gap-1 justify-center mt-2">
    {s.form.map((x, i) => (
      <span key={i} className={`w-5 h-5 rounded text-[10px] font-bold flex items-center justify-center ${x === "V" ? "bg-em text-bg" : x === "P" ? "bg-am text-bg" : "bg-line text-zinc-300"}`}>{x}</span>
    ))}
  </div>
);

function Pitch({ team, l, accent }: { team: string; l: TeamLineup; accent: "em" | "am" }) {
  const sorted = [...(l.titolari || [])].sort((a, b) => posRank(a.pos) - posRank(b.pos));
  const gk = sorted[0];
  const out = sorted.slice(1);
  const nums = (l.modulo || "").split("-").map((n) => parseInt(n.trim(), 10)).filter((n) => !isNaN(n) && n > 0);
  let rows: PlayerXI[][] = [];
  if (gk && nums.length >= 2 && nums.reduce((a, b) => a + b, 0) === out.length) {
    rows = [[gk]];
    let c = 0;
    for (const n of nums) { rows.push(out.slice(c, c + n)); c += n; }
    rows.reverse();
  } else if (gk) {
    rows = [out.filter((p) => posRank(p.pos) === 3), out.filter((p) => posRank(p.pos) === 2), out.filter((p) => posRank(p.pos) === 1), [gk]].filter((r) => r.length);
  }
  return (
    <div>
      <div className="flex items-center justify-between mb-2.5 text-xs">
        <div className="font-bold text-zinc-100 truncate">{team} <span className={`ml-1 num px-2 py-0.5 rounded font-extrabold ${accent === "em" ? "bg-em/15 text-em" : "bg-am/15 text-am"}`}>{l.modulo}</span></div>
        <span className="text-zinc-400 truncate max-w-[140px]">All. {l.allenatore}</span>
      </div>
      <div className="relative rounded-2xl border border-emerald-500/25 bg-gradient-to-b from-emerald-950/60 via-emerald-900/35 to-emerald-950/60 px-2 py-4">
        <div className="flex flex-col justify-between gap-3.5 min-h-[270px]">
          {rows.map((row, rIdx) => (
            <div key={rIdx} className="flex items-center justify-around gap-1">
              {row.map((p, pIdx) => (
                <div key={pIdx} className="flex flex-col items-center max-w-[68px]">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold num border-2 bg-zinc-950 ${accent === "em" ? "text-em border-em" : "text-am border-am"}`}>{p.num ?? posIt(p.pos)}</div>
                  <span className="mt-1 px-1.5 py-0.5 rounded bg-zinc-950/85 text-[10px] font-semibold text-zinc-100 truncate max-w-full border border-white/10">{p.nome.trim().split(/\s+/).pop()}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Match({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [d, setD] = useState<Analysis | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sec, setSec] = useState(0);
  const [mode, setMode] = useState<"pitch" | "list">("pitch");
  const [side, setSide] = useState<"h" | "a">("h");
  const [keys, setKeys] = useState<string[]>([]);

  useEffect(() => {
    if (d || err) return;
    const i = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(i);
  }, [d, err]);

  const load = async (refresh = false) => {
    setBusy(true); setErr(""); setSec(0);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 58000);
    try {
      const r = await fetch(`/api/analysis/${id}${refresh ? "?refresh=1" : ""}`, { signal: controller.signal });
      if (r.status === 401) { location.href = "/"; return; }
      const parsed = JSON.parse(await r.text());
      if (r.ok && parsed) setD(parsed as Analysis);
      else setErr(parsed?.error || `Errore server (${r.status})`);
    } catch (e: unknown) {
      setErr(e instanceof Error && e.name === "AbortError" ? "Tempo massimo superato (58s). Premi Riprova." : e instanceof Error ? e.message : "Errore di connessione.");
    } finally {
      clearTimeout(timer); setBusy(false);
    }
  };

  useEffect(() => { load(); }, [id]);

  const back = <Link href="/" className="inline-flex items-center h-11 text-em font-semibold text-sm">‹ Partite</Link>;

  if (err && !d) return (
    <main className="max-w-xl mx-auto px-4 pt-4">{back}
      <div className="rounded-2xl border border-am/40 bg-am/10 text-am p-4 mt-3 text-sm">
        <p>{err}</p>
        <button onClick={() => load(true)} className="mt-3 h-10 px-4 rounded-xl bg-am text-bg font-bold text-xs">Riprova analisi</button>
      </div>
    </main>
  );

  if (!d) return (
    <main className="max-w-xl mx-auto px-4 pt-4 pb-16">{back}
      <div className="rounded-2xl bg-card border border-em/40 p-5 mt-4">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-3"><span className="w-3 h-3 rounded-full bg-em animate-ping" /><b className="text-sm">Analisi live 2026/2027 in corso</b></div>
          <span className="num text-xs font-bold text-em">{sec}s</span>
        </div>
        <p className="text-xs text-zinc-300">Recupero formazioni, statistiche tiri/corner, Poisson e quote SNAI / E-Play24…</p>
      </div>
    </main>
  );

  const { fixture: f, stats: s, ai, lineups, injuries } = d;
  const poisson = calculatePoisson(s.h.gol, s.h.subiti, s.a.gol, s.a.subiti);
  const p = ai.pronostico_principale;
  const k = tone(p.fiducia);
  const st = ai.stima_tiri;
  const totTiri = st.totale_match ?? st.casa_totali + st.trasferta_totali;
  const totPorta = st.totale_porta ?? st.casa_porta + st.trasferta_porta;

  const opts = [
    { key: "main", label: `Esito: ${p.segno}`, snai: p.quote.snai, eplay24: p.quote.eplay24 }, { key: "ou25", label: `${ai.mercati_gol.over_under_2_5.scelta} 2.5 Gol`, snai: ai.mercati_gol.over_under_2_5.quote.snai, eplay24: ai.mercati_gol.over_under_2_5.quote.eplay24 },
    { key: "gg", label: ai.mercati_gol.gol_nogol.scelta, snai: ai.mercati_gol.gol_nogol.quote.snai, eplay24: ai.mercati_gol.gol_nogol.quote.eplay24 },
    { key: "corner", label: `Corner ${ai.mercati_corner.scelta}${ai.mercati_corner.linea}`, snai: ai.mercati_corner.quote.snai, eplay24: ai.mercati_corner.quote.eplay24 },
    { key: "shots", label: `Tiri ${st.scelta_totali}${st.linea_totali}`, snai: st.quote_totali.snai, eplay24: st.quote_totali.eplay24 },
  ];
  const active = opts.filter((o) => keys.includes(o.key));

  return (
    <main className="max-w-xl mx-auto px-4 pb-16">
      <div className="pt-4 flex items-center justify-between">{back}
        <button onClick={() => load(true)} disabled={busy} className="h-9 px-3.5 rounded-full bg-card border border-line text-xs font-semibold disabled:opacity-50">{busy ? "Aggiorno…" : "Ricalcola analisi"}</button>
      </div>
      {err && <p className="rounded-2xl border border-am/40 bg-am/10 text-am p-3 my-3 text-xs">{err}</p>}
      <div className="flex items-center gap-2 text-zinc-400 text-xs font-semibold mb-4 mt-2">{f.lg.logo && <img src={f.lg.logo} alt="" className="w-5 h-5 object-contain" />}<span>{f.lg.name}</span></div>
      <div className="grid grid-cols-3 items-start text-center mb-6">
        <div>{f.h.logo && <img src={f.h.logo} alt="" className="w-16 h-16 object-contain mx-auto mb-2" />}<div className="font-bold text-sm">{f.h.name}</div><Form s={s.h} /></div>
        <div className="pt-3"><div className="inline-block px-3 py-1 rounded-xl bg-card border border-line text-xl font-extrabold num">{new Date(f.date).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" })}</div><div className="text-xs text-zinc-400 mt-1.5">{new Date(f.date).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "Europe/Rome" })}</div></div>
        <div>{f.a.logo && <img src={f.a.logo} alt="" className="w-16 h-16 object-contain mx-auto mb-2" />}<div className="font-bold text-sm">{f.a.name}</div><Form s={s.a} /></div>
      </div>

      {lineups && (
        <Card title="Formazioni 26/27" right={<div className="flex gap-1.5"><button onClick={() => setMode(mode === "pitch" ? "list" : "pitch")} className="px-2 py-0.5 rounded bg-bg border border-line text-[11px] font-semibold">{mode === "pitch" ? "Lista" : "Campo"}</button><span className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold border
