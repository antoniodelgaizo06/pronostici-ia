import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "crypto";
import type { Fx } from "./types";

export const LEAGUES = [135, 136, 39, 140, 78, 61, 2, 3, 848, 6];
export const sb = () => createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
export const token = () => createHash("sha256").update((process.env.APP_ACCESS_PASSWORD || "") + ":pronostici").digest("hex");
export async function authed() { return !!process.env.APP_ACCESS_PASSWORD && (await cookies()).get("auth")?.value === token(); }
export const romeDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(new Date());
export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
export const nextDay = (d: string) => addDays(d, 1);

// Ogni chiamata consuma 1 richiesta del piano (100/giorno per chiave). Supporta anche piu chiavi separate da virgola.
export async function af(path: string): Promise<any[]> {
  const keys = (process.env.API_FOOTBALL_KEY || "").split(",").map((k) => k.trim()).filter(Boolean);
  const key = keys[Math.floor(Math.random() * keys.length)] || "";
  const r = await fetch("https://v3.football.api-sports.io" + path, { headers: { "x-apisports-key": key }, cache: "no-store" });
  const j = await r.json();
  const e = j.errors;
  if (e && (Array.isArray(e) ? e.length : Object.keys(e).length)) throw new Error("API-Football: " + JSON.stringify(e));
  return j.response || [];
}
export const slim = (x: any): Fx => ({
  id: x.fixture.id, date: x.fixture.date, st: x.fixture.status.short,
  lg: { id: x.league.id, name: x.league.name, logo: x.league.logo, season: x.league.season },
  h: { id: x.teams.home.id, name: x.teams.home.name, logo: x.teams.home.logo, g: x.goals.home },
  a: { id: x.teams.away.id, name: x.teams.away.name, logo: x.teams.away.logo, g: x.goals.away },
});
