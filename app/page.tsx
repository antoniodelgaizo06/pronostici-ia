"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Day, Fx } from "@/lib/types";

const hhmm = (d: string) => new Date(d).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });

function Login({ onOk }: { onOk: () => void }) {
  const [pw, setPw] = useState(""); const [err, setErr] = useState("");
  const go = async () => {
    const r = await fetch("/api/login", { method: "POST", body: JSON.stringify({ password: pw }) });
    r.ok ? onOk() : setErr("Password errata. Riprova.");
  };
  return (
    <main className="min-h-screen flex flex-col justify-center px-6 gap-4 max-w-md mx-auto">
      <h1 className="text-3xl font-bold">Pronostici</h1>
      <p className="text-zinc-400">Inserisci la password del gruppo.</p>
      <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} placeholder="Password"
        className="h-14 rounded-2xl bg-card border border-line px-4 text-lg outline-none focus:border-em" />
      {err && <p className="text-am">{err}</p>}
      <button onClick={go} className="h-14 rounded-2xl bg-em text-bg font-semibold text-lg active:scale-[.98] transition">Entra</button>
    </main>
  );
}

export default function Home() {
  const [days, setDays] = useState<Day[] | null>(null);
  const [tab, setTab] = useState(0); const [auth, setAuth] = useState(true);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const load = async (refresh = false) => {
    setBusy(true); setErr("");
    const r = await fetch("/api/fixtures" + (refresh ? "?refresh=1" : ""));
    if (r.status === 401) setAuth(false); else { const j = await r.json(); r.ok ? setDays(j.days) : setErr(j.error); }
    setBusy(false);
  };
  useEffect(() => { load(); }, []);
  if (!auth) return <Login onOk={() => { setAuth(true); load(); }} />;
  const groups = new Map<number, Fx[]>();
  (days?.[tab]?.fixtures || []).forEach((f) => groups.set(f.lg.id, [...(groups.get(f.lg.id) || []), f]));
  return (
    <main className="max-w-xl mx-auto px-4 pb-16">
      <header className="pt-6 pb-4 flex items-center justify-between">
        <h1 className="text-3xl font-bold">Pronostici</h1>
        <button onClick={() => load(true)} disabled={busy} className="h-11 px-4 rounded-full bg-card border border-line text-sm font-medium active:scale-95 transition disabled:opacity-50">
          {busy ? "Aggiorno…" : "Aggiorna palinsesto/risultati"}
        </button>
      </header>
      <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-card border border-line mb-5">
        {["Oggi", "Domani"].map((l, i) => (
          <button key={l} onClick={() => setTab(i)} className={`h-12 rounded-xl font-semibold transition ${tab === i ? "bg-em text-bg" : "text-zinc-400"}`}>{l}</button>
        ))}
      </div>
      {err && <p className="rounded-2xl border border-am/40 bg-am/10 text-am p-4 mb-4 text-sm break-words">{err}</p>}
      {!days && !err && <p className="text-zinc-400 py-10 text-center">Carico il palinsesto…</p>}
      {days && !groups.size && <p className="text-zinc-400 py-10 text-center">Nessuna partita dei campionati seguiti per questa data.</p>}
      {[...groups.values()].map((list) => (
        <section key={list[0].lg.id} className="mb-6">
          <div className="flex items-center gap-2 mb-2 px-1">
            <img src={list[0].lg.logo} alt="" className="w-6 h-6 object-contain" />
            <h2 className="font-semibold">{list[0].lg.name}</h2>
          </div>
          <div className="rounded-2xl bg-card border border-line divide-y divide-line overflow-hidden">
            {list.map((f) => (
              <Link key={f.id} href={`/match/${f.id}`} className="flex items-center gap-3 p-4 active:bg-line/50 transition">
                <div className="w-14 text-center num">
                  <div className="text-lg font-bold">{hhmm(f.date)}</div>
                  {f.h.g != null && <div className="text-xs text-zinc-400">{f.h.g}-{f.a.g}</div>}
                </div>
                <div className="flex-1 min-w-0 space-y-2">
                  {[f.h, f.a].map((t) => (
                    <div key={t.id} className="flex items-center gap-2"><img src={t.logo} alt="" className="w-6 h-6 object-contain" /><span className="truncate">{t.name}</span></div>
                  ))}
                </div>
                {f.ready && <span className="glow shrink-0 rounded-full bg-em/15 text-em border border-em/50 text-xs font-semibold px-3 py-1.5">Analisi pronta</span>}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}
