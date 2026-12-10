"use client";
import { use, useEffect, useState } from "react";
import Link from "next/link";
import type { Analysis, TS } from "@/lib/types";

const tone = (c: number) => (c >= 70 ? { t: "text-em", b: "border-em/50 bg-em/10", l: "Consigliato" } : c >= 50 ? { t: "text-am", b: "border-am/50 bg-am/10", l: "Fiducia media" } : { t: "text-zinc-400", b: "border-line", l: "Fiducia bassa" });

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
const Card = ({ title, children, cls = "" }: { title: string; children: React.ReactNode; cls?: string }) => (
  <section className={`rounded-2xl bg-card border border-line p-5 mb-4 ${cls}`}><h3 className="text-sm text-zinc-400 mb-3">{title}</h3>{children}</section>
);
const Pick = ({ v, c }: { v: string; c: number }) => { const k = tone(c); return <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-semibold ${k.b} ${k.t}`}>{v}<span className="num text-sm opacity-80">{c}%</span></span>; };
const Form = ({ s }: { s: TS }) => <div className="flex gap-1 justify-center mt-2">{s.form.map((x, i) => <span key={i} className={`w-6 h-6 rounded-md text-xs font-bold flex items-center justify-center ${x === "V" ? "bg-em text-bg" : x === "P" ? "bg-am text-bg" : "bg-line text-zinc-300"}`}>{x}</span>)}</div>;

export default function Match({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [d, setD] = useState<Analysis | null>(null); const [err, setErr] = useState("");
  useEffect(() => {
    fetch(`/api/analysis/${id}`).then(async (r) => {
      if (r.status === 401) return (location.href = "/");
      const j = await r.json(); r.ok ? setD(j) : setErr(j.error);
    });
  }, [id]);
  const back = <Link href="/" className="inline-flex items-center h-11 text-em font-medium">‹ Partite</Link>;
  if (err) return <main className="max-w-xl mx-auto px-4 pt-4">{back}<p className="rounded-2xl border border-am/40 bg-am/10 text-am p-4 mt-3 text-sm break-words">{err}</p></main>;
  if (!d) return <main className="max-w-xl mx-auto px-4 pt-4">{back}<p className="text-zinc-400 text-center py-20">Preparo l’analisi… può richiedere 20–30 secondi la prima volta.</p></main>;
  const { fixture: f, stats: s, ai } = d, p = ai.pronostico_principale, k = tone(p.fiducia);
  return (
    <main className="max-w-xl mx-auto px-4 pb-16">
      <div className="pt-4">{back}</div>
      <div className="flex items-center gap-2 text-zinc-400 text-sm mb-4"><img src={f.lg.logo} alt="" className="w-5 h-5 object-contain" />{f.lg.name}</div>
      <div className="grid grid-cols-3 items-start text-center mb-6">
        <div><img src={f.h.logo} alt="" className="w-16 h-16 object-contain mx-auto mb-2" /><div className="font-semibold leading-tight">{f.h.name}</div><Form s={s.h} /></div>
        <div className="pt-4 text-2xl font-bold num">{new Date(f.date).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" })}</div>
        <div><img src={f.a.logo} alt="" className="w-16 h-16 object-contain mx-auto mb-2" /><div className="font-semibold leading-tight">{f.a.name}</div><Form s={s.a} /></div>
      </div>
      <Card title="Confronto (media ultime gare)">
        <Bar label="Gol fatti" h={s.h.gol} a={s.a.gol} />
        <Bar label="Calci d’angolo" h={s.h.corner} a={s.a.corner} />
        <Bar label="Tiri totali" h={s.h.tiri} a={s.a.tiri} />
        <Bar label="Tiri in porta" h={s.h.porta} a={s.a.porta} />
      </Card>
      <Card title="Esito consigliato" cls={k.b}>
        <div className="flex items-end justify-between"><div className={`text-6xl font-extrabold ${k.t}`}>{p.segno}</div><div className="text-right"><div className={`num text-3xl font-bold ${k.t}`}>{p.fiducia}%</div><div className="text-sm text-zinc-400">{k.l}</div></div></div>
      </Card>
      <Card title="Over/Under e Gol/NoGol">
        <div className="flex flex-wrap gap-2"><Pick v={`${ai.mercati_gol.over_under_2_5.scelta} 2.5`} c={ai.mercati_gol.over_under_2_5.fiducia} /><Pick v={ai.mercati_gol.gol_nogol.scelta} c={ai.mercati_gol.gol_nogol.fiducia} /></div>
      </Card>
      <Card title="Calci d’angolo">
        <div className="flex items-center justify-between"><div><div className="num text-3xl font-bold">{ai.mercati_corner.stima}</div><div className="text-sm text-zinc-400">stima totale</div></div><Pick v={`${ai.mercati_corner.scelta} ${ai.mercati_corner.linea}`} c={ai.mercati_corner.fiducia} /></div>
      </Card>
      <Card title="Risultato esatto" cls="border-em/50 bg-gradient-to-b from-em/15 to-card">
        <div className="text-center"><div className="num text-7xl font-extrabold text-em tracking-tight">{ai.risultato_esatto.principale}</div><div className="mt-3 text-zinc-400">Alternativo <b className="num text-white">{ai.risultato_esatto.alternativo}</b></div></div>
      </Card>
      <Card title="Analisi tattica">
        <p className="leading-relaxed text-zinc-200">{ai.analisi_tattica}</p>
        {(d.injuries.h.length > 0 || d.injuries.a.length > 0) && <p className="text-sm text-zinc-400 mt-3">Assenti — {f.h.name}: {d.injuries.h.join(", ") || "nessuno"}. {f.a.name}: {d.injuries.a.join(", ") || "nessuno"}.</p>}
      </Card>
    </main>
  );
}
