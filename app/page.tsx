"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Day, Fx } from "@/lib/types";

const hhmm = (d: string) =>
  new Date(d).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });

function Login({ onOk }: { onOk: () => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const go = async () => {
    const r = await fetch("/api/login", { method: "POST", body: JSON.stringify({ password: pw }) });
    r.ok ? onOk() : setErr("Password errata. Riprova.");
  };
  return (
    <main className="min-h-screen flex flex-col justify-center px-6 gap-4 max-w-md mx-auto">
      <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-em">
        <span className="w-2 h-2 rounded-full bg-em animate-pulse" />
        Match Intelligence 26/27
      </div>
      <h1 className="text-3xl font-extrabold tracking-tight">Pronostici IA</h1>
      <p className="text-zinc-400 text-sm">Inserisci la password del gruppo per accedere alle analisi e alle quote SNAI / E-Play24.</p>
      <input
        type="password"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && go()}
        placeholder="Password"
        className="h-14 rounded-2xl bg-card border border-line px-4 text-lg outline-none focus:border-em transition"
      />
      {err && <p className="text-am text-sm">{err}</p>}
      <button onClick={go} className="h-14 rounded-2xl bg-em text-bg font-bold text-lg active:scale-[.98] transition shadow-lg shadow-em/20">
        Entra
      </button>
    </main>
  );
}

function HomeSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="flex gap-2 overflow-hidden">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="h-9 w-24 rounded-full bg-card border border-line shrink-0" />
        ))}
      </div>
      {[1, 2].map((sec) => (
        <div key={sec} className="space-y-2.5">
          <div className="h-5 w-36 rounded-lg bg-card" />
          <div className="rounded-2xl bg-card border border-line divide-y divide-line">
            {[1, 2, 3].map((row) => (
              <div key={row} className="p-4 flex items-center gap-3">
                <div className="w-12 h-8 rounded-lg bg-line/70" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-3/5 rounded bg-line/70" />
                  <div className="h-4 w-1/2 rounded bg-line/70" />
                </div>
                <div className="h-6 w-20 rounded-full bg-line/70" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function Home() {
  const [days, setDays] = useState<Day[] | null>(null);
  const [tab, setTab] = useState(0);
  const [leagueFilter, setLeagueFilter] = useState<number | "ALL">("ALL");
  const [auth, setAuth] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async (refresh = false) => {
    setBusy(true);
    setErr("");
    const r = await fetch("/api/fixtures" + (refresh ? "?refresh=1" : ""));
    if (r.status === 401) setAuth(false);
    else {
      const j = await r.json();
      r.ok ? setDays(j.days) : setErr(j.error);
    }
    setBusy(false);
  };

  useEffect(() => {
    load();
  }, []);

  if (!auth) return <Login onOk={() => { setAuth(true); load(); }} />;

  const dayFixtures = days?.[tab]?.fixtures || [];
  const groups = new Map<number, Fx[]>();
  dayFixtures.forEach((f) => groups.set(f.lg.id, [...(groups.get(f.lg.id) || []), f]));

  const leagueList = [...groups.values()].map((list) => ({
    id: list[0].lg.id,
    name: list[0].lg.name,
    logo: list[0].lg.logo,
    count: list.length,
  }));

  const visibleGroups = [...groups.values()].filter(
    (list) => leagueFilter === "ALL" || list[0].lg.id === leagueFilter
  );

  return (
    <main className="max-w-xl mx-auto px-4 pb-16">
      <header className="pt-6 pb-4 flex items-center justify-between gap-2">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Pronostici</h1>
          <p className="text-xs text-zinc-400 mt-0.5">Poisson + IA • Quote SNAI &amp; E-Play24</p>
        </div>
        <button
          onClick={() => load(true)}
          disabled={busy}
          className="h-10 px-4 rounded-full bg-card border border-line text-xs font-semibold active:scale-95 transition disabled:opacity-50 hover:border-em/40"
        >
          {busy ? "Aggiorno…" : "Aggiorna lista"}
        </button>
      </header>

      <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-card border border-line mb-4">
        {["Oggi", "Domani"].map((l, i) => (
          <button
            key={l}
            onClick={() => {
              setTab(i);
              setLeagueFilter("ALL");
            }}
            className={`h-11 rounded-xl font-semibold text-sm transition ${
              tab === i ? "bg-em text-bg shadow-sm" : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            {l}
          </button>
        ))}
      </div>

      {err && (
        <p className="rounded-2xl border border-am/40 bg-am/10 text-am p-4 mb-4 text-sm break-words">{err}</p>
      )}

      {!days && !err && <HomeSkeleton />}

      {days && leagueList.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-3 mb-3 no-scrollbar">
          <button
            onClick={() => setLeagueFilter("ALL")}
            className={`h-9 px-3.5 rounded-full text-xs font-semibold shrink-0 border transition ${
              leagueFilter === "ALL"
                ? "bg-em/15 text-em border-em/50"
                : "bg-card text-zinc-400 border-line hover:text-zinc-200"
            }`}
          >
            Tutte ({dayFixtures.length})
          </button>
          {leagueList.map((lg) => (
            <button
              key={lg.id}
              onClick={() => setLeagueFilter(lg.id)}
              className={`h-9 px-3 rounded-full text-xs font-semibold shrink-0 border flex items-center gap-1.5 transition ${
                leagueFilter === lg.id
                  ? "bg-em/15 text-em border-em/50"
                  : "bg-card text-zinc-300 border-line hover:border-zinc-600"
              }`}
            >
              <img src={lg.logo} alt="" className="w-4 h-4 object-contain" />
              <span className="max-w-[120px] truncate">{lg.name}</span>
              <span className="num opacity-60">{lg.count}</span>
            </button>
          ))}
        </div>
      )}

      {days && !groups.size && (
        <p className="text-zinc-400 py-12 text-center text-sm">
          Nessuna partita dei campionati seguiti per questa data.
        </p>
      )}

      {visibleGroups.map((list) => (
        <section key={list[0].lg.id} className="mb-6">
          <div className="flex items-center justify-between mb-2.5 px-1">
            <div className="flex items-center gap-2">
              <img src={list[0].lg.logo} alt="" className="w-5 h-5 object-contain" />
              <h2 className="font-bold text-sm tracking-tight text-zinc-200">{list[0].lg.name}</h2>
            </div>
            <span className="text-[11px] text-zinc-500 num">{list.length} gare</span>
          </div>
          <div className="rounded-2xl bg-card border border-line divide-y divide-line overflow-hidden shadow-sm">
            {list.map((f) => (
              <Link
                key={f.id}
                href={`/match/${f.id}`}
                className="flex items-center gap-3 p-4 hover:bg-white/[0.02] active:bg-line/50 transition"
              >
                <div className="w-14 text-center num shrink-0">
                  <div className="text-base font-extrabold text-zinc-100">{hhmm(f.date)}</div>
                  {f.h.g != null ? (
                    <div className="mt-0.5 inline-block px-1.5 py-0.5 rounded bg-line text-xs font-bold text-em">
                      {f.h.g}-{f.a.g}
                    </div>
                  ) : (
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500 mt-0.5">{f.st}</div>
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                  {[f.h, f.a].map((t) => (
                    <div key={t.id} className="flex items-center gap-2.5">
                      <img src={t.logo} alt="" className="w-6 h-6 object-contain shrink-0" />
                      <span className="truncate font-medium text-sm text-zinc-100">{t.name}</span>
                    </div>
                  ))}
                </div>
                {f.ready ? (
                  <span className="glow shrink-0 rounded-full bg-em/15 text-em border border-em/50 text-[11px] font-bold px-3 py-1.5">
                    Analisi pronta
                  </span>
                ) : (
                  <span className="shrink-0 text-xs text-zinc-500 font-medium px-2">Analizza ›</span>
                )}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}
