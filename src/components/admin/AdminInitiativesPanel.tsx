"use client";

/**
 * Initiative monitoring: per conversation counters, last initiative and
 * template, plus a pause switch per user and a global switch.
 *
 * The secret is asked once, kept in this tab (sessionStorage) and sent as a
 * Bearer header on every call. It is never rendered back and never bundled.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

const SECRET_STORAGE = "sahbi-admin-secret";

interface ConversationRow {
  userId: string;
  phone: string | null;
  name: string | null;
  plan: string | null;
  credits: number | null;
  sentToday: number;
  dailyMax: number;
  lastSentAt: string | null;
  lastTemplate: string | null;
  paused: boolean;
  updatedAt: string;
}

interface Overview {
  global: { enabled: boolean };
  limits: {
    dailyMax: number;
    windowHours: number;
    quietMinutes: number;
    minGapHours: number;
  };
  conversations: ConversationRow[];
}

type Filter = "all" | "active" | "paused";

export function AdminInitiativesPanel() {
  const [secret, setSecret] = useState("");
  const [secretDraft, setSecretDraft] = useState("");
  const [connected, setConnected] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyUser, setBusyUser] = useState<string | null>(null);
  const [globalBusy, setGlobalBusy] = useState(false);

  const load = useCallback(async (value: string): Promise<boolean> => {
    const response = await fetch("/api/admin/initiatives", {
      headers: { authorization: `Bearer ${value}` },
    });
    const payload = (await response.json()) as Overview & { error?: string };
    if (!response.ok) {
      setError(response.status === 401 ? "Secret invalide." : (payload.error ?? "Chargement impossible."));
      return false;
    }
    setOverview(payload);
    return true;
  }, []);

  const connect = useCallback(
    async (value: string): Promise<void> => {
      const cleaned = value.trim();
      if (!cleaned) return;
      setBusy(true);
      setError(null);
      try {
        const ok = await load(cleaned);
        if (!ok) {
          setConnected(false);
          return;
        }
        setSecret(cleaned);
        setConnected(true);
        try {
          window.sessionStorage.setItem(SECRET_STORAGE, cleaned);
        } catch {
          // storage disabled: the secret stays in memory for this page
        }
      } catch {
        setError("Connexion impossible.");
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem(SECRET_STORAGE);
      if (stored) queueMicrotask(() => void connect(stored));
    } catch {
      // ignore
    }
  }, [connect]);

  function disconnect(): void {
    try {
      window.sessionStorage.removeItem(SECRET_STORAGE);
    } catch {
      // ignore
    }
    setSecret("");
    setConnected(false);
    setOverview(null);
    setFilter("all");
    setError(null);
  }

  async function act(body: Record<string, unknown>, userId?: string): Promise<void> {
    if (userId) setBusyUser(userId);
    else setGlobalBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/initiatives", {
        method: "POST",
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Action impossible.");
        return;
      }
      await load(secret);
    } catch {
      setError("Connexion impossible.");
    } finally {
      if (userId) setBusyUser(null);
      else setGlobalBusy(false);
    }
  }

  const conversations = useMemo(() => overview?.conversations ?? [], [overview]);
  const filtered = useMemo(
    () =>
      conversations.filter((row) =>
        filter === "all" ? true : filter === "paused" ? row.paused : !row.paused,
      ),
    [conversations, filter],
  );
  const sentToday = conversations.reduce((total, row) => total + row.sentToday, 0);
  const pausedCount = conversations.filter((row) => row.paused).length;

  if (!connected || !overview) {
    return (
      <div className="mx-auto w-full max-w-xl px-5 py-10 sm:px-8">
        <h1 className="lab-display text-4xl font-extrabold sm:text-5xl">Initiatives Sahbi.</h1>
        <p className="mt-3 text-sm font-bold leading-relaxed text-[var(--fg)]/60">
          Espace protégé : entre le secret admin (<code>SAHBI_MCP_SECRET</code>). يبقى في
          التاب هذا فقط وما يظهرش مرة أخرى.
        </p>
        <form
          className="mt-6 rounded-3xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-6 shadow-[6px_6px_0_0_var(--fg)]"
          onSubmit={(event) => {
            event.preventDefault();
            void connect(secretDraft);
          }}
        >
          <label
            htmlFor="initiatives-secret"
            className="block text-[10px] font-black uppercase tracking-[0.18em] text-[var(--fg)]/60"
          >
            Secret admin
          </label>
          <input
            id="initiatives-secret"
            type="password"
            value={secretDraft}
            onChange={(event) => setSecretDraft(event.target.value)}
            autoComplete="off"
            dir="ltr"
            className="mt-2 w-full rounded-full border-2 border-[var(--fg)]/20 bg-[var(--bg)] px-4 py-2.5 font-mono text-xs font-bold outline-none transition focus:border-[var(--fg)]"
          />
          <button
            type="submit"
            disabled={busy || secretDraft.trim().length === 0}
            className="mt-4 rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-5 py-2.5 text-[11px] font-black uppercase tracking-[0.12em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "…" : "Se connecter"}
          </button>
        </form>
        {error ? (
          <p
            role="alert"
            className="mt-4 rounded-2xl border-[3px] border-[var(--accent)] bg-[var(--card)] p-4 text-sm font-bold text-[var(--accent)]"
          >
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const { limits } = overview;

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="lab-display text-3xl font-extrabold sm:text-4xl">Initiatives.</h1>
          <p className="mt-1 text-xs font-bold text-[var(--fg)]/50">
            {conversations.length} conversation(s) suivie(s) · {limits.windowHours} h de fenêtre ·{" "}
            {limits.dailyMax} / jour max
          </p>
        </div>
        <button
          type="button"
          onClick={disconnect}
          className="text-[10px] font-black uppercase tracking-[0.14em] text-[var(--fg)]/50 underline underline-offset-4 hover:text-[var(--accent)]"
        >
          Déconnecter
        </button>
      </header>

      {error ? (
        <p
          role="alert"
          className="mt-4 rounded-2xl border-[3px] border-[var(--accent)] bg-[var(--card)] p-4 text-sm font-bold text-[var(--accent)]"
        >
          {error}
        </p>
      ) : null}

      <section className="mt-6 rounded-3xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-5 shadow-[6px_6px_0_0_var(--fg)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--fg)]/50">
              Moteur d’initiatives
            </p>
            <p className="lab-display mt-1 text-2xl font-extrabold">
              {overview.global.enabled ? "Activé" : "Désactivé"}
            </p>
            <p className="mt-1 text-[10px] font-bold text-[var(--fg)]/45">
              {limits.windowHours} h après le dernier message · {limits.quietMinutes} min de
              silence · {limits.dailyMax} / jour · {limits.minGapHours} h d’écart
            </p>
          </div>
          <button
            type="button"
            disabled={globalBusy}
            onClick={() => void act({ action: "global", enabled: !overview.global.enabled })}
            className={`rounded-full border-[3px] border-[var(--fg)] px-5 py-2.5 text-[10px] font-black uppercase tracking-[0.12em] shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none disabled:opacity-50 ${
              overview.global.enabled
                ? "bg-[var(--bg)]"
                : "bg-[var(--accent)] text-white"
            }`}
          >
            {overview.global.enabled ? "Désactiver tout" : "Réactiver tout"}
          </button>
        </div>
      </section>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--accent-3)] p-4">
          <p className="text-[9px] font-black uppercase tracking-[0.12em] text-[var(--fg)]/50">
            Conversations
          </p>
          <p className="lab-display mt-1 text-3xl font-extrabold">{conversations.length}</p>
        </div>
        <div className="rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-4">
          <p className="text-[9px] font-black uppercase tracking-[0.12em] text-[var(--fg)]/50">
            Envoyées aujourd’hui
          </p>
          <p className="lab-display mt-1 text-3xl font-extrabold">{sentToday}</p>
        </div>
        <div className="rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-4">
          <p className="text-[9px] font-black uppercase tracking-[0.12em] text-[var(--fg)]/50">
            En pause
          </p>
          <p className="lab-display mt-1 text-3xl font-extrabold">{pausedCount}</p>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-1.5">
        {(
          [
            ["all", "Toutes"],
            ["active", "Actives"],
            ["paused", "En pause"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            className={`rounded-full border-2 border-[var(--fg)] px-3 py-1 text-[10px] font-black uppercase tracking-[0.1em] transition ${
              filter === value ? "bg-[var(--fg)] text-[var(--bg)]" : "bg-[var(--card)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-3">
        {filtered.length === 0 ? (
          <p className="rounded-2xl border-2 border-dashed border-[var(--fg)]/25 p-5 text-xs font-bold text-[var(--fg)]/45">
            Aucune conversation dans ce filtre. Les conversations apparaissent ici après la
            première initiative envoyée.
          </p>
        ) : null}

        {filtered.map((row) => {
          const percent =
            row.dailyMax > 0 ? Math.min(100, Math.round((row.sentToday / row.dailyMax) * 100)) : 0;
          return (
            <article
              key={row.userId}
              className="rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-4 shadow-[4px_4px_0_0_var(--fg)]"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-black">
                    {row.name ?? "Sans nom"}{" "}
                    <span
                      dir="ltr"
                      className="font-mono text-[10px] font-bold text-[var(--fg)]/40"
                    >
                      {row.phone ?? "—"}
                    </span>
                  </p>
                  <p className="mt-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-[var(--fg)]/40">
                    {row.plan
                      ? `${row.plan} · ${row.credits ?? 0} crédits`
                      : "compte non lié"}
                  </p>
                </div>
                <span
                  className={`rounded-full border-2 border-[var(--fg)] px-2.5 py-0.5 text-[9px] font-black uppercase tracking-[0.1em] ${
                    row.paused ? "bg-[var(--bg-2)]" : "bg-[var(--accent)] text-white"
                  }`}
                >
                  {row.paused ? "En pause" : "Active"}
                </span>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <div>
                  <p className="text-[9px] font-black uppercase tracking-[0.12em] text-[var(--fg)]/45">
                    Aujourd’hui
                  </p>
                  <p className="mt-0.5 text-sm font-black">
                    {row.sentToday} / {row.dailyMax}
                  </p>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--fg)]/10">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                </div>
                <div>
                  <p className="text-[9px] font-black uppercase tracking-[0.12em] text-[var(--fg)]/45">
                    Dernière initiative
                  </p>
                  <p className="mt-0.5 text-xs font-bold">
                    {row.lastSentAt
                      ? new Date(row.lastSentAt).toLocaleString("fr-FR")
                      : "Jamais"}
                  </p>
                </div>
                <div>
                  <p className="text-[9px] font-black uppercase tracking-[0.12em] text-[var(--fg)]/45">
                    Dernier modèle
                  </p>
                  <p dir="ltr" className="mt-0.5 font-mono text-xs font-bold">
                    {row.lastTemplate ?? "—"}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={busyUser === row.userId}
                onClick={() =>
                  void act(
                    { action: row.paused ? "resume" : "pause", userId: row.userId },
                    row.userId,
                  )
                }
                className="mt-3 rounded-full border-[3px] border-[var(--fg)] bg-[var(--bg)] px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.1em] transition hover:bg-[var(--card-2)] disabled:opacity-50"
              >
                {row.paused ? "Réactiver" : "Mettre en pause"}
              </button>
            </article>
          );
        })}
      </div>
    </div>
  );
}
