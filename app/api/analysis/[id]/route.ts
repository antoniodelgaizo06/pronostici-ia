import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { calculatePoisson, poissonOverProb } from "@/lib/math";
import type { Analysis, Fx, OddsPair, PlayerXI, TS, TeamLineup } from "@/lib/types";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

type JsonObj = Record<string, unknown>;
const asObj = (v: unknown): JsonObj => (v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObj) : {});
const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const toNum = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = parseFloat(v.trim().replace(",", ".").replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const toOdd = (v: unknown): number | null => {
  const n = toNum(v);
  return n != null && n > 1.01 && n < 250 ? Math.round(n * 100) / 100 : null;
};

function oddPair(apiOdd: number | null | undefined, aiRaw: unknown, fb = 1.85): OddsPair {
  const r = asObj(aiRaw);
  const sAi = toOdd(r.snai ?? r.SNAI);
  const eAi = toOdd(r.eplay24 ?? r["e-play24"] ?? r.EPlay24 ?? r["E-Play24"]);
  const base = apiOdd ?? sAi ?? eAi ?? fb;
  const eplay = eAi && Math.abs(eAi - base) <= 0.15 ? eAi : Math.round((base + 0.02) * 100) / 100;
  return { snai: base, eplay24: eplay };
}

function extractJson(text: string): JsonObj {
  const clean = text.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const s = clean.indexOf("{");
  const e = clean.lastIndexOf("}");
  if (s === -1 || e <= s) throw new Error("Risposta IA non valida.");
  return asObj(JSON.parse(clean.slice(s, e + 1)));
}

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? createClient(url, key) : null;
}

let apiLimitReached = false;

async function fetchApiFootball(path: string): Promise<unknown[] | null> {
  if (apiLimitReached) return null;
  const direct = process.env.API_FOOTBALL_KEY || process.env.APISPORTS_KEY || process.env.API_SPORTS_KEY || process.env.FOOTBALL_API_KEY;
  const rapid = process.env.RAPIDAPI_KEY;
  if (!direct && !rapid) return null;
  const url = direct ? `https://v3.football.api-sports.io${path}` : `https://api-football-v1.p.rapidapi.com/v3${path}`;
  const headers: Record<string, string> = direct
    ? { "x-apisports-key": direct }
    : { "x-rapidapi-key": rapid!, "x-rapidapi-host": "api-football-v1.p.rapidapi.com" };
  try {
    const res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(4500) });
    if (!res.ok) return null;
    const json = asObj(await res.json());
    if (Object.keys(asObj(json.errors)).length > 0) {
      apiLimitReached = true;
      return null;
    }
    return Array.isArray(json.response) && json.response.length ? json.response : null;
  } catch {
    return null;
  }
}

async function findFixtureFallback(sb: ReturnType<typeof getSupabase>, req: NextRequest, id: number): Promise<Fx | null> {
  if (sb) {
    for (const table of ["days", "fixtures", "schedule"]) {
      try {
        const { data } = await sb.from(table).select("*");
        for (const row of asArr(data)) {
          const r = asObj(row);
          for (const item of Array.isArray(r.fixtures) ? r.fixtures : [r]) {
            const f = asObj(item);
            if (Number(f.id) === id && f.h && f.a) return f as unknown as Fx;
          }
        }
      } catch {}
    }
  }
  try {
    const res = await fetch(`${req.nextUrl.origin}/api/fixtures`, {
      headers: { cookie: req.headers.get("cookie") || "" },
      cache: "no-store",
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const json = asObj(await res.json());
      for (const day of asArr(json.days)) {
        for (const fx of asArr(asObj(day).fixtures)) {
          const f = asObj(fx);
          if (Number(f.id) === id && f.h && f.a) return f as unknown as Fx;
        }
      }
    }
  } catch {}
  return null;
}

function medianOdd(vals: number[]): number {
  const sorted = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(raw * 100) / 100;
}

function extractMarketOdds(oddsRaw: unknown[] | null) {
  const out: { mw: Record<string, number>; dc: Record<string, number>; ou25: Record<string, number>; gg: Record<string, number> } = {
    mw: {}, dc: {}, ou25: {}, gg: {},
  };
  if (!oddsRaw?.length) return out;
  const bms = asArr(asObj(oddsRaw[0]).bookmakers).map(asObj);
  const snai = bms.find((b) => String(b.name || "").toLowerCase().includes("snai"));
  const chosen = snai ? [snai] : bms;
  const acc: Record<string, number[]> = {};
  const push = (k: string, v: number | null) => { if (v) (acc[k] ??= []).push(v); };

  for (const bm of chosen) {
    for (const bRaw of asArr(bm.bets)) {
      const b = asObj(bRaw);
      const name = String(b.name || "").toLowerCase();
      for (const vRaw of asArr(b.values)) {
        const v = asObj(vRaw);
        const label = String(v.value || "").trim();
        const o = toOdd(v.odd);
        if (!o) continue;
        if (b.id === 1 || name === "match winner" || name === "fulltime result") {
          if (label === "Home" || label === "1") push("mw:1", o);
          else if (label === "Draw" || label === "X") push("mw:X", o);
          else if (label === "Away" || label === "2") push("mw:2", o);
        } else if (b.id === 12
