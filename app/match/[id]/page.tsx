"use client";
import { use, useEffect, useState } from "react";
import Link from "next/link";
import type { Analysis, OddsPair, PlayerXI, TS, TeamLineup } from "@/lib/types";
import { calculatePoisson, isValueBet, poissonOverProb } from "@/lib/math";

const tone = (c: number) =>
  c >= 70
    ? { t: "text-em", stroke: "#10b981", b: "border-em/50 bg-em/10", l: "Consigliato" }
    : c >= 50
    ? { t: "text-am", stroke: "#f59e0b", b: "border-am/50 bg-am/10", l: "Fiducia media" }
    : { t: "text-zinc-400", stroke: "#71717a", b: "border-line bg-bg/40", l: "Fiducia bassa" };

const posIt = (p: string) => ({ G: "P", D: "D", M: "C", F: "A" }[p?.toUpperCase()] || p || "•");
const posRank = (p: string) => ({ G: 0, P: 0, D: 1, M: 2, C: 2, F: 3, A: 3 }[p?.toUpperCase()] ?? 2);

type SlipItem = {
  key: string;
  label: string;
  snai: number | null;
  eplay24: number | null;
};

function ConfidenceRing({ value, size = 76 }: { value: number; size?: number }) {
  const [anim, setAnim] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setAnim(Math.max(0, Math.min(100, value))), 100);
    return () => clearTimeout(t);
  }, [value]);

  const k = tone(value);
  const strokeWidth = 6;
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (anim / 100) * circ;

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={strokeWidth} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={k.stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          className="transition-all duration-700 ease-out"
        />
      </svg>
      <span className={`absolute num font-extrabold ${size >= 70 ? "text-lg" : "text-xs"} ${k.t}`}>{value}%</span>
    </div>
  );
}

function OddsBadges({
  quote,
  fiducia,
  showMissing = true,
}: {
  quote?: OddsPair;
  fiducia?: number;
  showMissing?: boolean;
}) {
  const snai = quote?.snai ?? null;
  const eplay24 = quote?.eplay24 ?? null;
  if (!showMissing && snai == null && eplay24 == null) return null;

  const bestOdd = Math.max(snai || 0, eplay24 || 0);
  const value = fiducia != null && isValueBet(fiducia, bestOdd);

  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-2">
      <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 border border-zinc-700/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-200 num">
        <span className="text-[10px] font-bold text-emerald-400">SNAI</span>
        {snai != null ? `@${snai.toFixed(2)}` : <span className="text-zinc-500">N/D</span>}
      </span>
      <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 border border-zinc-700/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-200 num">
        <span className="text-[10px] font-bold text-amber-400">E-PLAY24</span>
        {eplay24 != null ? `@${eplay24.toFixed(2)}` : <span className="text-zinc-500">N/D</span>}
      </span>
      {value && (
        <span className="inline-flex items-center rounded-lg bg-em/20 border border-em/60 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-em">
          Valore
        </span>
      )}
    </div>
  );
}

function Bar({ label, h, a }: { label: string; h: number; a: number }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(true), 80);
    return () => clearTimeout(t);
  }, []);
  const tot = h + a || 1;
  return (
    <div className="mb-4">
      <div className="flex justify-between num text-sm mb-1.5">
        <b className="text-base">{h}</b>
        <span className="text-zinc-400">{label}</span>
        <b className="text-base">{a}</b>
      </div>
      <div className="flex gap-1 h-2.5">
        <div className="flex-1 flex justify-end rounded-full bg-line overflow-hidden">
          <div
            className="h-full bg-em rounded-full transition-all duration-700 ease-out"
            style={{ width: on ? `${(h / tot) * 100}%` : "0%" }}
          />
        </div>
        <div className="flex-1 rounded-full bg-line overflow-hidden">
          <div
            className="h-full bg-am rounded-full transition-all duration-700 ease-out"
            style={{ width: on ? `${(a / tot) * 100}%` : "0%" }}
          />
        </div>
      </div>
    </div>
  );
}

const Card = ({
  title,
  right,
  children,
  cls = "",
}: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  cls?: string;
}) => (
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
  return (
    <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 font-semibold text-sm ${k.b} ${k.t}`}>
      {v}
      <span className="num text-xs opacity-85">{c}%</span>
    </span>
  );
};

const Form = ({ s }: { s: TS }) => (
  <div className="flex gap-1 justify-center mt-2">
    {s.form.map((x, i) => (
      <span
        key={i}
        className={`w-5 h-5 rounded text-[10px] font-bold flex items-center justify-center ${
          x === "V" ? "bg-em text-bg" : x === "P" ? "bg-am text-bg" : "bg-line text-zinc-300"
        }`}
      >
        {x}
      </span>
    ))}
  </div>
);

function buildPitchRows(l: TeamLineup): PlayerXI[][] {
  const raw = l.titolari || [];
  if (!raw.length) return [];

  const sorted = [...raw].sort((a, b) => posRank(a.pos) - posRank(b.pos));
  const gk = sorted[0];
  const outfield = sorted.slice(1);

  const nums = (l.modulo || "")
    .split("-")
    .map((n) => parseInt(n.trim(), 10))
    .filter((n) => !isNaN(n) && n > 0);

  if (nums.length >= 2 && nums.reduce((acc, n) => acc + n, 0) === outfield.length) {
    const rows: PlayerXI[][] = [[gk]];
    let cursor = 0;
    for (const count of nums) {
      rows.push(outfield.slice(cursor, cursor + count));
      cursor += count;
    }
    return rows.reverse();
  }

  const defs = outfield.filter((p) => posRank(p.pos) === 1);
  const mids = outfield.filter((p) => posRank(p.pos) === 2);
  const atts = outfield.filter((p) => posRank(p.pos) === 3);
  return [atts, mids, defs, [gk]].filter((r) => r.length > 0);
}

function TacticalPitch({ team, lineup, accent }: { team: string; lineup: TeamLineup; accent: "em" | "am" }) {
  const rows = buildPitchRows(lineup);
  const shortName = (full: string) => {
    const parts = full.trim().split(/\s+/);
    return parts.length > 1 ? parts[parts.length - 1] : full;
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2.5 text-xs">
        <div className="font-bold text-zinc-100 truncate">
          {team}{" "}
          {lineup.modulo && (
            <span
              className={`ml-1.5 num px-2 py-0.5 rounded font-extrabold ${
                accent === "em" ? "bg-em/15 text-em" : "bg-am/15 text-am"
              }`}
            >
              {lineup.modulo}
            </span>
          )}
        </div>
        {lineup.allenatore && <span className="text-zinc-400 truncate max-w-[140px]">All. {lineup.allenatore}</span>}
      </div>

      <div className="relative rounded-2xl border border-emerald-500/25 bg-gradient-to-b from-emerald-950/60 via-emerald-900/35 to-emerald-950/60 px-2 py-4 overflow-hidden">
        <div className="pointer-events-none absolute inset-x-3 top-1/2 border-t border-white/15" />
        <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-20 h-20 rounded-full border border-white/15" />
        <div className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 w-32 h-10 border-b border-x border-white/15 rounded-b-lg" />
        <div className="pointer-events-none absolute left-1/2 bottom-0 -translate-x-1/2 w-32 h-10 border-t border-x border-white/15 rounded-t-lg" />

        <div className="relative z-10 flex flex-col justify-between gap-3.5 min-h-[290px]">
          {rows.map((row, rIdx) => (
            <div key={rIdx} className="flex items-center justify-around gap-1">
              {row.map((p, pIdx) => (
                <div key={pIdx} className="flex flex-col items-center max-w-[68px]">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold num shadow-md border-2 ${
                      accent === "em"
                        ? "bg-zinc-950 text-em border-em"
                        : "bg-zinc-950 text-am border-am"
                    }`}
                  >
                    {p.num ?? posIt(p.pos)}
                  </div>
                  <span className="mt-1 px-1.5 py-0.5 rounded bg-zinc-950/85 text-[10px] font-semibold text-zinc-100 truncate max-w-full border border-white/10">
                    {shortName(p.nome)}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function LineupCol({ team, l, accent }: { team: string; l: TeamLineup; accent: "em" | "am" }) {
  const sorted = [...(l.titolari || [])].sort((a, b) => posRank(a.pos) - posRank(b.pos));
  return (
    <div className="min-w-0">
      <div className="font-semibold text-sm truncate">{team}</div>
      <div className="flex items-center gap-1.5 mt-1 mb-2.5">
        {l.modulo && (
          <span
            className={`num text-xs font-bold px-2 py-0.5 rounded-md ${
              accent === "em" ? "bg-em/15 text-em" : "bg-am/15 text-am"
            }`}
          >
            {l.modulo}
          </span>
        )}
        {l.allenatore && <span className="text-xs text-zinc-400 truncate">{l.allenatore}</span>}
      </div>
      <ul className="space-y-1.5">
        {sorted.map((p, idx) => (
          <li key={idx} className="flex items-center gap-1.5 text-xs">
            <span className="w-5 h-5 shrink-0 rounded bg-line text-zinc-300 font-bold flex items-center justify-center text-[10px]">
              {posIt(p.pos)}
            </span>
            {p.num != null && <span className="num text-zinc-500 w-4 text-right shrink-0">{p.num}</span>}
            <span className="truncate text-zinc-100">{p.nome}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MatchSkeleton({ back }: { back: React.ReactNode }) {
  return (
    <main className="max-w-xl mx-auto px-4 pt-4 pb-16">
      {back}
      <div className="space-y-4 mt-4 animate-pulse">
        <div className="grid grid-cols-3 gap-4 py-4">
          <div className="flex flex-col items-center gap-2">
            <div className="w-16 h-16 rounded-full bg-card border border-line" />
            <div className="h-4 w-24 rounded bg-card" />
          </div>
          <div className="flex flex-col items-center justify-center gap-2">
            <div className="h-7 w-16 rounded bg-card" />
            <div className="h-3 w-12 rounded bg-card" />
          </div>
          <div className="flex flex-col items-center gap-2">
            <div className="w-16 h-16 rounded-full bg-card border border-line" />
            <div className="h-4 w-24 rounded bg-card" />
          </div>
        </div>
        <div className="h-72 rounded-2xl bg-card border border-line" />
        <div className="h-32 rounded-2xl bg-card border border-line" />
        <div className="h-44 rounded-2xl bg-card border border-line" />
      </div>
    </main>
  );
}

export default function Match({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [d, setD] = useState<Analysis | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [lineupMode, setLineupMode] = useState<"pitch" | "list">("pitch");
  const [pitchSide, setPitchSide] = useState<"h" | "a">("h");
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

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

  useEffect(() => {
    load();
  }, [id]);

  const back = (
    <Link href="/" className="inline-flex items-center h-11 text-em font-semibold text-sm">
      ‹ Partite
    </Link>
  );

  if (err && !d)
    return (
      <main className="max-w-xl mx-auto px-4 pt-4">
        {back}
        <p className="rounded-2xl border border-am/40 bg-am/10 text-am p-4 mt-3 text-sm break-words">{err}</p>
      </main>
    );

  if (!d) return <MatchSkeleton back={back} />;

  const { fixture: f, stats: s, ai, lineups, injuries } = d;
  const poisson = calculatePoisson(s.h.gol, s.h.subiti, s.a.gol, s.a.subiti);
  const p = ai.pronostico_principale;
  const k = tone(p.fiducia);
  const st = ai.stima_tiri;
  const totTiri = st.totale_match ?? st.casa_totali + st.trasferta_totali;
  const totPorta = st.totale_porta ?? st.casa_porta + st.trasferta_porta;

  const poissonShotsProb = st.linea_totali != null ? poissonOverProb(totTiri, st.linea_totali) : null;
  const poissonCornerProb = poissonOverProb(ai.mercati_corner.stima, ai.mercati_corner.linea);

  const hasInjuries = (injuries?.h?.length || 0) > 0 || (injuries?.a?.length || 0) > 0;

  const slipOptions: SlipItem[] = [
    {
      key: "main",
      label: `Esito: ${p.segno}`,
      snai: p.quote?.snai ?? null,
      eplay24: p.quote?.eplay24 ?? null,
    },
    {
      key: "ou25",
      label: `${ai.mercati_gol.over_under_2_5.scelta} 2.5 Gol`,
      snai: ai.mercati_gol.over_under_2_5.quote?.snai ?? null,
      eplay24: ai.mercati_gol.over_under_2_5.quote?.eplay24 ?? null,
    },
    {
      key: "gg",
      label: ai.mercati_gol.gol_nogol.scelta,
      snai: ai.mercati_gol.gol_nogol.quote?.snai ?? null,
      eplay24: ai.mercati_gol.gol_nogol.quote?.eplay24 ?? null,
    },
    {
      key: "corner",
      label: `Corner ${ai.mercati_corner.scelta} ${ai.mercati_corner.linea}`,
      snai: ai.mercati_corner.quote?.snai ?? null,
      eplay24: ai.mercati_corner.quote?.eplay24 ?? null,
    },
    ...(st.linea_totali != null && st.scelta_totali
      ? [
          {
            key: "shots",
            label: `Tiri ${st.scelta_totali} ${st.linea_totali}`,
            snai: st.quote_totali?.snai ?? null,
            eplay24: st.quote_totali?.eplay24 ?? null,
          },
        ]
      : []),
  ];

  const toggleSlip = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key]));
  };

  const activeSlip = slipOptions.filter((o) => selectedKeys.includes(o.key));
  const multSnai = activeSlip.reduce((acc, item) => (item.snai ? acc * item.snai : acc), 1);
  const multEplay = activeSlip.reduce((acc, item) => (item.eplay24 ? acc * item.eplay24 : acc), 1);
  const snaiCount = activeSlip.filter((x) => x.snai != null).length;
  const eplayCount = activeSlip.filter((x) => x.eplay24 != null).length;

  return (
    <main className="max-w-xl mx-auto px-4 pb-16">
      <div className="pt-4 flex items-center justify-between">
        {back}
        <button
          onClick={() => load(true)}
          disabled={busy}
          className="h-9 px-3.5 rounded-full bg-card border border-line text-xs font-semibold active:scale-95 transition disabled:opacity-50 hover:border-em/40"
        >
          {busy ? "Aggiorno analisi…" : "Ricalcola analisi"}
        </button>
      </div>

      {err && <p className="rounded-2xl border border-am/40 bg-am/10 text-am p-3 my-3 text-xs break-words">{err}</p>}

      <div className="flex items-center gap-2 text-zinc-400 text-xs font-semibold mb-4 mt-2">
        <img src={f.lg.logo} alt="" className="w-5 h-5 object-contain" />
        <span>{f.lg.name}</span>
      </div>

      <div className="grid grid-cols-3 items-start text-center mb-6">
        <div className="relative">
          <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 w-16 h-16 rounded-full bg-em/20 blur-xl" />
          <img src={f.h.logo} alt="" className="relative w-16 h-16 object-contain mx-auto mb-2" />
          <div className="font-bold text-sm leading-tight">{f.h.name}</div>
          <Form s={s.h} />
        </div>
        <div className="pt-3">
          <div className="inline-block px-3 py-1 rounded-xl bg-card border border-line">
            <div className="text-xl font-extrabold num">
              {new Date(f.date).toLocaleTimeString("it-IT", {
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "Europe/Rome",
              })}
            </div>
          </div>
          <div className="text-xs text-zinc-400 mt-1.5">
            {new Date(f.date).toLocaleDateString("it-IT", {
              day: "2-digit",
              month: "2-digit",
              timeZone: "Europe/Rome",
            })}
          </div>
        </div>
        <div className="relative">
          <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 w-16 h-16 rounded-full bg-am/20 blur-xl" />
          <img src={f.a.logo} alt="" className="relative w-16 h-16 object-contain mx-auto mb-2" />
          <div className="font-bold text-sm leading-tight">{f.a.name}</div>
          <Form s={s.a} />
        </div>
      </div>

      {lineups && (
        <Card
          title="Formazioni 26/27"
          right={
            <div className="flex items-center gap-1.5">
              <div className="inline-flex rounded-lg bg-bg border border-line p-0.5 text-[11px] font-semibold">
                <button
                  onClick={() => setLineupMode("pitch")}
                  className={`px-2 py-0.5 rounded-md transition ${
                    lineupMode === "pitch" ? "bg-card text-white" : "text-zinc-400"
                  }`}
                >
                  Campo
                </button>
                <button
                  onClick={() => setLineupMode("list")}
                  className={`px-2 py-0.5 rounded-md transition ${
                    lineupMode === "list" ? "bg-card text-white" : "text-zinc-400"
                  }`}
                >
                  Lista
                </button>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold border ${
                  lineups.ufficiali
                    ? "bg-em/15 text-em border-em/50"
                    : "bg-am/15 text-am border-am/50"
                }`}
              >
                {lineups.ufficiali ? "UFFICIALI" : "PROBABILI"}
              </span>
            </div>
          }
        >
          {lineupMode === "pitch" ? (
            <div>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-bg border border-line mb-3">
                <button
                  onClick={() => setPitchSide("h")}
                  className={`h-8 rounded-lg text-xs font-bold truncate px-2 transition ${
                    pitchSide === "h" ? "bg-em text-bg" : "text-zinc-400"
                  }`}
                >
                  {f.h.name}
                </button>
                <button
                  onClick={() => setPitchSide("a")}
                  className={`h-8 rounded-lg text-xs font-bold truncate px-2 transition ${
                    pitchSide === "a" ? "bg-am text-bg" : "text-zinc-400"
                  }`}
                >
                  {f.a.name}
                </button>
              </div>
              {pitchSide === "h" ? (
                <TacticalPitch team={f.h.name} lineup={lineups.h} accent="em" />
              ) : (
                <TacticalPitch team={f.a.name} lineup={lineups.a} accent="am" />
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 divide-x divide-line">
              <LineupCol team={f.h.name} l={lineups.h} accent="em" />
              <div className="pl-3">
                <LineupCol team={f.a.name} l={lineups.a} accent="am" />
              </div>
            </div>
          )}
        </Card>
      )}

      {hasInjuries && (
        <Card title="Indisponibili e Squalificati">
          <div className="grid grid-cols-2 gap-3 divide-x divide-line text-xs">
            <div>
              <div className="font-bold text-zinc-200 mb-1.5 truncate">{f.h.name}</div>
              {injuries.h.length > 0 ? (
                <ul className="space-y-1 text-zinc-400">
                  {injuries.h.map((item, idx) => (
                    <li key={idx} className="leading-snug">
                      • {item}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-zinc-500">Nessun assente segnalato</p>
              )}
            </div>
            <div className="pl-3">
              <div className="font-bold text-zinc-200 mb-1.5 truncate">{f.a.name}</div>
              {injuries.a.length > 0 ? (
                <ul className="space-y-1 text-zinc-400">
                  {injuries.a.map((item, idx) => (
                    <li key={idx} className="leading-snug">
                      • {item}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-zinc-500">Nessun assente segnalato</p>
              )}
            </div>
          </div>
        </Card>
      )}

      <Card title="Esito consigliato" cls={k.b}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className={`text-5xl font-extrabold tracking-tight ${k.t}`}>{p.segno}</div>
            <div className="text-xs font-semibold text-zinc-400 mt-1">{k.l}</div>
            <OddsBadges quote={p.quote} fiducia={p.fiducia} />
          </div>
          <ConfidenceRing value={p.fiducia} size={82} />
        </div>
      </Card>

      <Card
        title="Modello matematico (Poisson)"
        right={
          <span className="num text-[11px] font-bold text-zinc-400">
            xG {poisson.lambdaH} – {poisson.lambdaA}
          </span>
        }
      >
        <div className="grid grid-cols-3 gap-2 text-center mb-3">
          {[
            { label: "Segno 1", val: poisson.prob1 },
            { label: "Segno X", val: poisson.probX },
            { label: "Segno 2", val: poisson.prob2 },
          ].map((item) => (
            <div key={item.label} className="rounded-xl bg-bg/70 border border-line py-2.5 px-2">
              <div className="text-[11px] text-zinc-400">{item.label}</div>
              <div className="num text-lg font-extrabold text-zinc-100 mt-0.5">{item.val}%</div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2 text-center mb-3">
          <div className="rounded-xl bg-bg/50 border border-line/70 py-2 px-1.5">
            <div className="text-[10px] text-zinc-400">1X + Over 1.5</div>
            <div className="num text-sm font-bold text-em mt-0.5">{poisson.combo1XOver15}%</div>
          </div>
          <div className="rounded-xl bg-bg/50 border border-line/70 py-2 px-1.5">
            <div className="text-[10px] text-zinc-400">X2 + Over 1.5</div>
            <div className="num text-sm font-bold text-am mt-0.5">{poisson.comboX2Over15}%</div>
          </div>
          <div className="rounded-xl bg-bg/50 border border-line/70 py-2 px-1.5">
            <div className="text-[10px] text-zinc-400">Gol + Over 2.5</div>
            <div className="num text-sm font-bold text-zinc-200 mt-0.5">{poisson.comboGolOver25}%</div>
          </div>
        </div>
        <div className="flex items-center justify-between text-xs text-zinc-400 pt-2 border-t border-line">
          <span>
            Over 2.5: <b className="num text-zinc-200">{poisson.over25}%</b>
          </span>
          <span>
            Gol: <b className="num text-zinc-200">{poisson.gol}%</b>
          </span>
          <span>
            Top esatto:{" "}
            <b className="num text-em">
              {poisson.risultatiEsatti[0]?.risultato} ({poisson.risultatiEsatti[0]?.probabilita}%)
            </b>
          </span>
        </div>
      </Card>

      <Card title="Mercati Gol">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl bg-bg/60 border border-line p-3">
            <Pick
              v={`${ai.mercati_gol.over_under_2_5.scelta} 2.5`}
              c={ai.mercati_gol.over_under_2_5.fiducia}
            />
            <OddsBadges
              quote={ai.mercati_gol.over_under_2_5.quote}
              fiducia={ai.mercati_gol.over_under_2_5.fiducia}
            />
          </div>
          <div className="rounded-xl bg-bg/60 border border-line p-3">
            <Pick v={ai.mercati_gol.gol_nogol.scelta} c={ai.mercati_gol.gol_nogol.fiducia} />
            <OddsBadges quote={ai.mercati_gol.gol_nogol.quote} fiducia={ai.mercati_gol.gol_nogol.fiducia} />
          </div>
        </div>
      </Card>

      <Card title="Risultato esatto" cls="border-em/50 bg-gradient-to-b from-em/15 to-card">
        <div className="text-center">
          <div className="num text-6xl font-extrabold text-em tracking-tight">{ai.risultato_esatto.principale}</div>
          <div className="flex justify-center">
            <OddsBadges quote={ai.risultato_esatto.quote_principale} />
          </div>
          <div className="mt-3 pt-3 border-t border-white/10 text-xs text-zinc-400">
            Alternativo <b className="num text-sm text-white ml-1">{ai.risultato_esatto.alternativo}</b>
            <div className="flex justify-center">
              <OddsBadges quote={ai.risultato_esatto.quote_alternativo} />
            </div>
          </div>
        </div>
      </Card>

      <Card
        title="Tiri totali e tiri in porta"
        right={
          poissonShotsProb != null && (
            <span className="num text-[11px] text-zinc-400">Poisson Over: {poissonShotsProb}%</span>
          )
        }
      >
        <Bar label="Tiri totali stimati" h={st.casa_totali} a={st.trasferta_totali} />
        <div className="flex items-start justify-between gap-2 mb-5 pb-4 border-b border-line">
          <div>
            <div className="num text-2xl font-bold">{totTiri}</div>
            <div className="text-xs text-zinc-400">tiri totali match</div>
          </div>
          {st.linea_totali != null && st.scelta_totali && st.fiducia_totali != null && (
            <div className="text-right">
              <Pick v={`${st.scelta_totali} ${st.linea_totali} Tiri`} c={st.fiducia_totali} />
              <div className="flex justify-end">
                <OddsBadges quote={st.quote_totali} fiducia={st.fiducia_totali} />
              </div>
            </div>
          )}
        </div>

        <Bar label="Tiri in porta stimati" h={st.casa_porta} a={st.trasferta_porta} />
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="num text-2xl font-bold">{totPorta}</div>
            <div className="text-xs text-zinc-400">in porta match</div>
          </div>
          {st.linea_porta != null && st.scelta_porta && st.fiducia_porta != null && (
            <div className="text-right">
              <Pick v={`${st.scelta_porta} ${st.linea_porta} Porta`} c={st.fiducia_porta} />
              <div className="flex justify-end">
                <OddsBadges quote={st.quote_porta} fiducia={st.fiducia_porta} />
              </div>
            </div>
          )}
        </div>
      </Card>

      {ai.tiratori && ai.tiratori.length > 0 && (
        <Card title="Giocatori consigliati (tiri)">
          <div className="space-y-3">
            {ai.tiratori.map((g, i) => {
              const inPorta = g.mercato.toLowerCase().includes("porta");
              return (
                <div key={i} className="rounded-xl bg-bg/70 border border-line p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm truncate">{g.giocatore}</span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                            inPorta ? "bg-em/15 text-em" : "bg-am/15 text-am"
                          }`}
                        >
                          {inPorta ? "In porta" : "Totali"}
                        </span>
                      </div>
                      <div className="text-xs text-zinc-400 mt-0.5">{g.squadra}</div>
                    </div>
                    <Pick v={g.mercato} c={g.fiducia} />
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-line overflow-hidden">
                    <div
                      className={`h-full rounded-full ${g.fiducia >= 70 ? "bg-em" : "bg-am"}`}
                      style={{ width: `${Math.min(100, Math.max(10, g.fiducia))}%` }}
                    />
                  </div>
                  <OddsBadges quote={g.quote} fiducia={g.fiducia} />
                  <p className="text-xs text-zinc-300 mt-2 leading-relaxed">{g.motivo}</p>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Card
        title="Calci d’angolo"
        right={<span className="num text-[11px] text-zinc-400">Poisson Over: {poissonCornerProb}%</span>}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="num text-3xl font-bold">{ai.mercati_corner.stima}</div>
            <div className="text-sm text-zinc-400">stima totale</div>
          </div>
          <div className="text-right">
            <Pick v={`${ai.mercati_corner.scelta} ${ai.mercati_corner.linea}`} c={ai.mercati_corner.fiducia} />
            <div className="flex justify-end">
              <OddsBadges quote={ai.mercati_corner.quote} fiducia={ai.mercati_corner.fiducia} />
            </div>
          </div>
        </div>
      </Card>

      <Card title="Confronto Multipla SNAI vs E-Play24">
        <p className="text-xs text-zinc-400 mb-3">
          Seleziona due o più mercati di questa gara per calcolare subito il moltiplicatore totale:
        </p>
        <div className="flex flex-wrap gap-2 mb-3">
          {slipOptions.map((opt) => {
            const active = selectedKeys.includes(opt.key);
            return (
              <button
                key={opt.key}
                onClick={() => toggleSlip(opt.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                  active
                    ? "bg-em/20 text-em border-em"
                    : "bg-bg/60 text-zinc-300 border-line hover:border-zinc-500"
                }`}
              >
                {active ? "✓ " : "+ "}
                {opt.label}
              </button>
            );
          })}
        </div>
        {activeSlip.length > 0 && (
          <div className="grid grid-cols-2 gap-2 pt-3 border-t border-line text-center">
            <div className="rounded-xl bg-zinc-900 border border-zinc-700/80 p-2.5">
              <div className="text-[10px] font-bold text-emerald-400 uppercase">Quota Totale SNAI</div>
              <div className="num text-xl font-extrabold text-white mt-0.5">
                {snaiCount > 0 ? `@${multSnai.toFixed(2)}` : "N/D"}
              </div>
              <div className="text-[10px] text-zinc-500">
                {snaiCount}/{activeSlip.length} quotati
              </div>
            </div>
            <div className="rounded-xl bg-zinc-900 border border-zinc-700/80 p-2.5">
              <div className="text-[10px] font-bold text-amber-400 uppercase">Quota Totale E-Play24</div>
              <div className="num text-xl font-extrabold text-white mt-0.5">
                {eplayCount > 0 ? `@${multEplay.toFixed(2)}` : "N/D"}
              </div>
              <div className="text-[10px] text-zinc-500">
                {eplayCount}/{activeSlip.length} quotati
              </div>
            </div>
          </div>
        )}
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
