"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { ConnectModal } from "@/components/connect/ConnectModal";
import { SessionEntry } from "@/components/account/SessionEntry";
import { buildSessionMessage } from "@/lib/connect";
import {
  maskSessionCode,
  type AccountMemorySummary,
  type AccountSummary,
  type LinkedAccountIdentity,
  type LinkedIdentity,
  type ReferralRewardView,
} from "@/lib/contracts/account";

const STORAGE_KEY = "sahbi-session";
const amount = new Intl.NumberFormat("fr-FR");

function whatsappLink(number: string | null, text: string): string | null {
  if (!number) return null;
  return `https://wa.me/${number.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}

function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-3xl border-[3px] border-[var(--fg)] p-6 shadow-[6px_6px_0_0_var(--fg)] ${className}`}
    >
      {children}
    </div>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--fg)]/50">
      {children}
    </p>
  );
}

export function AccountDashboard({ whatsappNumber }: { whatsappNumber: string | null }) {
  const [code, setCode] = useState<string | null>(null);
  const [summary, setSummary] = useState<AccountSummary | null>(null);
  const [identities, setIdentities] = useState<LinkedIdentity[]>([]);
  const [linkedIdentities, setLinkedIdentities] = useState<LinkedAccountIdentity[]>([]);
  const [referrals, setReferrals] = useState<ReferralRewardView[]>([]);
  const [memory, setMemory] = useState<AccountMemorySummary | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [referralCopied, setReferralCopied] = useState(false);
  const [verifyCopied, setVerifyCopied] = useState(false);

  const load = useCallback(async (sessionCode: string): Promise<void> => {
    try {
      const response = await fetch(`/api/account?code=${encodeURIComponent(sessionCode)}`);
      const payload = (await response.json()) as AccountSummary & {
        error?: string;
        identities?: LinkedIdentity[];
        linkedIdentities?: LinkedAccountIdentity[];
        referrals?: ReferralRewardView[];
        memory?: AccountMemorySummary;
      };
      if (!response.ok) {
        setError(payload.error ?? "Compte introuvable.");
        setSummary(null);
        return;
      }
      setSummary(payload);
      setIdentities(payload.identities ?? []);
      setLinkedIdentities(payload.linkedIdentities ?? []);
      setReferrals(payload.referrals ?? []);
      setMemory(payload.memory ?? null);
    } catch {
      setError("Connexion impossible.");
    }
  }, []);

  useEffect(() => {
    function readStored(): void {
      try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        setCode(stored);
        if (stored) void load(stored);
      } catch {
        // storage disabled: the entry form stays visible
      }
      setReady(true);
    }
    queueMicrotask(readStored);
    window.addEventListener("sahbi-session-opened", readStored);
    return () => window.removeEventListener("sahbi-session-opened", readStored);
  }, [load]);

  async function copyReferral(): Promise<void> {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summary.account.referralCode);
      setReferralCopied(true);
      window.setTimeout(() => setReferralCopied(false), 1600);
    } catch {
      setError("Copie impossible sur cet appareil.");
    }
  }

  async function copyVerifyMessage(text: string): Promise<void> {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setVerifyCopied(true);
      window.setTimeout(() => setVerifyCopied(false), 1600);
    } catch {
      setError("Copie impossible sur cet appareil.");
    }
  }

  async function copyCode(): Promise<void> {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Copie impossible sur cet appareil.");
    }
  }

  function signOut(): void {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    setCode(null);
    setSummary(null);
    setIdentities([]);
    setLinkedIdentities([]);
    setReferrals([]);
    setMemory(null);
    setError(null);
  }

  if (!ready) return <div className="min-h-dvh" />;

  const shortRef = code ? (summary?.account.refs?.[code] ?? null) : null;
  const chatText = code ? buildSessionMessage({ shortRef, code }) : "";
  const waHref = whatsappLink(whatsappNumber, chatText);
  const inviteHref = summary
    ? whatsappLink(whatsappNumber, `Ahla ya Sahbi ! invite: ${summary.account.referralCode}`)
    : null;
  const qrTarget = inviteHref ?? waHref ?? code ?? "";
  const hasVerifiedWhatsApp = linkedIdentities.some((item) => item.provider === "whatsapp");

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="flex min-h-11 items-center gap-3">
          <span className="lab-display flex h-10 w-10 -rotate-3 items-center justify-center rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] text-lg font-black text-white shadow-[3px_3px_0_0_var(--fg)]">
            S
          </span>
          <span className="lab-display text-xl font-extrabold">Sahbi</span>
        </Link>
        {code ? (
          <div className="flex items-center gap-2">
            <span
              dir="ltr"
              className="rounded-full border-2 border-[var(--fg)] bg-[var(--card)] px-3 py-1.5 font-mono text-[10px] font-bold"
            >
              {maskSessionCode(code)}
            </span>
            <button
              type="button"
              onClick={signOut}
              className="text-[10px] font-black uppercase tracking-[0.14em] text-[var(--fg)]/50 underline underline-offset-4 hover:text-[var(--accent)]"
            >
              Changer
            </button>
          </div>
        ) : null}
      </header>

      {error ? (
        <p
          role="alert"
          className="mt-6 rounded-2xl border-[3px] border-[var(--accent)] bg-[var(--card)] p-4 text-sm font-bold text-[var(--accent)]"
        >
          {error}
        </p>
      ) : null}

      {!code ? (
        <section className="mt-12 max-w-xl">
          <h1 className="lab-display text-4xl font-extrabold sm:text-5xl">Ton compte.</h1>
          <p className="mt-3 text-base font-medium leading-relaxed text-[var(--fg)]/70">
            Ouvre WhatsApp : Sahbi t’envoie ton code CONNECT, puis reviens ici pour voir tes
            crédits et ton usage.
          </p>
          <div className="mt-8">
            <ConnectModal whatsappNumber={whatsappNumber} />
          </div>
          <details className="mt-6">
            <summary className="cursor-pointer text-xs font-black uppercase tracking-[0.12em] text-[var(--fg)]/50">
              J’ai déjà un code CONNECT
            </summary>
            <div className="mt-3">
              <SessionEntry variant="page" />
            </div>
          </details>
        </section>
      ) : (
        <>
          <div className="mt-10">
            <h1 className="lab-display text-4xl font-extrabold sm:text-5xl">Mon compte.</h1>
            <p className="mt-2 text-sm font-bold text-[var(--fg)]/60">
              120 crédits à l’ouverture · +25 par filleul vérifié (4 max) · +35 par identité liée
              (Pro)
            </p>
          </div>

          {summary ? (
            <>
              <div className="mt-8 grid gap-4 sm:grid-cols-3">
                <Card className="bg-[var(--accent-3)]">
                  <Eyebrow>Crédits</Eyebrow>
                  <p className="lab-display mt-2 text-5xl font-extrabold">
                    {amount.format(summary.account.credits)}
                  </p>
                </Card>
                <Card className="bg-[var(--card)]">
                  <Eyebrow>Tokens consommés</Eyebrow>
                  <p className="lab-display mt-2 text-4xl font-extrabold">
                    {amount.format(summary.account.tokensUsed)}
                  </p>
                </Card>
                <Card className="bg-[var(--card)]">
                  <Eyebrow>Échanges</Eyebrow>
                  <p className="lab-display mt-2 text-4xl font-extrabold">
                    {amount.format(summary.account.messages)}
                  </p>
                </Card>
              </div>

              <Card className="mt-6 bg-[var(--card)]">
                <h2 className="lab-display text-xl font-extrabold">Ma mémoire</h2>
                {memory?.linked ? (
                  <>
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">
                      <div>
                        <Eyebrow>Préférences</Eyebrow>
                        {memory.preferences.length > 0 ? (
                          <ul className="mt-2 space-y-1 text-xs">
                            {memory.preferences.map((item) => (
                              <li
                                key={item.key}
                                className="flex items-start justify-between gap-2"
                              >
                                <span
                                  dir="ltr"
                                  className="font-mono text-[10px] text-[var(--fg)]/50"
                                >
                                  {item.key}
                                </span>
                                <span className="text-right font-bold">{item.value}</span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-2 text-[10px] font-bold text-[var(--fg)]/40">
                            Aucune préférence enregistrée.
                          </p>
                        )}
                      </div>
                      <div>
                        <Eyebrow>Engagements ouverts</Eyebrow>
                        {memory.openCommitments.length > 0 ? (
                          <ul className="mt-2 space-y-1 text-xs">
                            {memory.openCommitments.map((item, index) => (
                              <li
                                key={`${item.title}-${index}`}
                                className="flex items-start justify-between gap-2"
                              >
                                <span className="font-bold">{item.title}</span>
                                <span className="shrink-0 text-[9px] uppercase text-[var(--fg)]/35">
                                  {item.status}
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-2 text-[10px] font-bold text-[var(--fg)]/40">
                            Rien en attente.
                          </p>
                        )}
                      </div>
                    </div>
                    <p className="mt-3 text-[10px] font-bold text-[var(--fg)]/40">
                      {memory.peopleCount} personne(s) suivie(s) dans ta mémoire Sahbi.
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
                    La mémoire s’active quand ton WhatsApp est vérifié avec Sahbi.
                  </p>
                )}
              </Card>

              <Card className="mt-6 bg-[var(--card)]">
                <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <Eyebrow>Ton code de session</Eyebrow>
                    <p
                      dir="ltr"
                      className="mt-2 break-all font-mono text-sm font-bold sm:text-base"
                    >
                      {code}
                    </p>
                    {shortRef ? (
                      <p className="mt-1 text-xs font-bold text-[var(--fg)]/60">
                        Ref WhatsApp :{" "}
                        <span dir="ltr" className="font-mono text-sm text-[var(--fg)]">
                          {shortRef}
                        </span>
                      </p>
                    ) : null}
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={copyCode}
                        className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--bg)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition hover:bg-[var(--card-2)]"
                      >
                        {copied ? "Copié ✓" : "Copier le code"}
                      </button>
                      {waHref ? (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
                        >
                          Envoyer sur WhatsApp →
                        </a>
                      ) : null}
                    </div>
                    <p className="mt-3 text-[10px] font-bold text-[var(--fg)]/45">
                      Garde ce code privé : il ouvre ton compte et ton solde.
                    </p>
                  </div>
                  {qrTarget ? (
                    <div className="shrink-0 self-center rounded-2xl border-[3px] border-[var(--fg)] bg-white p-2 shadow-[4px_4px_0_0_var(--fg)]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/qr?text=${encodeURIComponent(qrTarget)}`}
                        alt="QR code pour ouvrir WhatsApp avec ton code de session"
                        width={160}
                        height={160}
                        className="block h-40 w-40"
                      />
                    </div>
                  ) : null}
                </div>
              </Card>

              <div className="mt-6 grid gap-4 md:grid-cols-2">
                <Card className="bg-[var(--card)]">
                  <h2 className="lab-display text-xl font-extrabold">Inviter et gagner</h2>
                  <p className="mt-2 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
                    Partage ton lien : chaque personne qui ouvre un compte avec ton code te
                    rapporte +25 crédits après vérification de son WhatsApp, jusqu’à 4 amis.
                  </p>
                  <div className="mt-4 rounded-2xl border-2 border-dashed border-[var(--fg)]/30 p-3">
                    <Eyebrow>Ton code d’invitation</Eyebrow>
                    <p dir="ltr" className="mt-1 font-mono text-lg font-black">
                      {summary.account.referralCode}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={copyReferral}
                        className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--bg)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition hover:bg-[var(--card-2)]"
                      >
                        {referralCopied ? "Copié ✓" : "Copier le code"}
                      </button>
                      {inviteHref ? (
                        <a
                          href={inviteHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
                        >
                          Partager sur WhatsApp →
                        </a>
                      ) : null}
                    </div>

                    {referrals.length > 0 ? (
                      <div className="mt-3 border-t-2 border-dashed border-[var(--fg)]/15 pt-3">
                        <Eyebrow>Invitations</Eyebrow>
                        <ul className="mt-2 space-y-1">
                          {referrals.map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center justify-between gap-3 text-[10px] font-bold"
                            >
                              <span
                                className={
                                  item.status === "qualified"
                                    ? "text-[var(--accent)]"
                                    : "text-[var(--fg)]/45"
                                }
                              >
                                {item.status === "qualified"
                                  ? `+${item.amount} validés`
                                  : item.status === "capped"
                                    ? "plafond atteint"
                                    : `+${item.amount} en attente`}
                              </span>
                              <span className="text-[var(--fg)]/35">
                                {new Date(item.createdAt).toLocaleDateString("fr-FR")}
                              </span>
                            </li>
                          ))}
                        </ul>
                        {referrals.some((item) => item.status === "pending") ? (
                          <p className="mt-2 text-[9px] font-bold leading-relaxed text-[var(--fg)]/40">
                            +25 en attente : ton filleul doit vérifier son WhatsApp avec Sahbi.
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <div className="mt-5 border-t-2 border-dashed border-[var(--fg)]/15 pt-4">
                    <Eyebrow>Identités vérifiées</Eyebrow>
                    <p className="mt-2 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
                      Ton numéro WhatsApp est vérifié automatiquement quand tu écris à Sahbi.
                      La prime +35 est réservée aux plans Pro et Studio Pro.
                    </p>
                    {!hasVerifiedWhatsApp ? (
                      <div className="mt-3 rounded-2xl border-2 border-dashed border-[var(--fg)]/25 p-3">
                        <p className="text-[10px] font-bold text-[var(--fg)]/55">
                          En attente : ton WhatsApp n’est pas encore vérifié.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {waHref ? (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
                            >
                              Vérifier mon WhatsApp →
                            </a>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => void copyVerifyMessage(chatText)}
                            className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--bg)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition hover:bg-[var(--card-2)]"
                          >
                            {verifyCopied ? "Copié ✓" : "Copier le message"}
                          </button>
                        </div>
                        <p className="mt-2 text-[9px] font-bold leading-relaxed text-[var(--fg)]/40">
                          Envoie ce message à Sahbi sur WhatsApp : ton numéro sera lié. La prime
                          +35 est réservée aux plans Pro et Studio Pro.
                        </p>
                      </div>
                    ) : null}
                    {linkedIdentities.length > 0 ? (
                      <ul className="mt-3 space-y-1">
                        {linkedIdentities.map((item) => (
                          <li
                            key={`${item.provider}:${item.identifier}`}
                            dir="ltr"
                            className="flex items-center justify-between gap-3 rounded-xl border-2 border-[var(--fg)]/15 bg-[var(--bg)] px-3 py-2 font-mono text-[11px]"
                          >
                            <span className="truncate">{item.identifier}</span>
                            <span className="shrink-0 text-[9px] font-black uppercase tracking-[0.1em] text-[var(--fg)]/40">
                              {item.provider}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <p className="mt-2 text-[9px] font-bold leading-relaxed text-[var(--fg)]/40">
                      Gmail / GitHub / Telegram : bientôt disponible avec vérification par email.
                    </p>
                  </div>
                </Card>

                <Card className="bg-[var(--card)]">
                  <h2 className="lab-display text-xl font-extrabold">Comptes liés</h2>
                  <ul className="mt-3 space-y-2">
                    {summary.account.codes.map((item, index) => (
                      <li
                        key={item}
                        dir="ltr"
                        className="flex items-center justify-between gap-3 rounded-xl border-2 border-[var(--fg)]/15 bg-[var(--bg)] px-3 py-2 font-mono text-[11px]"
                      >
                        <span className="truncate">{maskSessionCode(item)}</span>
                        <span className="shrink-0 text-[9px] font-black uppercase tracking-[0.1em] text-[var(--fg)]/40">
                          {index === 0 ? "principal" : "lié"}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-[10px] font-bold text-[var(--fg)]/45">
                    Chaque code ouvre le même solde. Garde-les privés.
                  </p>
                  <div className="mt-4 border-t-2 border-dashed border-[var(--fg)]/15 pt-3">
                    <Eyebrow>WhatsApp lié</Eyebrow>
                    {identities.length > 0 ? (
                      <ul className="mt-2 space-y-1">
                        {identities.map((identity) => (
                          <li
                            key={`${identity.platform}:${identity.phone}`}
                            dir="ltr"
                            className="flex items-center justify-between gap-3 rounded-xl border-2 border-[var(--fg)]/15 bg-[var(--bg)] px-3 py-2 font-mono text-[11px]"
                          >
                            <span>{identity.phone}</span>
                            <span className="text-[9px] font-black uppercase tracking-[0.1em] text-[var(--fg)]/40">
                              {identity.platform}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-[10px] font-bold text-[var(--fg)]/45">
                        Aucun numéro lié. Envoie ton code CONNECT à Sahbi sur WhatsApp.
                      </p>
                    )}
                  </div>
                </Card>
              </div>

              <Card className="mt-6 bg-[var(--card)]">
                <h2 className="lab-display text-xl font-extrabold">Historique</h2>
                <ul className="mt-3 max-h-64 space-y-2 overflow-auto pr-1">
                  {summary.account.history.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-start justify-between gap-3 border-b border-[var(--fg)]/10 pb-2 text-xs"
                    >
                      <span className="text-[var(--fg)]/70">{item.label}</span>
                      <span
                        className={`shrink-0 font-bold ${
                          item.amount >= 0 ? "text-[var(--accent)]" : "text-[var(--fg)]/50"
                        }`}
                      >
                        {item.amount > 0 ? "+" : ""}
                        {item.amount}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            </>
          ) : (
            <p className="mt-8 text-sm font-bold text-[var(--fg)]/60">Chargement…</p>
          )}
        </>
      )}
    </div>
  );
}
