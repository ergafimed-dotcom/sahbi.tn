"use client";

/**
 * Protected bot_config editor.
 *
 * The secret is asked once, kept in this tab (sessionStorage) and sent as a
 * Bearer header on every call. It is never rendered back and never bundled.
 * Values are edited by type: text, list of texts (one per line), number.
 */

import { useCallback, useEffect, useMemo, useState } from "react";

import { DEFAULT_BOT_CONFIG } from "@/lib/config/defaults";
import {
  CONFIG_CATEGORY_LABELS,
  CONFIG_CATEGORY_ORDER,
  configCategory,
  configKind,
  type ConfigCategory,
  type ConfigKind,
} from "@/lib/config/validation";

const SECRET_STORAGE = "sahbi-admin-secret";

interface ConfigRow {
  key: string;
  value: unknown;
  category: string;
  label: string | null;
  updatedAt: string | null;
}

type RowStatus = "saving" | "saved" | "error";

function display(value: unknown): string {
  if (Array.isArray(value)) return value.join("\n");
  return value === null || value === undefined ? "" : String(value);
}

function parseDraft(kind: ConfigKind, raw: string): unknown {
  if (kind === "number") {
    const value = Number(raw.replace(",", "."));
    return Number.isFinite(value) ? value : raw;
  }
  if (kind === "boolean") return raw === "true";
  if (kind === "list") {
    return raw
      .split("\n")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  return raw;
}

function kindLabel(kind: ConfigKind): string {
  switch (kind) {
    case "number":
      return "nombre";
    case "boolean":
      return "booléen";
    case "list":
      return "liste";
    default:
      return "texte";
  }
}

export function AdminConfigPanel() {
  const [secret, setSecret] = useState("");
  const [secretDraft, setSecretDraft] = useState("");
  const [connected, setConnected] = useState(false);
  const [rows, setRows] = useState<ConfigRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<Record<string, RowStatus>>({});
  const [filter, setFilter] = useState<"all" | ConfigCategory>("all");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const connect = useCallback(async (value: string): Promise<void> => {
    const cleaned = value.trim();
    if (!cleaned) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/config", {
        headers: { authorization: `Bearer ${cleaned}` },
      });
      const payload = (await response.json()) as { rows?: ConfigRow[]; error?: string };
      if (!response.ok || !payload.rows) {
        setConnected(false);
        setError(
          response.status === 401
            ? "Secret invalide."
            : (payload.error ?? "Chargement impossible."),
        );
        return;
      }
      setSecret(cleaned);
      setRows(payload.rows);
      setDrafts(
        Object.fromEntries(payload.rows.map((row) => [row.key, display(row.value)])),
      );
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
  }, []);

  useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem(SECRET_STORAGE);
      // Deferred: connect() sets state, which must not run synchronously in
      // an effect body.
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
    setRerowsEmpty();
  }

  function setRerowsEmpty(): void {
    setConnected(false);
    setRows([]);
    setDrafts({});
    setStatus({});
    setFilter("all");
    setError(null);
  }

  async function submitUpdate(
    key: string,
    update: { value?: unknown; reset?: boolean },
  ): Promise<void> {
    setStatus((current) => ({ ...current, [key]: "saving" }));
    setError(null);
    try {
      const response = await fetch("/api/admin/config", {
        method: "POST",
        headers: {
          authorization: `Bearer ${secret}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ updates: [{ key, ...update }] }),
      });
      const payload = (await response.json()) as {
        results?: Array<{ ok: boolean; value?: unknown; updatedAt?: string; error?: string }>;
        error?: string;
      };
      const result = payload.results?.[0];
      if (!response.ok || !result?.ok) {
        setStatus((current) => ({ ...current, [key]: "error" }));
        setError(result?.error ?? payload.error ?? "Enregistrement impossible.");
        return;
      }
      setStatus((current) => ({ ...current, [key]: "saved" }));
      setRows((current) =>
        current.map((row) =>
          row.key === key
            ? {
                ...row,
                value: result.value,
                updatedAt: result.updatedAt ?? new Date().toISOString(),
              }
            : row,
        ),
      );
      setDrafts((current) => ({ ...current, [key]: display(result.value) }));
    } catch {
      setStatus((current) => ({ ...current, [key]: "error" }));
      setError("Connexion impossible.");
    }
  }

  function save(key: string): void {
    const kind = configKind(DEFAULT_BOT_CONFIG[key]);
    void submitUpdate(key, { value: parseDraft(kind, drafts[key] ?? "") });
  }

  function reset(key: string): void {
    void submitUpdate(key, { reset: true });
  }

  const groups = useMemo(() => {
    const map = new Map<ConfigCategory, ConfigRow[]>();
    for (const row of rows) {
      const category = configCategory(row.key);
      if (filter !== "all" && filter !== category) continue;
      const list = map.get(category) ?? [];
      list.push(row);
      map.set(category, list);
    }
    return CONFIG_CATEGORY_ORDER.filter((category) => map.has(category)).map(
      (category) => [category, map.get(category) ?? []] as const,
    );
  }, [rows, filter]);

  if (!connected) {
    return (
      <div className="mx-auto w-full max-w-xl px-5 py-10 sm:px-8">
        <h1 className="lab-display text-4xl font-extrabold sm:text-5xl">Configuration Sahbi.</h1>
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
            htmlFor="admin-secret"
            className="block text-[10px] font-black uppercase tracking-[0.18em] text-[var(--fg)]/60"
          >
            Secret admin
          </label>
          <input
            id="admin-secret"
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

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="lab-display text-3xl font-extrabold sm:text-4xl">Configuration.</h1>
          <p className="mt-1 text-xs font-bold text-[var(--fg)]/50">
            {rows.length} réglages · changements visibles dans la minute (cache 60 s)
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

      <div className="mt-5 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setFilter("all")}
          className={`rounded-full border-2 border-[var(--fg)] px-3 py-1 text-[10px] font-black uppercase tracking-[0.1em] transition ${
            filter === "all" ? "bg-[var(--fg)] text-[var(--bg)]" : "bg-[var(--card)]"
          }`}
        >
          Tout
        </button>
        {CONFIG_CATEGORY_ORDER.map((category) => (
          <button
            key={category}
            type="button"
            onClick={() => setFilter(category)}
            className={`rounded-full border-2 border-[var(--fg)] px-3 py-1 text-[10px] font-black uppercase tracking-[0.1em] transition ${
              filter === category ? "bg-[var(--fg)] text-[var(--bg)]" : "bg-[var(--card)]"
            }`}
          >
            {CONFIG_CATEGORY_LABELS[category].fr}
          </button>
        ))}
      </div>

      <div className="mt-6 space-y-8">
        {groups.map(([category, categoryRows]) => (
          <section key={category}>
            <h2 className="lab-display text-xl font-extrabold">
              {CONFIG_CATEGORY_LABELS[category].fr}
              <span className="ms-2 text-sm font-bold text-[var(--fg)]/40" dir="rtl">
                {CONFIG_CATEGORY_LABELS[category].ar}
              </span>
            </h2>
            <div className="mt-3 space-y-3">
              {categoryRows.map((row) => {
                const fallback = DEFAULT_BOT_CONFIG[row.key];
                const kind = configKind(fallback);
                const longText = kind === "list" || display(fallback).length > 90;
                const state = status[row.key];
                const inputId = `config-${row.key}`;
                return (
                  <div
                    key={row.key}
                    className="rounded-2xl border-[3px] border-[var(--fg)] bg-[var(--card)] p-4 shadow-[4px_4px_0_0_var(--fg)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p dir="ltr" className="truncate font-mono text-xs font-black">
                          {row.key}
                        </p>
                        <p className="mt-0.5 text-[9px] font-bold uppercase tracking-[0.1em] text-[var(--fg)]/40">
                          {kindLabel(kind)}
                          {row.label ? ` · ${row.label}` : ""}
                        </p>
                      </div>
                      <span className="text-[9px] font-bold text-[var(--fg)]/35">
                        défaut : {display(fallback).slice(0, 40)}
                        {display(fallback).length > 40 ? "…" : ""}
                      </span>
                    </div>

                    <label htmlFor={inputId} className="sr-only">
                      {row.key}
                    </label>
                    {longText ? (
                      <textarea
                        id={inputId}
                        value={drafts[row.key] ?? ""}
                        onChange={(event) =>
                          setDrafts((current) => ({ ...current, [row.key]: event.target.value }))
                        }
                        rows={kind === "list" ? 5 : 3}
                        dir="auto"
                        className="mt-2 w-full rounded-xl border-2 border-[var(--fg)]/20 bg-[var(--bg)] px-3 py-2 text-xs font-bold outline-none transition focus:border-[var(--fg)]"
                      />
                    ) : kind === "boolean" ? (
                      <select
                        id={inputId}
                        value={drafts[row.key] ?? "true"}
                        onChange={(event) =>
                          setDrafts((current) => ({ ...current, [row.key]: event.target.value }))
                        }
                        className="mt-2 w-full rounded-full border-2 border-[var(--fg)]/20 bg-[var(--bg)] px-3 py-2 text-xs font-bold outline-none transition focus:border-[var(--fg)]"
                      >
                        <option value="true">Activé</option>
                        <option value="false">Désactivé</option>
                      </select>
                    ) : (
                      <input
                        id={inputId}
                        type={kind === "number" ? "number" : "text"}
                        {...(kind === "number" ? { step: "any", min: 0 } : {})}
                        value={drafts[row.key] ?? ""}
                        onChange={(event) =>
                          setDrafts((current) => ({ ...current, [row.key]: event.target.value }))
                        }
                        dir={kind === "number" ? "ltr" : "auto"}
                        className="mt-2 w-full rounded-full border-2 border-[var(--fg)]/20 bg-[var(--bg)] px-3 py-2 text-xs font-bold outline-none transition focus:border-[var(--fg)]"
                      />
                    )}
                    {kind === "list" ? (
                      <p className="mt-1 text-[9px] font-bold text-[var(--fg)]/40">
                        Un élément par ligne.
                      </p>
                    ) : null}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => save(row.key)}
                        disabled={state === "saving"}
                        className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.1em] text-white shadow-[2px_2px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none disabled:opacity-50"
                      >
                        Enregistrer
                      </button>
                      <button
                        type="button"
                        onClick={() => reset(row.key)}
                        disabled={state === "saving"}
                        className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--bg)] px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.1em] transition hover:bg-[var(--card-2)] disabled:opacity-50"
                      >
                        Défaut
                      </button>
                      {state === "saved" ? (
                        <span className="text-[10px] font-black text-[var(--accent)]">✓ enregistré</span>
                      ) : null}
                      {state === "error" ? (
                        <span className="text-[10px] font-black text-[var(--accent)]">✗ erreur</span>
                      ) : null}
                      {row.updatedAt ? (
                        <span className="ms-auto text-[9px] font-bold text-[var(--fg)]/30">
                          {new Date(row.updatedAt).toLocaleString("fr-FR")}
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
