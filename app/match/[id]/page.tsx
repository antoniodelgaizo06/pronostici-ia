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
  snai: number;
  eplay24: number;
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

function OddsBadges({ quote, fiducia }: { quote: OddsPair; fiducia?: number }) {
  const bestOdd = Math.max(quote.snai, quote.eplay24);
  const value = fiducia != null && isValueBet(fiducia, bestOdd);

  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-2">
      <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 border border-zinc-700/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-200 num">
        <span className="text-[10px] font-bold text-emerald-400">SNAI</span>@{quote.snai.toFixed(2)}
      </span>
      <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 border border-zinc-700/80 px-2 py-0.5 text-[11px] font-semibold text-zinc-200 num">
        <span className="text-[10px] font-bold text-amber-400">E-PLAY24</span>@{quote.eplay24.toFixed(2)}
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
