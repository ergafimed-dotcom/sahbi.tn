"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { ConnectModal } from "@/components/connect/ConnectModal";
import { SessionEntry } from "@/components/account/SessionEntry";
import { PurchaseButton } from "@/components/payments/PurchaseButton";
import { LangToggle } from "@/components/site/LangToggle";
import { buildSessionMessage } from "@/lib/connect";
import {
  maskSessionCode,
  type AccountMemorySummary,
  type AccountSummary,
  type LinkedAccountIdentity,
  type LinkedIdentity,
  type ReferralRewardView,
} from "@/lib/contracts/account";
import { PLAN_DEFINITIONS, type AccountPlan } from "@/lib/contracts/plans";
import { langDir, type SiteLang } from "@/lib/site-language";

const STORAGE_KEY = "sahbi-session";
const amount = new Intl.NumberFormat("fr-FR");

const TXT = {
  fr: {
    change: "Changer",
    title: "Ton compte.",
    intro:
      "Ouvre WhatsApp : Sahbi t’envoie ton code CONNECT, puis reviens ici pour voir tes crédits et ton usage.",
    alreadyCode: "J’ai déjà un code CONNECT",
    accountTitle: "Mon compte.",
    accountSub:
      "200 crédits à l’ouverture · +25 par filleul vérifié (4 max) · +35 par identité liée (Pro)",
    planEyebrow: "Ton plan",
    planFeatures: "Ce qui est activé",
    planCta: "Passer à un plan supérieur ou recharger",
    buyPlan: "Changer de plan",
    buyPack: "Recharger 100 crédits",
    firstMonth: "le 1er mois",
    monthly: "/ mois",
    freeNote: "200 crédits offerts + 4 invitations max = 300 crédits offerts au maximum.",
    credits: "Crédits",
    planLabel: "Plan",
    exchanges: "Échanges",
    sessionCode: "Ton code de session",
    refWhatsApp: "Ref WhatsApp :",
    copyCode: "Copier le code",
    copied: "Copié ✓",
    sendWhatsApp: "Envoyer sur WhatsApp",
    keepPrivate: "Garde ce code privé : il ouvre ton compte et ton solde.",
    qrAlt: "QR code pour ouvrir WhatsApp avec ton code de session",
    inviteTitle: "Inviter et gagner",
    inviteBlurb:
      "Partage ton lien : chaque personne qui ouvre un compte avec ton code te rapporte +25 crédits après vérification de son WhatsApp.",
    inviteLocked:
      "Les invitations et les +25 points s'activent après avoir lié ton numéro WhatsApp. Ton compte email garde ses 200 points : recharge ou passe à un plan supérieur quand tu veux.",
    inviteCode: "Ton code d’invitation",
    shareWhatsApp: "Partager sur WhatsApp",
    invitations: "Invitations",
    inviteCounter: "invitations utilisées",
    inviteUnlimited: "sans plafond avec ton plan payant",
    inviteMax: "4 invitations maximum en Free",
    inviterPage: "Créer mon QR d’invitation",
    qualified: "+{amount} validés",
    pending: "+{amount} en attente",
    capped: "plafond atteint",
    pendingNote: "+25 en attente : ton filleul doit vérifier son WhatsApp avec Sahbi.",
    verifiedIdentities: "Identités vérifiées",
    verifiedBlurb:
      "Ton numéro WhatsApp est vérifié automatiquement quand tu écris à Sahbi. La prime +35 est réservée aux plans Pro et Studio Pro.",
    whatsappPending: "En attente : ton WhatsApp n’est pas encore vérifié.",
    verifyWhatsApp: "Vérifier mon WhatsApp",
    copyMessage: "Copier le message",
    verifyNote:
      "Envoie ce message à Sahbi sur WhatsApp : ton numéro sera lié. La prime +35 est réservée aux plans Pro et Studio Pro.",
    soonIdentities: "Gmail / GitHub / Telegram : bientôt disponible avec vérification par email.",
    linkedAccounts: "Comptes liés",
    principal: "principal",
    linked: "lié",
    codesNote: "Chaque code ouvre le même solde. Garde-les privés.",
    whatsappLinked: "WhatsApp lié",
    noNumber: "Aucun numéro lié. Envoie ton code CONNECT à Sahbi sur WhatsApp.",
    memoryTitle: "Ma mémoire",
    preferences: "Préférences",
    noPreference: "Aucune préférence enregistrée.",
    openCommitments: "Engagements ouverts",
    nothingPending: "Rien en attente.",
    peopleTracked: "{count} personne(s) suivie(s) dans ta mémoire Sahbi.",
    memoryLocked: "La mémoire s’active quand ton WhatsApp est vérifié avec Sahbi.",
    historyTitle: "Historique",
    historyNote: "Les 8 derniers mouvements.",
    loading: "Chargement…",
    copyFailed: "Copie impossible sur cet appareil.",
    accountNotFound: "Compte introuvable.",
    connectionFailed: "Connexion impossible.",
    privacyTitle: "Mes données",
    privacyBlurb:
      "Supprime un rayon entier de tes données. La suppression est définitive et ne touche que ton compte.",
    deletePages: "Pages et sites publiés",
    deleteMemory: "Préférences et mémoire",
    deleteTasks: "Tâches et rappels",
    deleteIntegrations: "Applications liées",
    deleteProjects: "Projets web",
    confirmCategory: "Supprimer « {item} » ? C'est définitif.",
    cancel: "Annuler",
    deleting: "Suppression…",
    deletedCount: "Supprimé ({count}).",
    deleteFailed: "Suppression impossible. Réessaie.",
    dangerTitle: "Zone danger",
    dangerBlurb: "Action irréversible : le compte et tout ce qui s'y rattache disparaissent.",
    dangerWarning:
      "⚠️ Attention : ton compte et toutes tes données et historiques seront supprimés définitivement (pages, préférences, tâches, applications liées, projets, historique des conversations). Rien lié à toi ne sera conservé dans nos données.",
    dangerButton: "Supprimer mon compte définitivement",
    dangerConfirm: "Oui, tout supprimer",
    dangerCancel: "Non, garder mon compte",
  },
  ar: {
    change: "بدّل",
    title: "حسابك.",
    intro:
      "حل واتساب: Sahbi يبعثلك كود CONNECT، ومن بعد ارجع هنا تشوف نقاطك واستعمالك.",
    alreadyCode: "عندي كود CONNECT من قبل",
    accountTitle: "حسابك.",
    accountSub:
      "200 نقطة في البداية · +25 لكل صديق مفعّل (4 كحد أقصى) · +35 لكل هوية مربوطة (Pro)",
    planEyebrow: "باقتك",
    planFeatures: "شنوة مفعّل",
    planCta: "بدّل لباقة أعلى ولا اشحن نقاط",
    buyPlan: "بدّل الباقة",
    buyPack: "اشحن 100 نقطة",
    firstMonth: "الشهر الأول",
    monthly: "/ شهر",
    freeNote: "200 نقطة مجانية + 4 دعوات كحد أقصى = 300 نقطة مجانية كأقصى حد.",
    credits: "النقاط",
    planLabel: "الباقة",
    exchanges: "المحادثات",
    sessionCode: "كود الجلسة متاعك",
    refWhatsApp: "المرجع في واتساب:",
    copyCode: "انسخ الكود",
    copied: "تنسخ ✓",
    sendWhatsApp: "ابعث في واتساب",
    keepPrivate: "خلّي الكود هذا بينك وبين روحك: يفتح حسابك ورصيدك.",
    qrAlt: "رمز QR باش تحل واتساب بكود الجلسة",
    inviteTitle: "ادعُ صاحبك واربح",
    inviteBlurb:
      "شارك رابطك: كل واحد يفتح حساب بكودك يربحك +25 نقطة من بعد ما يثبّت واتسابو.",
    inviteLocked:
      "الدعوات و+25 نقطة يتفعّلوا بعد ما تربط رقم واتساب حقيقي. حساب البريد يحافظ على 200 نقطة: اشحن ولا رقّي الباقة وقت ما تحب.",
    inviteCode: "كود الدعوة متاعك",
    shareWhatsApp: "شارك في واتساب",
    invitations: "الدعوات",
    inviteCounter: "دعوة مستعملة",
    inviteUnlimited: "بلا حد مع الباقة المدفوعة",
    inviteMax: "4 دعوات كحد أقصى في Free",
    inviterPage: "اعمل رمز QR متاع الدعوة",
    qualified: "+{amount} تفعّلو",
    pending: "+{amount} في الانتظار",
    capped: "وصلت للحد",
    pendingNote: "+25 في الانتظار: صاحبك لازم يثبّت واتسابو مع Sahbi.",
    verifiedIdentities: "الهويات المثبّتة",
    verifiedBlurb:
      "رقم واتسابك يتثبّت وحدو كي تكتب لـ Sahbi. علاوة +35 للباقات Pro وStudio Pro فقط.",
    whatsappPending: "في الانتظار: واتسابك مازال ما تثبّتش.",
    verifyWhatsApp: "ثبّت واتسابي",
    copyMessage: "انسخ الرسالة",
    verifyNote:
      "ابعث الرسالة هاذي لـ Sahbi في واتساب: رقمك يتربط. علاوة +35 للباقات Pro وStudio Pro فقط.",
    soonIdentities: "Gmail / GitHub / Telegram: قريباً مع تثبيت بالبريد.",
    linkedAccounts: "الحسابات المربوطة",
    principal: "أساسي",
    linked: "مربوط",
    codesNote: "كل كود يفتح نفس الرصيد. خلّيهم بينك وبين روحك.",
    whatsappLinked: "واتساب المربوط",
    noNumber: "ما فمّاش رقم مربوط. ابعث كود CONNECT لـ Sahbi في واتساب.",
    memoryTitle: "ذاكرتي",
    preferences: "التفضيلات",
    noPreference: "ما فمّاش تفضيل محفوظ.",
    openCommitments: "المهام المفتوحة",
    nothingPending: "ما فمّاش حاجة في الانتظار.",
    peopleTracked: "{count} شخص متابع في ذاكرة Sahbi.",
    memoryLocked: "الذاكرة تتفعّل كي يتثبّت واتسابك مع Sahbi.",
    historyTitle: "آخر الحركات",
    historyNote: "آخر 8 حركات.",
    loading: "قاعدين نحمّلو…",
    copyFailed: "ما نجمناش ننسخو في الجهاز هذا.",
    accountNotFound: "ما لقيناش الحساب.",
    connectionFailed: "ما نجمناش نتصلو.",
    privacyTitle: "بياناتي",
    privacyBlurb:
      "تحب تحذف قسم كامل من بياناتك؟ الحذف نهائي وما يمسّ كان حسابك أنت.",
    deletePages: "الصفحات والمواقع المنشورة",
    deleteMemory: "التفضيلات والذاكرة",
    deleteTasks: "المهام والتذكيرات",
    deleteIntegrations: "التطبيقات المرتبطة",
    deleteProjects: "المشاريع البرمجية",
    confirmCategory: "تحذف « {item} »؟ الحذف نهائي.",
    cancel: "إلغاء",
    deleting: "جاري الحذف…",
    deletedCount: "تحذف ({count}).",
    deleteFailed: "ما نجمناش نحذفو. عاود.",
    dangerTitle: "منطقة الخطر",
    dangerBlurb: "عملية ما ترجعش: الحساب وكل ما مرتبط بيه يتنحّى.",
    dangerWarning:
      "⚠️ تحذير: سيتم حذف حسابك وجميع بياناتك وسجلاتك نهائياً (الصفحات، التفضيلات، المهام، التطبيقات المرتبطة، المشاريع، وسجل المحادثات)، ولن نحتفظ بأي شيء مرتبط بك في بياناتنا.",
    dangerButton: "احذف حسابي نهائياً",
    dangerConfirm: "نعم، احذف الكل",
    dangerCancel: "لا، خلي حسابي",
  },
} as const;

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

export function AccountDashboard({
  whatsappNumber,
  lang = "fr",
}: {
  whatsappNumber: string | null;
  lang?: SiteLang;
}) {
  const t = TXT[lang];
  const router = useRouter();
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
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(
    async (sessionCode: string): Promise<void> => {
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
          setError(payload.error ?? t.accountNotFound);
          setSummary(null);
          return;
        }
        setSummary(payload);
        setIdentities(payload.identities ?? []);
        setLinkedIdentities(payload.linkedIdentities ?? []);
        setReferrals(payload.referrals ?? []);
        setMemory(payload.memory ?? null);
      } catch {
        setError(t.connectionFailed);
      }
    },
    [t],
  );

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
      setError(t.copyFailed);
    }
  }

  async function copyVerifyMessage(text: string): Promise<void> {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setVerifyCopied(true);
      window.setTimeout(() => setVerifyCopied(false), 1600);
    } catch {
      setError(t.copyFailed);
    }
  }

  async function copyCode(): Promise<void> {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError(t.copyFailed);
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

  /** One category: the API re-resolves the owner from the code, never from us. */
  async function eraseData(category: string, label: string): Promise<void> {
    if (!code) return;
    if (!window.confirm(t.confirmCategory.replace("{item}", label))) return;
    setBusy(category);
    setNotice(null);
    setError(null);
    try {
      const response = await fetch("/api/account/erase", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, category }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        removed?: Record<string, number>;
      };
      if (!response.ok) {
        setError(payload.error ?? t.deleteFailed);
        return;
      }
      const count = Object.values(payload.removed ?? {}).reduce(
        (sum, value) => sum + (Number(value) || 0),
        0,
      );
      setNotice(t.deletedCount.replace("{count}", String(count)));
      await load(code);
    } catch {
      setError(t.connectionFailed);
    } finally {
      setBusy(null);
    }
  }

  /** Danger Zone: erase the account, drop the stored session, leave. */
  async function deleteAccount(): Promise<void> {
    if (!code) return;
    setBusy("account");
    setError(null);
    try {
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, confirm: "DELETE" }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? t.deleteFailed);
        return;
      }
      signOut();
      setConfirmDelete(false);
      router.push("/");
    } catch {
      setError(t.connectionFailed);
    } finally {
      setBusy(null);
    }
  }

  if (!ready) return <div className="min-h-dvh" />;

  const shortRef = code ? (summary?.account.refs?.[code] ?? null) : null;
  const chatText = code ? buildSessionMessage({ shortRef, code }) : "";
  const waHref = whatsappLink(whatsappNumber, chatText);
  const inviteHref = summary
    ? whatsappLink(whatsappNumber, `Ahla ya Sahbi ! invite: ${summary.account.referralCode}`)
    : null;
  const hasVerifiedWhatsApp = linkedIdentities.some((item) => item.provider === "whatsapp");
  // The invitation QR only exists for an account that can actually host
  // children; otherwise the QR stays the WhatsApp activation link.
  const qrTarget = (hasVerifiedWhatsApp ? inviteHref : null) ?? waHref ?? code ?? "";

  const plan: AccountPlan = summary?.account.plan ?? "free";
  const planDef = PLAN_DEFINITIONS[plan] ?? PLAN_DEFINITIONS.free;
  const inviteUsed = referrals.filter((item) => item.status !== "capped").length;
  const inviteCount = plan === "free" ? Math.min(inviteUsed, 4) : inviteUsed;
  const invitePct =
    plan === "free" ? Math.min(100, Math.round((inviteCount / 4) * 100)) : 100;
  const dateLocale = lang === "ar" ? "ar-TN" : "fr-FR";

  return (
    <div
      dir={langDir(lang)}
      lang={lang === "ar" ? "ar" : undefined}
      className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8"
    >
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="flex min-h-11 items-center gap-3">
          <span className="lab-display flex h-10 w-10 -rotate-3 items-center justify-center rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] text-lg font-black text-white shadow-[3px_3px_0_0_var(--fg)]">
            S
          </span>
          <span className="lab-display text-xl font-extrabold">Sahbi</span>
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <LangToggle basePath="/compte" lang={lang} />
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
                {t.change}
              </button>
            </div>
          ) : null}
        </div>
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
          <h1 className="lab-display text-4xl font-extrabold sm:text-5xl">{t.title}</h1>
          <p className="mt-3 text-base font-medium leading-relaxed text-[var(--fg)]/70">
            {t.intro}
          </p>
          <div className="mt-8">
            <ConnectModal whatsappNumber={whatsappNumber} lang={lang} />
          </div>
          <details className="mt-6">
            <summary className="cursor-pointer text-xs font-black uppercase tracking-[0.12em] text-[var(--fg)]/50">
              {t.alreadyCode}
            </summary>
            <div className="mt-3">
              <SessionEntry variant="page" lang={lang} />
            </div>
          </details>
        </section>
      ) : (
        <>
          <div className="mt-10">
            <h1 className="lab-display text-4xl font-extrabold sm:text-5xl">{t.accountTitle}</h1>
            <p className="mt-2 text-sm font-bold text-[var(--fg)]/60">{t.accountSub}</p>
          </div>

          {summary ? (
            <>
              {/* Plan + what it unlocks */}
              <Card className="mt-8 bg-[var(--card)]">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <Eyebrow>{t.planEyebrow}</Eyebrow>
                    <p className="lab-display mt-1 text-3xl font-extrabold">{planDef.name}</p>
                    <p className="mt-1 text-xs font-bold text-[var(--fg)]/55">
                      {planDef.tagline[lang]}
                    </p>
                    {planDef.price ? (
                      <p className="mt-2 text-xs font-black">
                        {planDef.price.firstMonthTnd} TND {t.firstMonth} ·{" "}
                        {planDef.price.monthlyTnd} TND {t.monthly}
                      </p>
                    ) : (
                      <p className="mt-2 text-xs font-bold text-[var(--fg)]/50">{t.freeNote}</p>
                    )}
                  </div>
                  <Link
                    href="/tarifs"
                    className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-5 py-2.5 text-[10px] font-black uppercase tracking-[0.12em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
                  >
                    {t.planCta} →
                  </Link>
                </div>
                <p className="mt-5 text-[10px] font-black uppercase tracking-[0.18em] text-[var(--fg)]/45">
                  {t.planFeatures}
                </p>
                <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                  {planDef.features[lang].map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-xs font-bold">
                      <span aria-hidden="true" className="text-[var(--accent)]">
                        ✓
                      </span>
                      {feature}
                    </li>
                  ))}
                </ul>
                <div className="mt-4 flex flex-wrap gap-2">
                  <PurchaseButton
                    item={{
                      kind: "plan",
                      plan: plan === "free" ? "pro" : "studio-pro",
                      period: "monthly",
                    }}
                    label={t.buyPlan}
                    code={code}
                    lang={lang}
                  />
                  <PurchaseButton
                    item={{ kind: "pack", packId: "plus" }}
                    label={t.buyPack}
                    code={code}
                    lang={lang}
                    variant="secondary"
                  />
                </div>
              </Card>

              <div className="mt-6 grid gap-4 sm:grid-cols-3">
                <Card className="bg-[var(--accent-3)]">
                  <Eyebrow>{t.credits}</Eyebrow>
                  <p className="lab-display mt-2 text-5xl font-extrabold">
                    {amount.format(summary.account.credits)}
                  </p>
                </Card>
                <Card className="bg-[var(--card)]">
                  <Eyebrow>{t.planLabel}</Eyebrow>
                  <p className="lab-display mt-2 text-4xl font-extrabold">{planDef.name}</p>
                </Card>
                <Card className="bg-[var(--card)]">
                  <Eyebrow>{t.exchanges}</Eyebrow>
                  <p className="lab-display mt-2 text-4xl font-extrabold">
                    {amount.format(summary.account.messages)}
                  </p>
                </Card>
              </div>

              <Card className="mt-6 bg-[var(--card)]">
                <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <Eyebrow>{t.sessionCode}</Eyebrow>
                    <p
                      dir="ltr"
                      className="mt-2 break-all font-mono text-sm font-bold sm:text-base"
                    >
                      {code}
                    </p>
                    {shortRef ? (
                      <p className="mt-1 text-xs font-bold text-[var(--fg)]/60">
                        {t.refWhatsApp}{" "}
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
                        {copied ? t.copied : t.copyCode}
                      </button>
                      {waHref ? (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
                        >
                          {t.sendWhatsApp} →
                        </a>
                      ) : null}
                    </div>
                    <p className="mt-3 text-[10px] font-bold text-[var(--fg)]/45">
                      {t.keepPrivate}
                    </p>
                  </div>
                  {qrTarget ? (
                    <div className="shrink-0 self-center rounded-2xl border-[3px] border-[var(--fg)] bg-white p-2 shadow-[4px_4px_0_0_var(--fg)]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/qr?text=${encodeURIComponent(qrTarget)}`}
                        alt={t.qrAlt}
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
                  <h2 className="lab-display text-xl font-extrabold">{t.inviteTitle}</h2>
                  <p className="mt-2 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
                    {t.inviteBlurb}
                  </p>

                  {hasVerifiedWhatsApp ? (
                  <>
                  <div className="mt-4">
                    <div className="flex items-end justify-between gap-3">
                      <p className="text-2xl font-black">
                        {plan === "free" ? `${inviteCount} / 4` : inviteCount}
                      </p>
                      <p className="text-[9px] font-black uppercase tracking-[0.1em] text-[var(--fg)]/40">
                        {t.inviteCounter}
                      </p>
                    </div>
                    {plan === "free" ? (
                      <>
                        <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--fg)]/10">
                          <div
                            className="h-full rounded-full bg-[var(--accent)]"
                            style={{ width: `${invitePct}%` }}
                          />
                        </div>
                        <p className="mt-1 text-[9px] font-bold text-[var(--fg)]/40">
                          {t.inviteMax}
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-[9px] font-bold text-[var(--fg)]/40">
                        {t.inviteUnlimited}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 rounded-2xl border-2 border-dashed border-[var(--fg)]/30 p-3">
                    <Eyebrow>{t.inviteCode}</Eyebrow>
                    <p dir="ltr" className="mt-1 font-mono text-lg font-black">
                      {summary.account.referralCode}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={copyReferral}
                        className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--bg)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition hover:bg-[var(--card-2)]"
                      >
                        {referralCopied ? t.copied : t.copyCode}
                      </button>
                      {inviteHref ? (
                        <a
                          href={inviteHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
                        >
                          {t.shareWhatsApp} →
                        </a>
                      ) : null}
                      <Link
                        href="/inviter"
                        className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--card-2)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition hover:bg-[var(--bg)]"
                      >
                        {t.inviterPage} →
                      </Link>
                    </div>

                    {referrals.length > 0 ? (
                      <div className="mt-3 border-t-2 border-dashed border-[var(--fg)]/15 pt-3">
                        <Eyebrow>{t.invitations}</Eyebrow>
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
                                  ? t.qualified.replace("{amount}", String(item.amount))
                                  : item.status === "capped"
                                    ? t.capped
                                    : t.pending.replace("{amount}", String(item.amount))}
                              </span>
                              <span className="text-[var(--fg)]/35">
                                {new Date(item.createdAt).toLocaleDateString(dateLocale)}
                              </span>
                            </li>
                          ))}
                        </ul>
                        {referrals.some((item) => item.status === "pending") ? (
                          <p className="mt-2 text-[9px] font-bold leading-relaxed text-[var(--fg)]/40">
                            {t.pendingNote}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  </>
                  ) : (
                    <p className="mt-4 rounded-2xl border-2 border-dashed border-[var(--fg)]/25 p-3 text-[10px] font-bold leading-relaxed text-[var(--fg)]/60">
                      {t.inviteLocked}
                    </p>
                  )}

                  <div className="mt-5 border-t-2 border-dashed border-[var(--fg)]/15 pt-4">
                    <Eyebrow>{t.verifiedIdentities}</Eyebrow>
                    <p className="mt-2 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
                      {t.verifiedBlurb}
                    </p>
                    {!hasVerifiedWhatsApp ? (
                      <div className="mt-3 rounded-2xl border-2 border-dashed border-[var(--fg)]/25 p-3">
                        <p className="text-[10px] font-bold text-[var(--fg)]/55">
                          {t.whatsappPending}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {waHref ? (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--accent)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white shadow-[3px_3px_0_0_var(--fg)] transition hover:translate-x-0.5 hover:translate-y-0.5 hover:shadow-none"
                            >
                              {t.verifyWhatsApp} →
                            </a>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => void copyVerifyMessage(chatText)}
                            className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--bg)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition hover:bg-[var(--card-2)]"
                          >
                            {verifyCopied ? t.copied : t.copyMessage}
                          </button>
                        </div>
                        <p className="mt-2 text-[9px] font-bold leading-relaxed text-[var(--fg)]/40">
                          {t.verifyNote}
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
                      {t.soonIdentities}
                    </p>
                  </div>
                </Card>

                <Card className="bg-[var(--card)]">
                  <h2 className="lab-display text-xl font-extrabold">{t.linkedAccounts}</h2>
                  <ul className="mt-3 space-y-2">
                    {summary.account.codes.map((item, index) => (
                      <li
                        key={item}
                        dir="ltr"
                        className="flex items-center justify-between gap-3 rounded-xl border-2 border-[var(--fg)]/15 bg-[var(--bg)] px-3 py-2 font-mono text-[11px]"
                      >
                        <span className="truncate">{maskSessionCode(item)}</span>
                        <span className="shrink-0 text-[9px] font-black uppercase tracking-[0.1em] text-[var(--fg)]/40">
                          {index === 0 ? t.principal : t.linked}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-[10px] font-bold text-[var(--fg)]/45">{t.codesNote}</p>
                  <div className="mt-4 border-t-2 border-dashed border-[var(--fg)]/15 pt-3">
                    <Eyebrow>{t.whatsappLinked}</Eyebrow>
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
                        {t.noNumber}
                      </p>
                    )}
                  </div>
                </Card>
              </div>

              <Card className="mt-6 bg-[var(--card)]">
                <h2 className="lab-display text-xl font-extrabold">{t.memoryTitle}</h2>
                {memory?.linked ? (
                  <>
                    <div className="mt-3 grid gap-4 sm:grid-cols-2">
                      <div>
                        <Eyebrow>{t.preferences}</Eyebrow>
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
                                <span className="text-end font-bold">{item.value}</span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="mt-2 text-[10px] font-bold text-[var(--fg)]/40">
                            {t.noPreference}
                          </p>
                        )}
                      </div>
                      <div>
                        <Eyebrow>{t.openCommitments}</Eyebrow>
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
                            {t.nothingPending}
                          </p>
                        )}
                      </div>
                    </div>
                    <p className="mt-3 text-[10px] font-bold text-[var(--fg)]/40">
                      {t.peopleTracked.replace("{count}", String(memory.peopleCount))}
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
                    {t.memoryLocked}
                  </p>
                )}
              </Card>

              <Card className="mt-6 bg-[var(--card)]">
                <h2 className="lab-display text-xl font-extrabold">{t.privacyTitle}</h2>
                <p className="mt-2 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
                  {t.privacyBlurb}
                </p>
                {notice ? (
                  <p className="mt-3 text-xs font-black text-[var(--accent)]">{notice}</p>
                ) : null}
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      ["pages", t.deletePages],
                      ["memory", t.deleteMemory],
                      ["tasks", t.deleteTasks],
                      ["integrations", t.deleteIntegrations],
                      ["projects", t.deleteProjects],
                    ] as Array<[string, string]>
                  ).map(([category, label]) => (
                    <button
                      key={category}
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void eraseData(category, label)}
                      className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--bg)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] transition hover:bg-[var(--card-2)] disabled:opacity-40"
                    >
                      {busy === category ? t.deleting : label}
                    </button>
                  ))}
                </div>
              </Card>

              <Card className="mt-6 border-[3px] border-[var(--accent)] bg-[var(--card)]">
                <h2 className="lab-display text-xl font-extrabold text-[var(--accent)]">
                  {t.dangerTitle}
                </h2>
                <p className="mt-2 text-[10px] font-bold leading-relaxed text-[var(--fg)]/45">
                  {t.dangerBlurb}
                </p>
                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="mt-4 rounded-full border-[3px] border-[var(--accent)] bg-[var(--accent)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white"
                  >
                    {t.dangerButton}
                  </button>
                ) : (
                  <div className="mt-4 rounded-2xl border-[3px] border-[var(--accent)] bg-[var(--bg)] p-4">
                    <p className="text-xs font-bold leading-relaxed">{t.dangerWarning}</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void deleteAccount()}
                        className="rounded-full border-[3px] border-[var(--accent)] bg-[var(--accent)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] text-white disabled:opacity-40"
                      >
                        {busy === "account" ? t.deleting : t.dangerConfirm}
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => setConfirmDelete(false)}
                        className="rounded-full border-[3px] border-[var(--fg)] bg-[var(--bg)] px-4 py-2 text-[10px] font-black uppercase tracking-[0.12em] disabled:opacity-40"
                      >
                        {t.dangerCancel}
                      </button>
                    </div>
                  </div>
                )}
              </Card>

              <Card className="mt-6 bg-[var(--card)]">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="lab-display text-xl font-extrabold">{t.historyTitle}</h2>
                  <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-[var(--fg)]/35">
                    {t.historyNote}
                  </span>
                </div>
                <ul className="mt-3 max-h-64 space-y-2 overflow-auto pe-1">
                  {summary.account.history.slice(0, 8).map((item) => (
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
            <p className="mt-8 text-sm font-bold text-[var(--fg)]/60">{t.loading}</p>
          )}
        </>
      )}
    </div>
  );
}
