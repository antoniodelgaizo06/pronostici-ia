"use client";
import { use, useEffect, useState } from "react";
import Link from "next/link";
import type { Analysis, TS, TeamLineup } from "@/lib/types";

const tone = (c: number) => (c >= 70 ? { t: "text-em", b: "border-em/50 bg-em/10", l: "Consigliato" } : c >= 50 ? { t: "text-am", b: "border-am/50 bg-am/10", l: "Fiducia media" } : { t: "text-zinc-400", b: "border-line", l: "Fiducia bassa" });
const posIt = (p: string) => ({ G: "P", D: "D", M: "C", F: "A" }[p?.toUpperCase()] || p || "•");

function Bar({ label, h, a }: { label: string; h: number; a: number }) {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = setTimeout(() => setOn(true), 80); return () => clearTimeout(t); }, []);
  const tot = h + a || 1;
  return (
    <div className="mb-4">
      <div className="flex justify-between num text-sm mb-1.5"><b className="text-base">{h}</b><span className="text-zinc-400">{label}</span><b className="text-base">{a}</b></div>
      <div className="flex gap-1 h-2.5">
        <div className="flex-1 flex justify-end rounded-full bg-line overflow-hidden"><div className="h-full bg-em rounded-full transition-all duration-700 ease-out" style={{ width: on ? `${(h / tot) * 100}%` : "0%" }} /></div>
        <div className="flex-1 rounded-full bg-line overflow-hidden"><div className="h-full bg-am rounded-full transition-all duration-700 ease-out" style={{ width: on ? `${(a / tot) * 100}%` : "0%" }} /></div>
      </div>
    </div>
  );
}

const Card = ({ title, right, children, cls = "" }: { title: string; right?: React.ReactNode; children: React.ReactNode; cls?: string }) => (
  <section className={`rounded-2xl bg-card border border-line p-5 mb-4 ${cls}`}>
    <div className="flex items-center justify-between gap-2 mb-3">
      <h3 className="text-sm text-zinc-400">{title}</h3>
      {right}
    </div>
    {children}
  </section>
);

const Pick = ({ v, c }: { v: string; c: number }) => { const k = tone(c); return <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-semibold text-sm ${k.b} ${k.t}`}>{v}<span className="num text-xs opacity-80">{c}%</span></span>; };
const Form = ({ s }: { s: TS }) => <div className="flex gap-1 justify-center mt-2">{s.form.map((x, i) => <span key={i} className={`w-6 h-6 rounded-md text-xs font-bold flex items-center justify-center ${x === "V" ? "bg-em text-bg" : x === "P" ? "bg-am text-bg" : "bg-line text-zinc-300"}`}>{x}</span>)}</div>;

function LineupCol({ team, l, accent }: { team: string; l: TeamLineup; accent: "em" | "am" }) {
  return (
    <div className="min-w-0">
      <div className="font-semibold text-sm truncate">{team}</div>
      <div className="flex items-center gap-1.5 mt-1 mb-2.5">
        {l.modulo && <span className={`num text-xs font-bold px-2 py-0.5 rounded-md ${accent === "em" ? "bg-em/15 text-em" : "bg-am/15 text-am"}`}>{l.modulo}</span>}
        {l.allenatore && <span className="text-xs text-zinc-400 truncate">{l.allenatore}</span>}
      </div>
      <ul className="space-y-1.5">
        {(l.titolari || []).map((p, idx) => (
          <li key={idx} className="flex items-center gap-1.5 text-xs">
            <span className="w-5 h-5 shrink-0 rounded bg-line text-zinc-300 font-bold flex items-center justify-center text-[10px]">{posIt(p.pos)}</span>
            {p.num != null && <span className="num text-zinc-500 w-4 text-right shrink-0">{p.num}</span>}
            <span className="truncate text-zinc-100">{p.nome}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Match({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [d, setD] = useState<Analysis | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async (refresh = false) => {
    setBusy(true);
    setErr("");
    const r = await fetch(`/api/analysis/${id}${refresh ? "?refresh=1" : ""}`);
    if (r.status === 401) {
      location.href = "/";
      return;
    }
    const j = await r.json();
    r.ok ? setD(j) : setErr(j.error);
    setBusy(false);
  };

  useEffect(() => { load(); }, [id]);

  const back = <Link href="/" className="inline-flex items-center h-11 text-em font-medium">‹ Partite</Link>;
  if (err && !d) return <main className="max-w-xl mx-auto px-4 pt-4">{back}<p className="rounded-2xl border border-am/40 bg-am/10 text-am p-4 mt-3 text-sm break-words">{err}</p></main>;
  if (!d) return <main className="max-w-xl mx-auto px-4 pt-4">{back}<p className="text-zinc-400 text-center py-20">Analizzo formazioni, tiri e statistiche…</p></main>;

  const { fixture: f, stats: s, ai, lineups } = d;
  const p = ai.pronostico_principale, k = tone(p.fiducia);
  const st = ai.stima_tiri;
  const totTiri = st.totale_match ?? st.casa_totali + st.trasferta_totali;
  const totPorta = st.totale_porta ?? st.casa_porta + st.trasferta_porta;

  return (
    <main className="max-w-xl mx-auto px-4 pb-16">
      <div className="pt-4 flex items-center justify-between">
        {back}
        <button onClick={() => load(true)} disabled={busy} className="h-9 px-3.5 rounded-full bg-card border border-line text-xs font-medium active:scale-95 transition disabled:opacity-50">
          {busy ? "Aggiorno formazioni…" : "Aggiorna formazioni"}
        </button>
      </div>

      {err && <p className="rounded-2xl border border-am/40 bg-am/10 text-am p-3 my-3 text-xs break-words">{err}</p>}

      <div className="flex items-center gap-2 text-zinc-400 text-sm mb-4 mt-2"><img src={f.lg.logo} alt="" className="w-5 h-5 object-contain" />{f.lg.name}</div>

      <div className="grid grid-cols-3 items-start text-center mb-6">
        <div><img src={f.h.logo} alt="" className="w-16 h-16 object-contain mx-auto mb-2" /><div className="font-semibold leading-tight">{f.h.name}</div><Form s={s.h} /></div>
        <div className="pt-4">
          <div className="text-2xl font-bold num">{new Date(f.date).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" })}</div>
          <div className="text-xs text-zinc-400 mt-1">{new Date(f.date).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit", timeZone: "Europe/Rome" })}</div>
        </div>
        <div><img src={f.a.logo} alt="" className="w-16 h-16 object-contain mx-auto mb-2" /><div className="font-semibold leading-tight">{f.a.name}</div><Form s={s.a} /></div>
      </div>

      {lineups && (
        <Card
          title="Formazioni"
          right={
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold border ${lineups.ufficiali ? "bg-em/15 text-em border-em/50" : "bg-am/15 text-am border-am/50"}`}>
              {lineups.ufficiali ? "UFFICIALI" : "PROBABILI (IA)"}
            </span>
          }
        >
          <div className="grid grid-cols-2 gap-3 divide-x divide-line">
            <LineupCol team={f.h.name} l={lineups.h} accent="em" />
            <div className="pl-3">
              <LineupCol team={f.a.name} l={lineups.a} accent="am" />
            </div>
          </div>
        </Card>
      )}

      <Card title="Esito consigliato" cls={k.b}>
        <div className="flex items-end justify-between"><div className={`text-6xl font-extrabold ${k.t}`}>{p.segno}</div><div className="text-right"><div className={`num text-3xl font-bold ${k.t}`}>{p.fiducia}%</div><div className="text-sm text-zinc-400">{k.l}</div></div></div>
      </Card>

      <Card title="Tiri totali e tiri in porta">
        <Bar label="Tiri totali stimati" h={st.casa_totali} a={st.trasferta_totali} />
        <div className="flex items-center justify-between mb-5 pb-4 border-b border-line">
          <div>
            <div className="num text-2xl font-bold">{totTiri}</div>
            <div className="text-xs text-zinc-400">tiri totali match</div>
          </div>
          {st.linea_totali != null && st.scelta_totali && st.fiducia_totali != null && (
            <Pick v={`${st.scelta_totali} ${st.linea_totali} Tiri`} c={st.fiducia_totali} />
          )}
        </div>

        <Bar label="Tiri in porta stimati" h={st.casa_porta} a={st.trasferta_porta} />
        <div className="flex items-center justify-between">
          <div>
            <div className="num text-2xl font-bold">{totPorta}</div>
            <div className="text-xs text-zinc-400">in porta match</div>
          </div>
          {st.linea_porta != null && st.scelta_porta && st.fiducia_porta != null && (
            <Pick v={`${st.scelta_porta} ${st.linea_porta} Porta`} c={st.fiducia_porta} />
          )}
        </div>
      </Card>

      {ai.tiratori && ai.tiratori.length > 0 && (
        <Card title="Giocatori consigliati (tiri)">
          <div className="space-y-3">
            {ai.tiratori.map((g, i) => (
              <div key={i} className="rounded-xl bg-bg/60 border border-line p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm truncate">{g.giocatore}</div>
                    <div className="text-xs text-zinc-400">{g.squadra}</div>
                  </div>
                  <Pick v={g.mercato} c={g.fiducia} />
                </div>
                <p className="text-xs text-zinc-300 mt-2 leading-relaxed">{g.motivo}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="Over/Under e Gol/NoGol">
        <div className="flex flex-wrap gap-2"><Pick v={`${ai.mercati_gol.over_under_2_5.scelta} 2.5`} c={ai.mercati_gol.over_under_2_5.fiducia} /><Pick v={ai.mercati_gol.gol_nogol.scelta} c={ai.mercati_gol.gol_nogol.fiducia} /></div>
      </Card>

      <Card title="Calci d’angolo">
        <div className="flex items-center justify-between"><div><div className="num text-3xl font-bold">{ai.mercati_corner.stima}</div><div className="text-sm text-zinc-400">stima totale</div></div><Pick v={`${ai.mercati_corner.scelta} ${ai.mercati_corner.linea}`} c={ai.mercati_corner.fiducia} /></div>
      </Card>

      <Card title="Risultato esatto" cls="border-em/50 bg-gradient-to-b from-em/15 to-card">
        <div className="text-center"><div className="num text-7xl font-extrabold text-em tracking-tight">{ai.risultato_esatto.principale}</div><div className="mt-3 text-zinc-400">Alternativo <b className="num text-white">{ai.risultato_esatto.alternativo}</b></div></div>
      </Card>

      <Card title="Rendimento recente (ultime gare)">
        <Bar label="Gol fatti a partita" h={s.h.gol} a={s.a.gol} />
        <Bar label="Gol subiti a partita" h={s.h.subiti} a={s.a.subiti} />
      </Card>

      <Card title="Analisi tattica">
        <p className="leading-relaxed text-zinc-200 text-sm">{ai.analisi_tattica}</p>
      </Card>
    </main>
  );
}
