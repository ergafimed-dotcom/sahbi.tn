/**
 * Public Meta WhatsApp Cloud API webhook.
 * Inbound text -> single brain (Gemini + tools) -> answer -> Meta Graph API.
 *
 * Configure the callback URL in Meta:
 *   https://sahbi.tn/api/whatsapp/webhook
 * with WHATSAPP_VERIFY_TOKEN, and subscribe to the "messages" field.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

import { waitUntil } from "@vercel/functions";

import { createTaskWithReminder } from "@/jobs/tasks";
import { PUBLIC_ENV, SERVER_ENV } from "@/lib/contracts/env";
import { GEMINI_MODELS } from "@/lib/contracts/gemini";
import { getServerEnv } from "@/lib/env/server";
import { getSupabaseAdmin } from "@/lib/supabase/client";
import { analyzeDocument, generateContentTurn, transcribeAudio } from "@/lib/gemini/client";
import { generateImage } from "@/lib/images/client";
import { connectAppToolkit, executeAppTool, searchAppTools } from "@/lib/composio/sessions";
import { extractComposioApproval } from "@/lib/composio/approval";
import { appActionResultFailed, summarizeAppResult } from "@/lib/composio/result";
import { activePromo, isPromoInfoRequest, promoFieldsFromCopy, promoFooter, promoInfoReply, PROMO_LAST_SHOWN_PREF_KEY, shouldShowPromo } from "@/lib/promo/promo";
import {
  INTEGRATION_LABELS,
  INTEGRATION_PROVIDERS,
  INTEGRATION_SERVICES,
  integrationLabel,
  isBareConfirmation,
  listLinkedIntegrations,
  mentionsLinking,
  parseIntegrationRequest,
  recordVerifiedIntegration,
  TOOLKIT_BY_PROVIDER,
} from "@/lib/composio/integrations";
import {
  clearPendingIntegration,
  loadPendingIntegration,
  savePendingIntegration,
} from "@/lib/composio/pending";
import { getAccountStore } from "@/lib/accounts";
import { formatUnifiedCode } from "@/lib/site-chat";
import { botCopy, botConfigNumber, botPersona, getBotConfig } from "@/lib/config/bot-config";
import {
  canReplyAtZeroCredits,
  canUseFeature,
  canUseTool,
  FEATURE_LABELS,
  featureForTool,
  fillTemplate,
  type PlanFeature,
} from "@/lib/plans/policy";
import {
  DEFAULT_WHATSAPP_NUMBER,
  PLAN_DEFINITIONS,
  IMAGE_CREDIT_COSTS,
  type AccountPlan,
} from "@/lib/contracts/plans";
import { createSupabaseApprovalService, createSupabaseMemoryService } from "@/memory";
import { CONTEXT_MESSAGE_LIMIT, buildTurnContext } from "@/lib/context/builder";
import { VOICE_REPLY_LIMITS } from "@/lib/contracts/voice";
import { parseVoiceReplyIntent } from "@/lib/voice/intent";
import { speechSynthesizersFromEnv } from "@/lib/voice/providers";
import { synthesizeVoiceReply } from "@/lib/voice/reply";
import { createSupabaseVoiceBudgetStore } from "@/lib/voice/store";
import {
  createSupabaseContextStore,
  eraseMessagesMentioning,
} from "@/lib/context/supabase-store";
import { isExplicitConfirmation } from "@/lib/approvals/confirmation";
import { ACTION_KINDS, recordAction } from "@/lib/actions/ledger";
import { callTool } from "@/mcp/tools";
import { runBrainTurn } from "@/brain";
import { brainToolDeclarations, executeBrainTool } from "@/brain/tools";
import {
  buildTelegramDeepLink,
  createSupabaseTelegramLinkCodeStore,
  parseTelegramLinkRequest,
  TELEGRAM_LINK_CODE_TTL_MINUTES,
  telegramLinkInstructionsText,
} from "@/telegram/link-codes";
import {
  IMAGE_FAILURE_REPLIES,
  PUBLISH_FAILURE_REPLIES,
  pickVariant,
} from "@/lib/reply-variants";
import {
  aiTargets,
  describeAttempts,
  generateTextWithFallback,
  runWithFallback,
  type AiAttempt,
} from "@/lib/ai/router";
import { buildBrainPrompt } from "@/whatsapp/brain-turn";
import { PAGE_GENERATION_TIMEOUT_MS } from "@/whatsapp/budgets";
import {
  clearPendingReminder,
  loadPendingReminder,
  savePendingReminder,
} from "@/whatsapp/pending-reminders";
import {
  cancelDeletion,
  confirmAccountDeletion,
  deletionConfirmedCard,
  deletionOfferCard,
  eraseMessageHistory,
  getActiveAccountDeletion,
  requestAccountDeletion,
} from "@/lib/privacy/deletion";
import { buildDashboardHtml } from "@/lib/pages/dashboard";
import { gatherDashboardData } from "@/lib/pages/dashboard-data";
import { normalizeGeneratedHtml, pageTitle } from "@/lib/pages/html";
import { publishConnectPage } from "@/lib/pages/connect-publish";
import { buildAnswerPageHtml, needsExternalPage } from "@/lib/pages/answer";
import { realLogoDataUri } from "@/lib/pages/assets";
import {
  dashboardSlug,
  myPagesBaseUrl,
  publicPagesBaseUrl,
  publishPage,
} from "@/lib/pages/publisher";
import { latestEditablePage, trackPage } from "@/lib/pages/store";
import { logger } from "@/lib/logger";
import { normalizePhone } from "@/lib/phone";
import {
  cancelAllRecurringTasks,
  cancelFollowUpJobs,
  createRecurringTask,
  describeRecurrence,
  listRecurringTasks,
  scheduleFollowUp,
} from "@/jobs";
import { activeCompass, captureTurnSignals } from "@/lib/learning";
import { withConstitution } from "@/lib/prompt/constitution";
import { stripLeakedToolTraces, TOOL_TRACE_FALLBACK } from "@/lib/text/tool-trace";

import {
  createSupabaseIdentityLookup,
  createSupabaseInboundStore,
  DEFAULT_REMINDER_TITLE,
  downloadMetaMedia,
  formatReminderTime,
  friendshipDuration,
  handleMetaVerification,
  handleMetaWebhook,
  markMetaMessageRead,
  missingClockHint,
  parseImageEditRequest,
  parseImageRequest,
  parseMemoryCommand,
  parsePageEditRequest,
  parseRecurrenceRequest,
  parseReminderRequest,
  wantsWakeAlarm,
  parseWebRequest,
  fitsSingleMetaMessage,
  sendMetaDocument,
  sendMetaImage,
  sendMetaReaction,
  sendMetaText,
  sendMetaTypingIndicator,
  sendMetaVoice,
  uploadMetaMedia,
  wantsHighResolution,
} from "@/whatsapp";
import { createOutgoingTextSender } from "@/whatsapp/outgoing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The brain can take tens of seconds; keep the background work alive. */
export const maxDuration = 60;

function config() {
  const env = getServerEnv();
  return {
    verifyToken: env[SERVER_ENV.whatsappVerifyToken],
    appSecret: env[SERVER_ENV.whatsappAppSecret],
    accessToken: env[SERVER_ENV.whatsappAccessToken],
    phoneNumberId: env[SERVER_ENV.whatsappPhoneNumberId],
    apiVersion: env[SERVER_ENV.whatsappApiVersion],
    reactions: env[SERVER_ENV.sahbiReactions],
    whatsappNumber: process.env[PUBLIC_ENV.whatsappNumber] ?? "",
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const { verifyToken } = config();
    if (!verifyToken) return new Response("Server Misconfigured", { status: 503 });
    return handleMetaVerification(request, verifyToken);
  } catch (error) {
    logger.error("whatsapp.verify_env_unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
    return new Response("Server Misconfigured", { status: 503 });
  }
}

export async function POST(request: Request): Promise<Response> {
  let values: ReturnType<typeof config>;
  try {
    values = config();
  } catch (error) {
    logger.error("whatsapp.webhook_env_unavailable", {
      error: error instanceof Error ? error.message : String(error),
    });
    return new Response("Server Misconfigured", { status: 503 });
  }

  const {
    appSecret,
    accessToken,
    phoneNumberId,
    apiVersion,
    reactions,
    whatsappNumber,
  } = values;

  // Links published during this request: never HEAD-checked right after the
  // KV write (eventual consistency would fake a 404 on a brand-new page).
  const freshPageLinks = new Set<string>();

  if (!appSecret || !accessToken || !phoneNumberId) {
    return new Response("Server Misconfigured", { status: 503 });
  }

  const meta = { accessToken, phoneNumberId, apiVersion };

  // Long texts and code never travel through WhatsApp as text: they are
  // published on the user's own page and only the link is sent.
  const publishTextPage = async (phone: string, content: string): Promise<string> => {
    const memory = createSupabaseMemoryService();
    const user = await memory.accounts.getOrCreateByPhone(phone);
    const { data: ident } = await getSupabaseAdmin()
      .from("account_identities")
      .select("primary_code")
      .eq("phone", phone)
      .maybeSingle();
    const accountCode = (ident as { primary_code?: string } | null)?.primary_code ?? user.id;
    const published = await publishPage({
      html: buildAnswerPageHtml({
        answer: content,
        logoDataUri: await realLogoDataUri(),
      }),
      kind: "page",
      accountCode,
      baseUrl: myPagesBaseUrl(),
      fallbackBaseUrl: publicPagesBaseUrl(),
    });
    await trackPage({
      userId: user.id,
      slug: published.slug,
      kind: "page",
      title: "Sahbi answer",
      url: published.url,
    });
    await recordAction({
      userId: user.id,
      kind: ACTION_KINDS.page,
      summary: `نشرت صفحة جواب طويلة: ${published.url}`,
      tool: "publishTextPage",
      result: { url: published.url, slug: published.slug },
    });
    freshPageLinks.add(published.url);
    return published.url;
  };

  /** Plan and balance of the account behind a WhatsApp number (null = unknown). */
  const accountContext = async (
    phone: string,
  ): Promise<{ code: string; plan: AccountPlan; credits: number } | null> => {
    try {
      const { data: ident } = await getSupabaseAdmin()
        .from("account_identities")
        .select("primary_code")
        .eq("phone", phone)
        .maybeSingle();
      const code = (ident as { primary_code?: string } | null)?.primary_code;
      if (!code) return null;
      const summary = await (await getAccountStore()).get(code);
      if (!summary) return null;
      return {
        code,
        plan: summary.account.plan ?? "free",
        credits: summary.account.credits,
      };
    } catch {
      return null;
    }
  };

  /** Darja message for a paid-only feature, from bot_config copy. */
  const lockedText = async (feature: PlanFeature): Promise<string> => {
    const copy = botCopy(await getBotConfig());
    return [
      copy.featureLocked,
      `${FEATURE_LABELS[feature].ar} متاع الباقات المدفوعة (Pro / Studio Pro).`,
      copy.upsell,
    ]
      .filter(Boolean)
      .join("\n");
  };

  const outOfCreditsText = async (): Promise<string> =>
    botCopy(await getBotConfig()).outOfCredits ?? "";

  return handleMetaWebhook(request, {
    verifyToken: values.verifyToken ?? "",
    appSecret,
    inbound: createSupabaseInboundStore(),
    identity: createSupabaseIdentityLookup(),
    invites: {
      async resolve({ phone, code }) {
        const admin = getSupabaseAdmin();

        // WA.ME-REF is the short conversion ref (wa.me / QR), never an
        // activation code: answer with the WhatsApp link only. No identity
        // is linked, no session is opened, no tree slot is touched.
        if (/^WA\.ME-REF-/i.test(code.trim())) {
          const digits = (whatsappNumber || DEFAULT_WHATSAPP_NUMBER).replace(/\D/g, "");
          return [
            `📲 ${code.toUpperCase()} هو كود تحويل لواتساب (Ref WhatsApp)، موش كود تفعيل.`,
            `هاك رابط واتساب: https://wa.me/${digits}`,
            "باش تفعّل محادثتك مع حسابك، ابعثلي كود SAHBI-XXXXXX (تلقاه في www.sahbi.tn).",
          ].join("\n");
        }

        // Already linked: never mint or redeem a second identity for this
        // number, just recall its own invitation code.
        const { data: existing } = await admin
          .from("account_identities")
          .select("account_id")
          .eq("phone", phone)
          .maybeSingle();
        if (existing) {
          const { data: mine } = await admin
            .from("accounts")
            .select("referral_code")
            .eq("id", existing.account_id)
            .maybeSingle();
          const myInvite = formatUnifiedCode(mine?.referral_code) ?? mine?.referral_code;
          return `✅ رقمك مربوط من قبل بحساب Sahbi${myInvite ? `، وكود الدعوة متاعك: ${myInvite}` : ""}. ما تحتاجش كود جديد 😎`;
        }

        // SAHBI-XXXXXX is the father code (activation + invitation). A legacy
        // short ref may still arrive as SAHBI-<short body>: it links this
        // number to the account opened on the site. A legacy WA.ME-REF-8
        // alias is resolved by the database below, never here.
        const canonical = formatUnifiedCode(code) ?? code;
        if (/^SAHBI[-_\s]?[A-Z0-9]{6}$/i.test(code.trim())) {
          const bare = code.replace(/^SAHBI[-_\s]?/i, "").toUpperCase();
          const { data: fullCode } = await admin.rpc("resolve_short_code", { p_ref: bare });
          if (typeof fullCode === "string" && fullCode) {
            const { error: linkError } = await admin.rpc("link_whatsapp_to_account", {
              p_phone: phone,
              p_connect_code_or_ref: fullCode,
            });
            if (linkError) {
              return "Samahni, ma najjamch nkammeel tawwa. A3awed salla, walla zour www.sahbi.tn.";
            }
            const { data: linkedRow } = await admin
              .from("account_identities")
              .select("account_id")
              .eq("phone", phone)
              .maybeSingle();
            let invite = "";
            if (linkedRow?.account_id) {
              const { data: acc } = await admin
                .from("accounts")
                .select("referral_code")
                .eq("id", linkedRow.account_id)
                .maybeSingle();
              invite = formatUnifiedCode(acc?.referral_code) ?? acc?.referral_code ?? "";
            }
            return [
              `✅ تفعيل المحادثة تم ! رقمك توا مربوط بحسابك (${code.toUpperCase()}).`,
              invite
                ? `كود الدعوة متاعك للـ QR: ${invite} — ابعثو لصحابك باش يربحو نقاط.`
                : "",
              "عسلامة 😎 شنوة تحب نعاونك بيه اليوم؟",
            ]
              .filter(Boolean)
              .join("\n");
          }
        }

        // Hosting quota (invite_tree): once a code hosted its 4 children,
        // code_father_new is FALSE and it can never host again.
        const { data: treeRow } = await admin
          .from("invite_tree")
          .select("code_father_new")
          .eq("code", canonical)
          .maybeSingle();
        if ((treeRow as { code_father_new?: boolean } | null)?.code_father_new === false) {
          return "⚠️ Hatha el code kmel 7assito (4 abna) w ma ynajemch yestadhef abna jdod. Estakhej code jdid men www.sahbi.tn 😎";
        }

        // Website invitation-form code. Until its owner opens an account it
        // has no account_id: only the owner (same WhatsApp number as the
        // form) can activate it, which opens the account and links the row.
        const { data: requestRow } = await admin
          .from("invitation_requests")
          .select("account_id, whatsapp")
          .eq("invite_code", canonical)
          .maybeSingle();
        const request = requestRow as
          | { account_id?: string | null; whatsapp?: string | null }
          | null;
        if (request && !request.account_id) {
          const sender = normalizePhone(phone);
          const stored = normalizePhone(String(request.whatsapp ?? ""));
          if (!sender.ok || !stored.ok || sender.e164 !== stored.e164) {
            return "⚠️ Hatha el code mazel ma tfa3elch. Sahb el code lazmel yektebli men nafs raqm el WhatsApp elli ktebou fel site bech yfa3lou, w ba3d tnajem testamlou 😎";
          }
          const { error: claimError } = await admin.rpc("open_whatsapp_account", {
            p_phone: phone,
            p_referral: null,
          });
          if (claimError) {
            return "Samahni, ma najjamch nkammeel tawwa. A3awed salla, walla zour www.sahbi.tn.";
          }
          const { data: linked } = await admin
            .from("account_identities")
            .select("account_id")
            .eq("phone", phone)
            .maybeSingle();
          let myCode = canonical;
          if (linked?.account_id) {
            // 0034 unifies the account code with the invitation code.
            const { data: mine } = await admin
              .from("accounts")
              .select("referral_code")
              .eq("id", linked.account_id)
              .maybeSingle();
            if (mine?.referral_code) myCode = formatUnifiedCode(mine.referral_code) ?? mine.referral_code;
          }
          return `✅ Code ${canonical} tfa3el ! Ton compte Sahbi tawwa mabni. Ton code d'invit à toi : ${myCode}. Ab3athou l sahbek bech yestafed 😎`;
        }

        // Single source of truth for every code source: accounts.referral_code,
        // invit_codes, linked invitation_requests — same resolver as the
        // database functions (resolve_inviter, 0022/0033).
        let inviterId: string | null = null;
        const { data: resolved, error: resolveError } = await admin.rpc("resolve_inviter", {
          p_referral: canonical,
        });
        if (!resolveError) {
          inviterId = typeof resolved === "string" && resolved.length > 0 ? resolved : null;
        } else {
          // Fallback if the RPC is unavailable: same three sources in JS.
          const { data: byReferral } = await admin
            .from("accounts")
            .select("id")
            .eq("referral_code", canonical)
            .maybeSingle();
          if (byReferral) {
            inviterId = byReferral.id;
          } else {
            const { data: byInvit } = await admin
              .from("invit_codes")
              .select("account_id")
              .eq("code", canonical)
              .maybeSingle();
            inviterId = byInvit?.account_id ?? null;
          }
          if (inviterId === null) {
            const { data: byRequest } = await admin
              .from("invitation_requests")
              .select("account_id")
              .eq("invite_code", canonical)
              .not("account_id", "is", null)
              .maybeSingle();
            inviterId = byRequest?.account_id ?? null;
          }
        }
        if (inviterId === null) {
          return "❌ Hatha el code mouch sahih. Vérifie ton code SAHBI-XXXXXX, walla zour www.sahbi.tn bech ta5ou code jdida.";
        }

        const { data: summary, error } = await admin.rpc("open_whatsapp_account", {
          p_phone: phone,
          p_referral: canonical,
        });
        if (error || !summary) {
          return "Samahni, ma najjamch nkammeel tawwa. A3awed salla, walla zour www.sahbi.tn.";
        }

        // open_whatsapp_account returns a flat summary
        // ({ linked, phone, accountId, shortCode, credits }), not a
        // nested account object — read its real code from accounts.
        const flat = summary as unknown as { accountId?: string };
        const myAccountId = flat.accountId ?? null;
        if (myAccountId !== null && myAccountId === inviterId) {
          return "⚠️ Hatha codek enti ! Ab3athou l sahbek bech ywali sahbek 😎";
        }
        let myCode = canonical;
        if (myAccountId !== null) {
          const { data: mine } = await admin
            .from("accounts")
            .select("referral_code")
            .eq("id", myAccountId)
            .maybeSingle();
          if (mine?.referral_code) myCode = formatUnifiedCode(mine.referral_code) ?? mine.referral_code;
        }

        // --- Generate 4 invitation codes for the new account ---
        interface InvCode { code: string; status: string }
        let invitationCodes: InvCode[] = [];
        let codesStatus = "ready";
        try {
          const { data: genResult, error: genError } = await admin.rpc("generate_invitation_codes", {
            p_account_id: myAccountId,
          });
          if (genError) {
            logger.warn("whatsapp.invitation_codes_gen_failed", { error: genError.message });
          } else {
            invitationCodes = typeof genResult === "object" && genResult !== null ? (genResult.codes as InvCode[]) : [];
            codesStatus = genResult?.status ?? "ready";
          }
        } catch (e) {
          logger.warn("whatsapp.invitation_codes_gen_exception", { error: (e instanceof Error ? e.message : String(e)) });
        }
        // Ensure invitationCodes is always an array
        if (!invitationCodes) invitationCodes = [];

        // --- Get user name from profile or WhatsApp ---
        let userName = "";
        try {
          // Check if name already exists in Supabase memory/service
          const memory = createSupabaseMemoryService();
          const user = await memory.accounts.getOrCreateByPhone(phone);
          // Try to get stored name
          const storedPrefs = await memory.preferences.list(user.id);
          const storedName = storedPrefs.find((pref) => pref.key === "profile:name");
          if (storedName && storedName.value) {
            userName = storedName.value;
          } else {
            // Try to get name from WhatsApp profile (inbound payload)
            // The phone number should already be linked, check account_identities
            const { data: ident } = await admin
              .from("account_identities")
              .select("platform_user_id")
              .eq("phone", phone)
              .maybeSingle();
            // We'll also check if the user provided a name in a previous message
            // For now, we'll keep it empty and let the bot ask
            if (!userName) {
              // Store the fact we need to ask for name later
              // We'll use a simple approach: mark that we need to ask
              await admin
                .from("account_identities")
                .update({ platform_user_id: phone }) // just ensuring it's set
                .eq("phone", phone);
            }
          }
        } catch (e) {
          logger.warn("whatsapp.user_name_lookup_failed", { error: (e instanceof Error ? e.message : String(e)) });
        }

        // --- Build the new compact welcome message ---
        let welcomeMessage;
        // Use non-null assertion since invitationCodes is guaranteed to be an array after the guard check
        const codes = invitationCodes!.length > 0 ? invitationCodes!.filter((c: any) => c && c.code) : [];
        if (userName) {
          // Normalize the name (remove extra spaces, capitalize first letter)
          const normalizedName = userName.trim().replace(/\s+/g, " ").trim();
          welcomeMessage = `✅ Code accepté ! Marhba bik fi Sahbi.\nAslema ya ${normalizedName} ! 👋\n\nHédhom 4 codes d'invitation tab3athhom l's7abek w 3ayeltek :\n1. ${codes[0]?.code ?? "CODE_1"}\n2. ${codes[1]?.code ?? "CODE_2"}\n3. ${codes[2]?.code ?? "CODE_3"}\n4. ${codes[3]?.code ?? "CODE_4"}`;
        } else {
          welcomeMessage = `✅ Code accepté ! Marhba bik, ena esmi Sahbi wenti chno esmek ?👋\nHédhom 4 codes d'invitation tab3athhom l's7abek w a7bebek :\n1. ${codes[0]?.code ?? "CODE_1"}\n2. ${codes[1]?.code ?? "CODE_2"}\n3. ${codes[2]?.code ?? "CODE_3"}\n4. ${codes[3]?.code ?? "CODE_4"}`;
        }

        return welcomeMessage;
      },
    },
    quotedText: async (messageId) => {
      const admin = getSupabaseAdmin();
      const { data } = await admin
        .from("messages")
        .select("content")
        .eq("wa_message_id", messageId)
        .maybeSingle();
      return data?.content ?? null;
    },
    recordMessage: async ({ phone, waMessageId, role, content }) => {
      const memory = createSupabaseMemoryService();
      const user = await memory.accounts.getOrCreateByPhone(phone);
      const admin = getSupabaseAdmin();
      await admin
        .from("messages")
        .upsert(
          { user_id: user.id, wa_message_id: waMessageId, role, content, model: "sahbi-webhook" },
          { onConflict: "wa_message_id", ignoreDuplicates: true },
        );
      // Retention: keep the newest 30 active messages per user (the brain
      // reads 12, the rest is durable context and audit). Best-effort.
      try {
        const { data: stale } = await admin
          .from("messages")
          .select("id")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .range(30, 529);
        const ids = (stale ?? []).map((row) => row.id as string);
        // PostgREST puts `in` filters in the URL: delete in small chunks so a
        // long id list never turns into a silent 414 and keeps rows forever.
        for (let index = 0; index < ids.length; index += 50) {
          await admin
            .from("messages")
            .delete()
            .in("id", ids.slice(index, index + 50));
        }
      } catch {
        // Never block the reply on retention.
      }
    },
    newerInbound: async ({ messageId }) => {
      const admin = getSupabaseAdmin();
      const { data: current } = await admin
        .from("messages")
        .select("user_id,created_at")
        .eq("wa_message_id", messageId)
        .maybeSingle();
      if (!current) return false;
      const { data: newer } = await admin
        .from("messages")
        .select("id")
        .eq("user_id", current.user_id)
        .eq("role", "user")
        .gt("created_at", current.created_at)
        .limit(1);
      return (newer?.length ?? 0) > 0;
    },
    // Image requests: draw the picture and send it as a real WhatsApp
    // image. Null means "not an image request", so the text paths answer.
    imageReply: async ({ phone, text, image: sourceImage }) => {
      // An analysed file is text to read, never an image-generation request.
      if (text.startsWith("[file] ")) return null;
      // "اعمللي صفحة فيها صورة" is a page, not an image.
      if (!sourceImage && parseWebRequest(text)?.kind === "page") return null;
      // With an attached image, an edit command is img2img; a generate
      // command uses the image as reference (text + image together).
      const editIntent = sourceImage ? parseImageEditRequest(text) : null;
      const intent = editIntent ?? parseImageRequest(text);
      if (!intent) return null;
      const startedAt = Date.now();

      // Standard images are Free (1 credit); 2K HD is a paid perk (2 credits).
      const account = await accountContext(phone);
      const hd = wantsHighResolution(text);
      const imageCost = hd ? IMAGE_CREDIT_COSTS.hd : IMAGE_CREDIT_COSTS.standard;
      if (account) {
        if (account.credits < imageCost) {
          return { kind: "text", text: await outOfCreditsText() };
        }
        if (hd && !canUseFeature(account.plan, "image-hd")) {
          return { kind: "text", text: await lockedText("image-hd") };
        }
      }

      // Keep the conversation coherent: the inbound message is already in
      // `messages`, and the outbound reply is logged by the sender with its
      // Meta id. No local file, no duplicate row here.
      const remember = async (): Promise<void> => {};

      if (intent.kind === "needs_prompt") {
        const reply = sourceImage
          ? "شنوة تحب نبدّلها؟ وصّفلي التعديل اللي تحب عليه 😎"
          : "شنوة تحب نرسملك؟ وصفلي الصورة شوية 😎";
        await remember();
        return { kind: "text", text: reply };
      }

      // The image model understands precise English far better than a
      // one-line darja description: expand it first, keep the raw text when
      // that call fails. Kept short (8s) to protect response time.
      let prompt = intent.prompt;
      try {
        const expanded = await generateTextWithFallback("drafting", {
          systemPrompt: sourceImage
            ? "You write prompts for an image editor model. The user sends an image with an instruction in any language (often Tunisian Arabic). Reply with ONE clear English editing instruction describing exactly what to change, remove, add or restyle on the attached image while keeping the rest unchanged: subject, style, colors, lighting. If it is about Sahbi, its logo or its mascot, keep the fixed brand identity: a golden-yellow friendly robot with a dark screen face on a bright yellow circle, working on a laptop. Never answer the request yourself and never add explanations or quotes."
            : "You write prompts for an image generator. The user describes an image in any language (often Tunisian Arabic). Reply with ONE detailed English prompt that depicts exactly what they asked: subject, setting, style, colors, lighting, composition. If it is about Sahbi, its logo or its mascot, keep the fixed brand identity: a golden-yellow friendly robot with a dark screen face on a bright yellow circle, working on a laptop. Never answer the request yourself and never add explanations or quotes.",
          history: [],
          userMessage: intent.prompt,
          timeoutMs: 8_000,
        });
        const cleaned = expanded.text.replace(/\s+/g, " ").trim();
        if (cleaned.length > 0) prompt = cleaned.slice(0, 800);
      } catch {
        // Keep the raw description.
      }

      try {
        // Canva is connected per user through Composio (their own account,
        // executed by the agent tools). Never a shared/global token here:
        // WhatsApp image requests use the built-in generator only.
        const generated = await generateImage({
          prompt,
          quality: hd ? "hd" : "standard",
          timeoutMs: 35_000,
          ...(sourceImage ? { image: sourceImage } : {}),
        });
        // The image exists: charge its fixed cost, never block the send.
        if (account) {
          try {
            await (await getAccountStore()).charge(
              account.code,
              imageCost,
              hd ? "Image HD" : "Image standard",
            );
          } catch {
            // Billing must never lose the image.
          }
        }
        logger.info("whatsapp.image_generated", {
          mode: sourceImage ? "img2img" : "txt2img",
          quality: hd ? "hd" : "standard",
          durationMs: Date.now() - startedAt,
          bytes: generated.bytes.byteLength,
        });
        await remember();
        return {
          kind: "image",
          bytes: generated.bytes,
          mimeType: generated.mimeType,
          caption: hd ? "هاك الصورة HD 😎 (−2 نقاط)" : "هاك الصورة 😎 (−1 نقطة)",
        };
      } catch (error) {
        logger.warn("whatsapp.image_generation_failed", {
          mode: sourceImage ? "img2img" : "txt2img",
          quality: hd ? "hd" : "standard",
          durationMs: Date.now() - startedAt,
          error: error instanceof Error ? error.message : String(error),
        });
        const reply = pickVariant(IMAGE_FAILURE_REPLIES);
        await remember();
        return { kind: "text", text: reply };
      }
    },
    brainReply: async ({ phone, text, quotedText, messageId }) => {
      const admin = getSupabaseAdmin();
      // Plan + balance of this WhatsApp number, read once and reused by the
      // gates below (null when the account layer is unavailable).
      const account = await accountContext(phone);
      const botConfig = await getBotConfig();

      // Stored display name (saved when the person answered the name prompt).
      // A lookup failure must never block the reply.
      let userName = "";
      try {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);
        const prefs = await memory.preferences.list(user.id);
        userName = prefs.find((pref) => pref.key === "profile:name")?.value ?? "";
      } catch {
        userName = "";
      }

      // The database is the only memory: the inbound message was recorded by
      // the webhook core and the sender records the outbound one with its
      // Meta id. Nothing is written to local files anymore.
      const finish = async (
        reply: string,
        options?: { skipPromo?: boolean },
      ): Promise<string> => {
        const stripped = stripLeakedToolTraces(reply);
        let out = stripped.length > 0 ? stripped : TOOL_TRACE_FALLBACK;
        // One Service message per answer: long OR un-splittable replies become
        // one page link instead of several Meta text messages.
        if (needsExternalPage(out) || !fitsSingleMetaMessage(out)) {
          const startedAt = Date.now();
          try {
            out = `✅ هاك الصفحة كاملة:\n${await publishTextPage(phone, out)}`;
          } catch (error) {
            logger.warn("whatsapp.long_answer_publish_failed", {
              tool: "publishTextPage",
              durationMs: Date.now() - startedAt,
              error: error instanceof Error ? error.message : String(error),
            });
            out = pickVariant(PUBLISH_FAILURE_REPLIES);
          }
        }
        // Announcement footer: appended deterministically at the END of this
        // reply, inside parentheses, at most once every 24 h per user. It is
        // never sent on its own and never blocks or breaks a reply.
        if (!options?.skipPromo && out.trim().length > 0) {
          try {
            const promo = activePromo(promoFieldsFromCopy(botCopy(botConfig)));
            if (promo) {
              const memory = createSupabaseMemoryService();
              const promoUser = await memory.accounts.getOrCreateByPhone(phone);
              const last = await memory.preferences
                .get(promoUser.id, PROMO_LAST_SHOWN_PREF_KEY)
                .catch(() => null);
              if (shouldShowPromo(last?.value)) {
                const stamped = await memory.preferences
                  .set(promoUser.id, PROMO_LAST_SHOWN_PREF_KEY, new Date().toISOString())
                  .then(() => true)
                  .catch(() => false);
                if (stamped) out = `${out.trimEnd()}\n\n${promoFooter(promo)}`;
              }
            }
          } catch {
            // Promo must never break the reply.
          }
        }
        return out;
      };

      const memoryCommand = parseMemoryCommand(text);

      // Deterministic, free and allowed at zero credits: issue a one-time
      // linking code so the same Sahbi account opens on Telegram without
      // sharing the phone number there.
      if (parseTelegramLinkRequest(text)) {
        try {
          const memory = createSupabaseMemoryService();
          const user = await memory.accounts.getOrCreateByPhone(phone);
          const issued = await createSupabaseTelegramLinkCodeStore().issue(user.id);
          let botUsername = "";
          try {
            botUsername =
              getServerEnv()[SERVER_ENV.telegramBotUsername] ??
              process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME ??
              "";
          } catch {
            botUsername = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME ?? "";
          }
          const deepLink = buildTelegramDeepLink(botUsername, issued.code);
          logger.info("whatsapp.telegram_link_code_issued", { user_id: user.id });
          return finish(
            telegramLinkInstructionsText({
              code: issued.code,
              deepLink,
              botUsername,
              minutes: TELEGRAM_LINK_CODE_TTL_MINUTES,
            }),
            { skipPromo: true },
          );
        } catch (error) {
          logger.warn("whatsapp.telegram_link_code_failed", {
            error: error instanceof Error ? error.message : String(error),
          });
          return finish(
            "سمحني يا صاحبي، ما نجحتش نولّد كود الربط توّة. عاود جرّب بعد شوية.",
            { skipPromo: true },
          );
        }
      }

      // The announcement invites the user to reply "1" for details. Answer
      // deterministically while the announcement is active, even at zero
      // credits, without appending the announcement footer a second time.
      if (isPromoInfoRequest(text)) {
        const promo = activePromo(promoFieldsFromCopy(botCopy(botConfig)));
        if (promo) return finish(promoInfoReply(promo), { skipPromo: true });
      }

      // Balance gate, FIRST: at zero credits every reply is blocked, including
      // the deterministic fast paths (friendship, reminders, memory...).
      // Account deletion is the only exception: no model call, and a right.
      if (account && account.credits < 1 && !canReplyAtZeroCredits(memoryCommand?.kind)) {
        return finish(await outOfCreditsText());
      }

      // File analysis already happened in the media pipeline (webhook):
      // answer it directly, no second model call, no accidental branch.
      if (text.startsWith("[file] ")) {
        const analysis = text.slice("[file] ".length).trim();
        return finish(analysis.length > 0 ? analysis : "ما لقيتش معلومات واضحة في الملف.");
      }

      // Deletion flows. Two distinct paths (whole account vs messages only)
      // and never a fake "done": the RPC must have run. Any failure is
      // answered honestly instead of falling through to the model.
      try {
      const activeDeletion = await getActiveAccountDeletion(admin, phone).catch(() => null);
      if (activeDeletion) {
        if (memoryCommand?.kind === "deletion_cancel") {
          const cancelled = await cancelDeletion({ admin, phone });
          return finish(
            cancelled
              ? "✅ تراجعت على طلب الحذف. حسابك وبياناتك ما زالو موجودين."
              : "ما فمّاش طلب حذف نلغيه.",
          );
        }
        const when = activeDeletion.execute_after
          ? String(activeDeletion.execute_after).slice(0, 10)
          : "";
        return finish(
          `الحساب في مرحلة الحذف النهائي${when ? ` (${when})` : ""}. المساعدة موقوفة. للتراجع اكتب: تراجع عن الحذف`,
        );
      }

      if (memoryCommand?.kind === "account_delete_request") {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);
        const { data: ident } = await admin
          .from("account_identities")
          .select("account_id")
          .eq("phone", phone)
          .maybeSingle();
        if (!ident) {
          return finish("ما لقيتش حساب Sahbi مربوط بالرقم هذا، ما فمّاش شنو نحذف.");
        }
        const request = await requestAccountDeletion({
          admin,
          userId: user.id,
          accountId: (ident as { account_id: string }).account_id,
          phone,
        });
        if (request.alreadyConfirmed) {
          return finish("عندك طلب حذف مؤكد. للتراجع: تراجع عن الحذف");
        }
        return finish(deletionOfferCard(request.code));
      }

      if (memoryCommand?.kind === "account_delete_confirm") {
        // A 6-digit message is a deletion code ONLY when a pending request
        // exists; otherwise it stays a normal message.
        const { data: pendingRow } = await admin
          .from("deletion_requests")
          .select("id")
          .eq("phone", phone)
          .eq("status", "pending")
          .limit(1)
          .maybeSingle();
        if (pendingRow) {
          const result = await confirmAccountDeletion({
            admin,
            phone,
            code: memoryCommand.code,
          });
          if (result.ok) {
            return finish(deletionConfirmedCard(result.executeAfter, memoryCommand.code));
          }
          if (result.reason === "wrong") {
            return finish(`الرمز غلط. يبقى عندك ${result.attemptsLeft ?? 0} محاولات.`);
          }
          if (result.reason === "expired") {
            return finish("الرمز انتهى. اكتب «احذف حسابي» باش تجيك بطاقة جديدة.");
          }
          if (result.reason === "locked") {
            return finish("برشا محاولات غالطة. اكتب «احذف حسابي» باش تجيك بطاقة جديدة.");
          }
          return finish("ما فمّاش طلب حذف مفتوح.");
        }
      }

      if (memoryCommand?.kind === "deletion_cancel") {
        const cancelled = await cancelDeletion({ admin, phone });
        return finish(
          cancelled ? "✅ تراجعت على طلب الحذف." : "ما فمّاش طلب حذف نلغيه.",
        );
      }

      if (memoryCommand?.kind === "messages_delete_request") {
        return finish(
          "باش نمسح سجل رسائلك وذاكرة المحادثة فقط، ويبقى حسابك ورصيدك ومهامك: اكتب بالضبط «احذف سجل رسائلي نهائي».",
        );
      }

      if (memoryCommand?.kind === "messages_delete_confirm") {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);
        const counts = await eraseMessageHistory({ admin, userId: user.id, phone });
        return finish(
          `✅ حذفت سجل رسائلك وذاكرة المحادثة (${counts.messages ?? 0} رسالة). حسابك ورصيدك ومهامك بقاو كما هم.`,
        );
      }

      if (memoryCommand?.kind === "unlink_apps_request") {
        return finish(
          "حذف التطبيقات المربوطة من المحادثة ما تدرجش توة. تنجم تفصلها من لوحة Composio. وإذا حذفت حسابك كاملاً، ننحّيو كل الحسابات المرتبطة بالرقم هذا من Composio آلياً قبل الحذف النهائي.",
        );
      }
      } catch (error) {
        logger.warn("whatsapp.deletion_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        return finish(
          "ما نجمتش ننفذ الحذف توة. ما تحذفش شي وما نقلّكش «تم». عاود بعد شوية ولا اتصل بالدعم ai@sahbi.tn.",
        );
      }

      // A reminder OFFERED after a document becomes a task only when the
      // user explicitly agrees. Never automatic.
      const reminderOffer = await loadPendingReminder(phone).catch(() => null);
      if (reminderOffer) {
        if (
          /^\s*(نعم\s*تذكير|زيدلي\s*تذكير|اعمللي\s*تذكير|rappel(\s*facture)?)\s*[.!]?\s*$/i.test(
            text,
          )
        ) {
          const created = await createTaskWithReminder({
            phone,
            title: reminderOffer.title,
            dueAt: reminderOffer.dueAt,
            source: "whatsapp:document",
          });
          await recordAction({
            userId: created.task.user_id,
            kind: ACTION_KINDS.task,
            summary: `أنشأت تذكير: ${reminderOffer.title}`,
            tool: "createTaskWithReminder",
            result: { taskId: created.task.id, dueAt: reminderOffer.dueAt },
          });
          await clearPendingReminder(phone).catch(() => {});
          return finish(
            `✅ باهي، باش نذكّرك: ${reminderOffer.title} — ${formatReminderTime(new Date(reminderOffer.dueAt))} بتوقيت تونس.`,
          );
        }
        if (/^\s*(لا\s*تذكير|بلا\s*تذكير|non\s*rappel|no\s*reminder)\s*[.!]?\s*$/i.test(text)) {
          await clearPendingReminder(phone).catch(() => {});
          return finish("باهي، ما نعملش تذكير.");
        }
      }

      // Friendship moment ("يا صاحبي" alone, "انت صاحبي؟"...): answer with
      // the real duration since the first conversation, lightly.
      const friendshipAsk =
        /^\s*(?:يا\s+)?صاحبي\s*[؟?!.]*\s*$/i.test(text) ||
        /(?:انت|أنت|انتي)\s+صاحبي/i.test(text) ||
        /(?:are you|t'es|tu es)\s+(?:my\s+)?(?:friend|ami)/i.test(text);
      if (friendshipAsk) {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);
        const prefs = await memory.preferences.list(user.id).catch(() => []);
        const toldAt = prefs.find((pref) => pref.key === "profile:friendship_told")?.value;
        const canTell =
          !toldAt || Date.now() - Date.parse(toldAt) > 30 * 24 * 60 * 60 * 1000;
        const since = canTell ? friendshipDuration(user.createdAt) : null;
        if (since) {
          await memory.preferences
            .set(user.id, "profile:friendship_told", new Date().toISOString())
            .catch(() => {});
        }
        return finish(
          `أنا صاحبك بالطبيعة 😎${since ? ` عندي معاك كيف تو ${since} بالضبط 😅` : ""}`,
        );
      }

      // Name response handling: if the bot previously asked for the name
      // and the user replied, store it in Supabase.
      if (!userName) {
        const namePattern = /^\s*([أ-ي]{2,}\s*)+[!?.]?\s*$/i;
        if (namePattern.test(text)) {
          const extractedName = text.trim().replace(namePattern, "$1").trim();
          if (extractedName.length >= 2 && extractedName.length <= 30) {
            try {
              const memory = createSupabaseMemoryService();
              const user = await memory.accounts.getOrCreateByPhone(phone);
              await memory.preferences.set(user.id, "profile:name", extractedName);
              userName = extractedName;
              return finish(
                `✅ Saved name: "Netcharfou ya ${extractedName} ! Kifech najem n3awnek lyoum ?"`,
              );
            } catch (e) {
              logger.warn("whatsapp.name_save_failed", { error: (e instanceof Error ? e.message : String(e)) });
            }
          }
        }
      }

      // Recurring reminders and routines ("فكرني كل يوم الساعة 10",
      // "ذكرني كل 3 أيام...", "نبهني وقت الصلاة"): resolved deterministically
      // before the one-off parser so they never collapse into a single job.
      const recurring = parseRecurrenceRequest(text);
      if (recurring) {
        if (recurring.kind === "needs_time") {
          const subject =
            recurring.title && recurring.title !== DEFAULT_REMINDER_TITLE
              ? `«${recurring.title}» `
              : "";
          return finish(
            `باهي، ${subject}${recurring.repeatLabel}. الساعة قداش بالضبط بتوقيت تونس؟ قولي مثلاً: «${recurring.repeatLabel} الساعة 10» 😎`,
          );
        }
        let created;
        try {
          created = await createRecurringTask({
            phone,
            title: recurring.title,
            rule: recurring.rule,
            source: "whatsapp:fast",
          });
        } catch (error) {
          logger.warn("whatsapp.recurring_create_failed", {
            error: error instanceof Error ? error.message : String(error),
          });
          return finish(
            "سامحني، ما نجّمتش نسجّل التذكير المتكرر توة. عاود جرّب بعد شوية 🙏",
          );
        }
        await recordAction({
          userId: created.task.user_id,
          kind: ACTION_KINDS.task,
          summary: `أنشأت تذكير متكرر: ${recurring.title}`,
          tool: "createRecurringTask",
          result: {
            recurrenceId: created.recurrenceId,
            rule: created.task.rule,
            firstRunAt: created.firstRunAt,
          },
        });
        const subject =
          recurring.title !== DEFAULT_REMINDER_TITLE && recurring.title !== "الصلاة"
            ? `: ${recurring.title}`
            : "";
        return finish(
          `✅ باهي، سجّلت ${recurring.description}${subject}. أول تذكير ${formatReminderTime(new Date(created.firstRunAt))} بتوقيت تونس 😎 باش تقدر تلغيه وقت ما تحب.`,
        );
      }

      // Reminder requests ("فكرني بعد 5 دقائق", "rappel dans 2 heures"):
      // resolved deterministically, then stored as a commitment plus a
      // durable reminder job. No model call, so it cannot deny the feature.
      const reminder = parseReminderRequest(text);
      if (reminder) {
        // Wake-up/alarm wording ("réveil", "alarme", "منبّه"): Sahbi has no
        // device alarm to ring, only a WhatsApp message; say so up front.
        const wakeNote = wantsWakeAlarm(text)
          ? "\nملاحظة: التذكير يوصلك رسالة واتساب، موش رنين منبّه."
          : "";
        if (!reminder.dueAt) {
          const day = missingClockHint(text);
          if (day) {
            const label = day === "tomorrow" ? "غدوة" : "اليوم";
            return finish(
              `باهي، ${label} الساعة قداش بالضبط؟ قولي مثلاً: فكرني ${label} الساعة 9 😎${wakeNote}`,
            );
          }
          return finish(
            `باهي، وقتاش تحب نذكرك؟ قولي مثلاً: فكرني بعد 10 دقائق، ولا غدوة الساعة 9 (بتوقيت تونس) 😎${wakeNote}`,
          );
        }
        const created = await createTaskWithReminder({
          phone,
          title: reminder.title,
          dueAt: reminder.dueAt.toISOString(),
          source: "whatsapp:fast",
        });
        await recordAction({
          userId: created.task.user_id,
          kind: ACTION_KINDS.task,
          summary: `أنشأت تذكير: ${reminder.title}`,
          tool: "createTaskWithReminder",
          result: { taskId: created.task.id, dueAt: reminder.dueAt.toISOString() },
        });
        const subject =
          reminder.title === DEFAULT_REMINDER_TITLE ? "" : `: ${reminder.title}`;
        return finish(
          `✅ باهي، باش نفكرك ${formatReminderTime(reminder.dueAt)} بتوقيت تونس${subject} 😎${wakeNote}`,
        );
      }

      // Durable memory: preferences the user asked to remember (with an
      // explicit way to delete them) and follow-ups on pending tasks.
      // Deterministic, so memory never depends on the model. Deletion kinds
      // were fully handled above and never reach this block.
      if (
        memoryCommand &&
        (memoryCommand.kind === "remember" ||
          memoryCommand.kind === "name" ||
          memoryCommand.kind === "show" ||
          memoryCommand.kind === "forget" ||
          memoryCommand.kind === "task")
      ) {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);

        if (memoryCommand.kind === "remember") {
          const key = `memo:${createHash("sha1").update(memoryCommand.value).digest("hex").slice(0, 10)}`;
          await memory.preferences.set(user.id, key, memoryCommand.value);
          return finish(
            `✅ حفظت هاذي: «${memoryCommand.value}»\nباش نتفكرها في المحادثات الجاية. وإذا حبيت تنساها، قلّي «انسى ${memoryCommand.value.slice(0, 40)}».`,
          );
        }

        if (memoryCommand.kind === "name") {
          await memory.preferences.set(user.id, "profile:name", memoryCommand.value);
          return finish(
            `تشرّفت يا ${memoryCommand.value} 🙏 أنا صاحبك، وقت ما تحتاجني أنا هنا.`,
          );
        }

        if (memoryCommand.kind === "show") {
          const allPrefs = await memory.preferences.list(user.id);
          const name = allPrefs.find((pref) => pref.key === "profile:name")?.value;
          const memos = allPrefs.filter((pref) => pref.key.startsWith("memo:"));
          const open = await memory.commitments.list(user.id, { status: "open" });
          const routines = await listRecurringTasks(phone).catch(() => []);
          const lines = [
            name ? `🙋 نعرفك: ${name}` : "",
            memos.length > 0
              ? `🧠 نتفكر عليك:\n${memos.map((pref, i) => `${i + 1}. ${pref.value}`).join("\n")}`
              : "🧠 ما عنديش معلومات محفوظة عليك توة.",
            open.length > 0
              ? `📌 مهام مفتوحة:\n${open
                  .slice(0, 8)
                  .map(
                    (task, i) =>
                      `${i + 1}. ${task.title}${task.due_at ? ` — ${String(task.due_at).slice(0, 16).replace("T", " ")}` : ""}`,
                  )
                  .join("\n")}`
              : "📌 ما فمّاش مهام مفتوحة.",
            routines.length > 0
              ? `🔁 تذكيرات متكررة:\n${routines
                  .slice(0, 8)
                  .map((routine, i) => `${i + 1}. ${routine.title} — ${describeRecurrence(routine.rule)}`)
                  .join("\n")}`
              : "",
          ].filter(Boolean);
          return finish(lines.join("\n\n"));
        }

        if (memoryCommand.kind === "forget") {
          const allPrefs = await memory.preferences.list(user.id);
          const remembered = allPrefs.filter(
            (pref) => pref.key.startsWith("memo:") || pref.key === "profile:name",
          );
          if (memoryCommand.query === null) {
            if (remembered.length === 0) return finish("ما عنديش حاجة محفوظة باش ننساها.");
            return finish(
              `شنو تحب ننسى بالضبط؟ عندي محفوظ:\n${remembered.map((pref, i) => `${i + 1}. ${pref.value}`).join("\n")}\nقولّي «انسى ...» بالتفصيل، ولا «انسى كل شيء».`,
            );
          }
          const matches =
            memoryCommand.query === "all"
              ? remembered
              : remembered.filter((pref) =>
                  pref.value.toLowerCase().includes(memoryCommand.query!.toLowerCase()),
                );
          if (matches.length === 0) {
            return finish(
              memoryCommand.query === "all"
                ? "ما عنديش حاجة محفوظة باش ننساها."
                : `ما لقيتش معلومة محفوظة فيها «${memoryCommand.query}».`,
            );
          }
          for (const pref of matches) {
            await memory.preferences.remove(user.id, pref.key);
          }
          // The old turns that mention it must go too, otherwise the model
          // quotes back what the user just deleted. Database-side now.
          await eraseMessagesMentioning(
            user.id,
            matches.map((pref) => pref.value),
          ).catch(() => {});
          return finish(
            `✅ مسحت ${matches.length} معلومة: ${matches.map((pref) => `«${pref.value}»`).join("، ")}`,
          );
        }

        // Pending task follow-up: works on the most recent task unless the
        // user numbered one (same order as the tasks list).
        const open = await memory.commitments.list(user.id, { status: "open" });
        if (memoryCommand.all) {
          // Explicit "احذفهم/فسخهم": every open task and recurring routine,
          // and never a silent no-op pretending it was done.
          await clearPendingReminder(phone).catch(() => {});
          const cancelledRoutines = await cancelAllRecurringTasks(user.id).catch(() => 0);
          if (open.length === 0 && cancelledRoutines === 0) {
            return finish("ما فمّاش تذكيرات مفتوحة نحذفهم.");
          }
          for (const item of open) {
            await memory.commitments.update(user.id, item.id, { status: "cancelled" });
            await admin
              .from("scheduled_jobs")
              .update({ status: "cancelled", updated_at: new Date().toISOString() })
              .eq("status", "pending")
              .contains("payload", { commitment_id: item.id });
            // Follow-up cycles are keyed by target, not commitment_id.
            await cancelFollowUpJobs({ kind: "commitment", id: item.id }).catch(() => 0);
          }
          const counts = [
            open.length > 0 ? `${open.length} تذكير` : "",
            cancelledRoutines > 0 ? `${cancelledRoutines} تذكير متكرر` : "",
          ].filter(Boolean);
          return finish(
            `✅ حذفت ${counts.join(" و")}${open.length > 0 ? `: ${open.map((item) => `«${item.title}»`).join("، ")}` : ""}`,
          );
        }
        if (open.length === 0) return finish("ما عندك حتى مهمة مفتوحة توة.");
        const task =
          memoryCommand.index !== null
            ? open[memoryCommand.index - 1]
            : [...open].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        if (!task) {
          return finish(
            `ما لقيتش مهمة رقم ${memoryCommand.index}. عندك ${open.length} مهام مفتوحة، اكتب «مهامي» باش تشوفهم.`,
          );
        }

        if (memoryCommand.action === "follow") {
          const outcome = await scheduleFollowUp({
            userId: user.id,
            phone,
            target: { kind: "commitment", id: task.id },
            label: task.title,
          }).catch(() => ({ scheduled: false as const, reason: "error" }));
          if (outcome.scheduled) {
            return finish(`👌 باهي، باش نتفقّد «${task.title}» ونرجعلك بالنتيجة كي تكمل.`);
          }
          return finish(
            outcome.reason === "no_scheduler" || outcome.reason === "tick_too_slow"
              ? "ما عنديش جدولة تفقّد دقيقة توّة، ما ننجمش نتابعها وحدي. اكتبلي كي تحب ونشوفلك الحالة."
              : "ما نجمتش نبرمج المتابعة توّة. عاود بعد شوية.",
          );
        }

        if (memoryCommand.action === "cancel" || memoryCommand.action === "done") {
          await memory.commitments.update(user.id, task.id, {
            status: memoryCommand.action === "cancel" ? "cancelled" : "completed",
          });
          await admin
            .from("scheduled_jobs")
            .update({ status: "cancelled", updated_at: new Date().toISOString() })
            .eq("status", "pending")
            .contains("payload", { commitment_id: task.id });
          await cancelFollowUpJobs({ kind: "commitment", id: task.id }).catch(() => 0);
          return finish(
            memoryCommand.action === "cancel"
              ? `✅ لغيت المهمة «${task.title}» وما عادش يجيك تذكيرها.`
              : `✅ برافو، سجلت «${task.title}» كاملة وما عادش يجيك تذكيرها.`,
          );
        }

        const minutes = memoryCommand.minutes ?? 10;
        const due = new Date(Date.now() + minutes * 60_000).toISOString();
        await memory.commitments.update(user.id, task.id, { due_at: due });
        const { data: moved } = await admin
          .from("scheduled_jobs")
          .update({ run_at: due, status: "pending", updated_at: new Date().toISOString() })
          .eq("status", "pending")
          .contains("payload", { commitment_id: task.id })
          .select("id");
        if (!moved || moved.length === 0) {
          await admin
            .from("scheduled_jobs")
            .insert({
              user_id: user.id,
              kind: "commitment_reminder",
              run_at: due,
              idempotency_key: `task-reminder:${task.id}:${due}`,
              payload: { commitment_id: task.id, phone },
            })
            .select("id")
            .maybeSingle();
        }
        return finish(
          `⏰ أجلت «${task.title}» ${minutes} دقيقة، التذكير باش يجيك ${formatReminderTime(new Date(due))} بتوقيت تونس.`,
        );
      }

      // Editing a page the bot already published: same slug, KV overwrite,
      // and only the latest page of THIS user (ownership is the filter).
      const pageEdit = parsePageEditRequest(text);
      if (pageEdit) {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);
        const last = await latestEditablePage(user.id);
        if (!last) {
          return finish("ما عندك حتى صفحة منشورة نعدّلها. اطلب صفحة جديدة أولاً 😎");
        }
        if (!last.html) {
          return finish(
            "الصفحة هذي منشورة قبل ما نفعّل التعديل، ما نجمش نبدّلها. اعمل وحدة جديدة و نعدّلها كيف تحب.",
          );
        }
        const editStartedAt = Date.now();
        try {
          const generated = await generateTextWithFallback("code", {
            systemPrompt: withConstitution(
              "You revise an existing HTML page. Reply with ONE full HTML5 document only: inline CSS in <style>, optional inline JS in <script>, no external libraries, no markdown fences, no explanations. Apply the requested change and keep everything else intact.",
              { format: "html" },
            ),
            history: [],
            userMessage: `الصفحة الحالية:\n${last.html}\n\nالتعديل المطلوب: ${pageEdit.instruction}`,
            timeoutMs: PAGE_GENERATION_TIMEOUT_MS,
            maxOutputTokens: 8192,
          });
          const html = normalizeGeneratedHtml(generated.text);
          if (html.length > 1_400_000) throw new Error("page too large");
          const baseUrl = last.baseUrl ?? myPagesBaseUrl();
          // In-place edit: SAME slug goes to /cloud/_publish (KV overwrite),
          // and the stored row keeps the URL that really answers. The slug is
          // never regenerated, so the link does not change.
          const published = await publishPage({
            html,
            kind: "page",
            slug: last.slug,
            baseUrl,
            fallbackBaseUrl: publicPagesBaseUrl(),
          });
          await trackPage({
            userId: user.id,
            slug: published.slug,
            kind: "page",
            title: last.title,
            url: published.url,
            html,
            baseUrl: published.baseUrl,
          });
          await recordAction({
            userId: user.id,
            kind: ACTION_KINDS.page,
            summary: `عدّلت صفحتك: ${published.url}`,
            tool: "page_edit",
            result: { url: published.url, slug: published.slug },
          });
          return finish(`✅ عدّلت صفحتك:\n${published.url}\nالرابط نفسه ما تبدّلش.`);
        } catch (error) {
          logger.warn("whatsapp.page_edit_failed", {
            tool: "page_edit",
            durationMs: Date.now() - editStartedAt,
            error: error instanceof Error ? error.message : String(error),
          });
          return finish("ما نجمتش نعدّل الصفحة توة 🙏 عاود بعد شوية.");
        }
      }

      // Web page / dashboard requests: publish to the user's own Cloudflare
      // URL and answer with the link. Code is NEVER pasted in the chat.
      const webRequest = parseWebRequest(text);
      if (webRequest) {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);
        const { data: identRow } = await admin
          .from("account_identities")
          .select("primary_code")
          .eq("phone", phone)
          .maybeSingle();
        const accountCode =
          (identRow as { primary_code?: string } | null)?.primary_code ?? user.id;
        if (webRequest.kind === "dashboard") {
          const dashboardStartedAt = Date.now();
          try {
            const data = await gatherDashboardData({ phone, userId: user.id });
            const slug = dashboardSlug(accountCode);
            const published = await publishPage({
              html: buildDashboardHtml(data),
              kind: "dashboard",
              slug,
              // Private space first, public host as overflow.
              baseUrl: myPagesBaseUrl(),
              fallbackBaseUrl: publicPagesBaseUrl(),
            });
            await trackPage({
              userId: user.id,
              slug,
              kind: "dashboard",
              title: "Sahbi dashboard",
              url: published.url,
            });
            freshPageLinks.add(published.url);
            await recordAction({
              userId: user.id,
              kind: ACTION_KINDS.dashboard,
              summary: `نشرت لوحتك الخاصة: ${published.url}`,
              tool: "dashboard",
              result: { url: published.url, slug },
            });
            return finish(
              `📊 لوحتك الخاصة جاهزة:\n${published.url}\nالرابط خاص بيك أنت وحدك، ما تشاركوش مع غيرك.`,
            );
          } catch (error) {
            logger.warn("whatsapp.dashboard_publish_failed", {
              tool: "dashboard",
              durationMs: Date.now() - dashboardStartedAt,
              error: error instanceof Error ? error.message : String(error),
            });
            return finish("ما نجمتش نجدد اللوحة توة 🙏 عاود بعد شوية.");
          }
        }

        const pageStartedAt = Date.now();
        try {
          const generated = await generateTextWithFallback("code", {
            systemPrompt: withConstitution(
              "You build complete, self-contained HTML pages. Reply with ONE full HTML5 document only: inline CSS in <style>, optional inline JS in <script>, no external libraries, no markdown fences, no explanations. Mobile-first, accessible, in the user's language (Tunisian Arabic is fine for the text).",
              { format: "html" },
            ),
            history: [],
            userMessage: `الطلب: ${webRequest.brief}`,
            timeoutMs: PAGE_GENERATION_TIMEOUT_MS,
            // Whole page of HTML/CSS/JS: never cut it mid-tag.
            maxOutputTokens: 8192,
          });
          const html = normalizeGeneratedHtml(generated.text);
          if (html.length > 1_400_000) throw new Error("page too large");
          const published = await publishPage({
            html,
            kind: "page",
            accountCode,
            // Every user page lives on my.sahbi.tn; agent. is overflow.
            baseUrl: myPagesBaseUrl(),
            fallbackBaseUrl: publicPagesBaseUrl(),
          });
          await trackPage({
            userId: user.id,
            slug: published.slug,
            kind: "page",
            title: pageTitle(webRequest.brief),
            url: published.url,
            html,
            baseUrl: myPagesBaseUrl(),
          });
          await recordAction({
            userId: user.id,
            kind: ACTION_KINDS.page,
            summary: `نشرت صفحة جديدة: ${published.url}`,
            tool: "page_publish",
            result: { url: published.url, slug: published.slug },
          });
          freshPageLinks.add(published.url);
          return finish(
            `✅ صفحتك جاهزة:\n${published.url}\nما نبعتلكش الكود هنا. حل الرابط، وإذا تحب نبدل حاجة قلّي شنوة.`,
          );
        } catch (error) {
          logger.warn("whatsapp.page_publish_failed", {
            tool: "page_publish",
            durationMs: Date.now() - pageStartedAt,
            error: error instanceof Error ? error.message : String(error),
          });
          return finish(pickVariant(PUBLISH_FAILURE_REPLIES));
        }
      }

      // Explicit web search requests: the brain has the web-search tools, but
      // deep search is a paid feature.
      if (/(ابحث|بحث|لوج|\bsearch\b|\bcherche\b|\brecherche\b)/i.test(text)) {
        if (account && !canUseFeature(account.plan, "deep-search")) {
          return finish(await lockedText("deep-search"));
        }
        return null;
      }

      // Design requests need the brain's Canva tools (create, resize, export
      // designs), which this deterministic fast path does not have.
      if (/(صمم|تصميم|ديزاين|\bdesign\b|\bposter\b|\baffiche\b|\bflyer\b|\blogo\b)/i.test(text)) {
        return null;
      }

      // Account details: answered deterministically, only on request.
      if (/رصيد|كريدي|credits?|كودي|code d.?invit|تفاصيل حساب|mon compte/i.test(text)) {
        const { data: ident } = await admin
          .from("account_identities")
          .select("account_id")
          .eq("phone", phone)
          .maybeSingle();
        if (!ident) return null;
        const { data: accountRow } = await admin
          .from("accounts")
          .select("referral_code,credits,plan")
          .eq("id", ident.account_id)
          .maybeSingle();
        if (!accountRow) return null;
        const plan = (accountRow.plan as AccountPlan | null) ?? "free";
        const reply = `حسابك Sahbi جاهز:\n• الرصيد: *${accountRow.credits} نقطة*\n• كود الإحالة: ${accountRow.referral_code}\n• الخطة: ${PLAN_DEFINITIONS[plan].name}`;
        return finish(reply);
      }

      // Link status: answered deterministically, only on request.
      if (/(حالة الربط|مرتبط|ربط الواتساب|whatsapp.*li[ée]|link status)/i.test(text)) {
        const { data: ident } = await admin
          .from("account_identities")
          .select("account_id")
          .eq("phone", phone)
          .maybeSingle();
        if (!ident) {
          return finish(
            "رقمك مازال موش مربوط بحساب Sahbi. ابعثلي كود التفعيل SAHBI-XXXXXX (تلقاه في صفحة «حسابي»). كود WA.ME-REF-XXXXXX هو تحويل لواتساب فقط، ما يربطش الحساب 😎",
          );
        }
        const { data: accountRow } = await admin
          .from("accounts")
          .select("referral_code,credits,plan")
          .eq("id", ident.account_id)
          .maybeSingle();
        const plan = (accountRow?.plan as AccountPlan | null) ?? "free";
        const myInvite =
          formatUnifiedCode(accountRow?.referral_code) ?? accountRow?.referral_code ?? "—";
        return finish(
          `✅ رقمك مربوط بحسابك Sahbi.\n• الرصيد: *${accountRow?.credits ?? 0} نقطة*\n• كود الدعوة: ${myInvite}\n• الخطة: ${PLAN_DEFINITIONS[plan].name}`,
        );
      }

      // Open tasks: answered deterministically, only on request.
      if (/(مهامي|تذكيراتي|قائمة المهام|mes tâches|mes taches|rappels)/i.test(text)) {
        const { data: user } = await admin
          .from("users")
          .select("id")
          .eq("phone", phone)
          .maybeSingle();
        if (!user) {
          return finish("ما عندك حتى مهمة مسجلة حتى الآن. قلّي شنوة تحب نذكّرك بيه 😎");
        }
        const { data: rows } = await admin
          .from("commitments")
          .select("title,due_at")
          .eq("user_id", user.id)
          .eq("status", "open")
          .order("due_at", { ascending: true })
          .limit(5);
        if (!rows || rows.length === 0) {
          return finish("ما فمّاش مهام مفتوحة ✓");
        }
        const list = rows
          .map(
            (row, i) =>
              `${i + 1}. ${row.title}${row.due_at ? ` — ${String(row.due_at).slice(0, 16).replace("T", " ")}` : ""}`,
          )
          .join("\n");
        return finish(`مهامك المفتوحة:\n${list}`);
      }

      // Real email sending through the user's OWN connected mailbox.
      // Preview + explicit "أكد" first (a pending approval row), then the
      // actual Composio call: success is reported only from its result.
      const emailAddress = /[\w.+-]+@[\w-]+\.[\w.]+/.exec(text)?.[0];
      const wantsEmail = Boolean(
        emailAddress && /(ارسل|ابعث|بعث|\bsend\b|\benvoie\b|\benvoyer\b)/i.test(text),
      );
      const emailConfirmation = isExplicitConfirmation(text);
      if (emailConfirmation) {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);
        const { data: approval } = await admin
          .from("action_approvals")
          .select("approval_id,action_payload")
          .eq("user_id", user.id)
          .eq("status", "pending")
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const email = (approval?.action_payload ?? null) as
          | { to?: string; subject?: string; body?: string }
          | null;
        if (approval && email?.to) {
          if (!canUseFeature(account?.plan ?? user.plan ?? "free", "account-linking")) {
            return finish(await lockedText("account-linking"));
          }
          await admin
            .from("action_approvals")
            .update({ status: "approved", resolved_at: new Date().toISOString() })
            .eq("approval_id", approval.approval_id)
            .eq("status", "pending");
          try {
            const result = await executeAppTool({
              userId: user.id,
              toolSlug: "GMAIL_SEND_EMAIL",
              args: {
                to: email.to,
                subject: email.subject ?? "رسالة من Sahbi",
                body: email.body ?? "",
              },
            });
            const failed = appActionResultFailed(result);
            if (failed) {
              logger.warn("whatsapp.email_failed_result", {});
              await recordAction({
                userId: user.id,
                kind: ACTION_KINDS.email,
                status: "failed",
                summary: `فشل إرسال بريد لـ ${email.to}`,
                tool: "GMAIL_SEND_EMAIL",
                result,
                error: "composio_reported_failure",
              });
              return finish(`❌ الإرسال ما نجحش لـ ${email.to}. عاود جرّب ولا اربط Gmail من جديد.`);
            }
            await recordAction({
              userId: user.id,
              kind: ACTION_KINDS.email,
              summary: `أرسلت بريداً فعلياً لـ ${email.to}`,
              tool: "GMAIL_SEND_EMAIL",
              result,
            });
            return finish(`✅ البريد اتبعت فعلياً لـ ${email.to}.`);
          } catch (error) {
            logger.warn("whatsapp.email_send_failed", {
              error: error instanceof Error ? error.message : String(error),
            });
            return finish(`❌ ما نجحتش الإرسال: ${error instanceof Error ? error.message.slice(0, 160) : "خطأ غير معروف"}`);
          }
        }
      }
      // Approved brain action (created by the brain's sensitive-tool guard):
      // execute it ONLY after this explicit confirmation, and log the real
      // outcome in the ledger so the next turn can read it back.
      if (emailConfirmation) {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);
        const approvals = createSupabaseApprovalService();
        const pending = await approvals.findPending(user.id).catch(() => null);
        const payload = pending?.action_payload ?? null;
        const action = extractComposioApproval(payload);
        if (pending && action) {
          if (!canUseFeature(account?.plan ?? user.plan ?? "free", "account-linking")) {
            await approvals.resolve(user.id, pending.approval_id, "rejected").catch(() => null);
            return finish(await lockedText("account-linking"));
          }
          await approvals.resolve(user.id, pending.approval_id, "approved").catch(() => null);
          const result = await callTool("sahbi_app_execute", {
            phone,
            toolSlug: action.toolSlug,
            arguments: action.args,
            confirm: true,
          });
          const text = result.content.map((part) => part.text).join("\n");
          let parsed: unknown = null;
          try {
            parsed = JSON.parse(text);
          } catch {
            // plain error text from the tool handler
          }
          const summary =
            parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
              ? summarizeAppResult(action.toolSlug, parsed)
              : {
                  ok: !result.isError,
                  text:
                    text.replace(/[{}]/g, " ").replace(/\s+/g, " ").trim().slice(0, 280) ||
                    "خطأ غير معروف",
                };
          const failed = Boolean(result.isError) || !summary.ok;
          // Resolve the pending ledger row instead of duplicating it.
          const { data: updated } = await admin
            .from("action_logs")
            .update({
              status: failed ? "failed" : "completed",
              result: failed ? null : text.slice(0, 2000),
              error: failed ? summary.text.slice(0, 400) : null,
              completed_at: new Date().toISOString(),
            })
            .eq("approval_id", pending.approval_id)
            .eq("status", "pending")
            .select("id");
          if (!updated || updated.length === 0) {
            await recordAction({
              userId: user.id,
              kind: ACTION_KINDS.appExecute,
              status: failed ? "failed" : "completed",
              summary: `نفّذت ${action.toolSlug} بعد تأكيدك`,
              tool: action.toolSlug,
              payload: action.args,
              result: failed ? null : text.slice(0, 2000),
              error: failed ? summary.text.slice(0, 400) : null,
              approvalId: pending.approval_id,
            });
          }
          return finish(failed ? `❌ ${summary.text}` : `✅ ${summary.text}`);
        }
      }

      if (wantsEmail && emailAddress) {
        const memory = createSupabaseMemoryService();
        const user = await memory.accounts.getOrCreateByPhone(phone);
        if (!canUseFeature(account?.plan ?? user.plan ?? "free", "account-linking")) {
          return finish(await lockedText("account-linking"));
        }
        let connected = false;
        try {
          const summary = await searchAppTools({
            userId: user.id,
            toolkit: "gmail",
            query: "send email",
          });
          connected = summary.connections.some(
            (item) => item.toolkit.toLowerCase() === "gmail" && item.active,
          );
        } catch (error) {
          logger.warn("whatsapp.composio_check_failed", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
        if (!connected) {
          try {
            const connectUrl = await connectAppToolkit({ userId: user.id, toolkit: "gmail" });
            // Never show the third-party connect URL: a branded page holds
            // it as the button target, and the pending marker lets «تم»
            // verify the real Composio status afterwards.
            const connectPageUrl = await publishConnectPage({
              phone,
              provider: "gmail",
              connectUrl,
            });
            freshPageLinks.add(connectPageUrl);
            await savePendingIntegration(phone, "gmail").catch(() => {});
            return finish(
              `باش نبعث بريد من حسابك، لازم تربط Gmail أولاً:\n${connectPageUrl}\nمن بعد ما تكمّل التصريح قلّي «تم» باش نتأكد، ولا عاود اطلب الإرسال.`,
            );
          } catch {
            return finish("ما نجمتش ننشئ رابط الربط توة 🙏 عاود بعد شوية.");
          }
        }
        const body =
          text
            .replace(emailAddress, " ")
            .replace(
              /(ارسل|ابعث|بعث|انشر|رسالة|ايميل|بريد|\bmail\b|\bemail\b|\bsend\b|\benvoie\b|\benvoyer\b|فيها|فيه|للعنوان|إلى|الى|من فضلك|\bsvp\b|\bplease\b)/gi,
              " ",
            )
            .replace(/\s+/g, " ")
            .trim() || "test";
        const subject = "رسالة من Sahbi";
        await admin.from("action_approvals").insert({
          user_id: user.id,
          action_type: "send_message",
          preview_summary: `Email to ${emailAddress}: ${body.slice(0, 80)}`,
          expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
          status: "pending",
          action_payload: { to: emailAddress, subject, body },
        });
        return finish(
          `📧 معاينة قبل الإرسال:\n• إلى: ${emailAddress}\n• الموضوع: ${subject}\n• النص: ${body}\n\nللتأكيد اكتب: «أكد»`,
        );
      }

      // External app linking, PER USER through Composio. A short-lived
      // pending marker per phone lets a bare "تم" resolve to the provider
      // whose link was just sent: without it the model used to guess and
      // claim success. Success is only ever reported from Composio's own
      // connected-account status. The +35 bonus is granted once by the RPC.
      const pending = await loadPendingIntegration(phone).catch(() => null);
      let integRequest = parseIntegrationRequest(text);
      if (!integRequest && pending) {
        if (
          isBareConfirmation(text) ||
          /(تحقق|تأكد|expir|صلاحي|منته|session|وصل|كمّلت|كملت|done)/i.test(text)
        ) {
          integRequest = { provider: pending.provider, action: "confirm" };
        } else if (/(اربط|رابط|link|connect|عاود)/i.test(text)) {
          integRequest = { provider: pending.provider, action: "link" };
        }
      }
      if (integRequest) {
        if (!canUseFeature(account?.plan ?? "free", "account-linking")) {
          return finish(await lockedText("account-linking"));
        }
        const { provider, action } = integRequest;
        const label = integrationLabel(provider);
        const linkedRows = await listLinkedIntegrations(phone).catch(() => []);
        const linked = linkedRows.find((row) => row.provider === provider);

        if (action === "confirm") {
          const res = await recordVerifiedIntegration({ phone, provider }).catch(() => ({
            linked: false as const,
            reason: "composio_unavailable" as const,
          }));
          if (res.linked) {
            await clearPendingIntegration(phone).catch(() => {});
            return finish(
              res.newlyLinked
                ? `✅ تأكدت من Composio: ${label} مربوط بحسابك توة. علاوة الربط +35 تعطات مرة وحدة.`
                : `✅ ${label} مربوط بحسابك منذ ${res.createdAt.slice(0, 10)}. علاوة الربط تعطات قبل مرة وحدة.`,
            );
          }
          if (res.reason === "expired") {
            await clearPendingIntegration(phone).catch(() => {});
            return finish(
              `التفويض متاع ${label} انتهى بلا ما تكمّل. اطلب رابط جديد: «اربط ${label}» وكمّل التصريح بسرعة، الرابط صالح لدقائق فقط.`,
            );
          }
          return finish(
            res.reason === "not_connected"
              ? `ما تأكدتش: ${label} ما زال موش مربوط. يمكن ما كمّلتش التصريح، ولا الرابط انتهت صلاحيته. اطلب رابط جديد: «اربط ${label}».`
              : res.reason === "composio_unavailable"
                ? `ما نجمتش نتحقق من Composio توة. عاود جرّب بعد شوية 🙏`
                : `ما لقيتش حساب Sahbi مربوط بالرقم هذا. ابعث رسالة عادية أولاً ثم عاود: «اربط ${label}».`,
          );
        }

        if (linked) {
          return finish(
            `✅ ${label} مربوط بحسابك منذ ${linked.createdAt.slice(0, 10)}. علاوة الربط تعطات قبل مرة وحدة.`,
          );
        }

        try {
          const memory = createSupabaseMemoryService();
          const user = await memory.accounts.getOrCreateByPhone(phone);
          const connectUrl = await connectAppToolkit({
            userId: user.id,
            toolkit: TOOLKIT_BY_PROVIDER[provider],
          });
          // Never show the third-party connect URL: a branded page on
          // agent.sahbi.tn holds it as the button target.
          const connectPageUrl = await publishConnectPage({
            phone,
            provider,
            connectUrl,
          });
          freshPageLinks.add(connectPageUrl);
          await savePendingIntegration(phone, provider).catch(() => {});
          return finish(
            `باش نربط ${label} بحسابك، افتح الرابط هذا واعمل التصريح:\n${connectPageUrl}\nالرابط صالح لدقائق فقط. من بعد ما تكمل، ارجع قلّي "تم" باش نتأكد ونعطيك علاوة الربط +35.`,
          );
        } catch {
          return finish(
            `ربط ${label} ما هوش جاهز توة. عاود بعد شوية ولا اختار تطبيق آخر من القائمة:\n${INTEGRATION_PROVIDERS.map(
              (item) => `• ${INTEGRATION_LABELS[item]}`,
            ).join("\n")}`,
          );
        }
      }

      // Linking words without a provider and without a pending link:
      // answer deterministically instead of letting the model invent one.
      if (mentionsLinking(text)) {
        if (!canUseFeature(account?.plan ?? "free", "account-linking")) {
          return finish(await lockedText("account-linking"));
        }
        const supported = INTEGRATION_PROVIDERS.map(
          (item) => `• ${INTEGRATION_LABELS[item]}: ${INTEGRATION_SERVICES[item]}`,
        ).join("\n");
        return finish(
          `باش نربطلك تطبيق، اكتب اسمه مع «اربط» (مثلاً «اربط Canva»). هاذي التطبيقات المتاحة توة:\n${supported}\nبعد ما تكمّل التصريح قلّي «تم» باش نتأكد من الحالة الحقيقية في Composio.`,
        );
      }

      // Unified memory: Supabase is the only source of truth. Short-term
      // history = the last messages of THIS user, plus the deterministic
      // action ledger and pending approvals. No local file is read or written.
      const memory = createSupabaseMemoryService();
      const user = await memory.accounts.getOrCreateByPhone(phone);
      const context = await buildTurnContext({
        store: createSupabaseContextStore(),
        userId: user.id,
        messageLimit: CONTEXT_MESSAGE_LIMIT,
        // The inbound message is already stored; appending it again would
        // duplicate the current turn in the model history.
        excludeWaMessageId: messageId,
      });
      const history = context.history;
      // One composition point (`src/whatsapp/brain-turn.ts`): unified prompt,
      // routed Tunisian skills, live Tunis clock, durable memory and the
      // short-follow-up pointer. Unit tested without Meta/Gemini.
      const copy = botCopy(botConfig);
      // Distilled lessons (migration 0031). Disabled by default: the helper
      // returns null immediately unless SAHBI_LEARNING_ENABLED=true, and the
      // value is cached in-process so a turn rarely pays for a read.
      const compass = await activeCompass();
      const { systemPrompt, userMessage } = buildBrainPrompt({
        text,
        quotedText,
        history,
        durable: context.durable,
        degraded: context.degraded,
        persona: botPersona(botConfig),
        arabicInvite: copy.arabicInvite,
        plan: account?.plan ?? "free",
        compass,
        channel: "whatsapp",
      });
      // ONE brain: native function calling + internal tools + the durable
      // context assembled just above. No shared chat, no context wipe,
      // no second "fast" path that answers without memory. Each model round
      // goes through the key chain; attempts feed the billing label.
      const aiAttempts: AiAttempt[] = [];
      const plan = account?.plan ?? "free";
      // Paid-only tools are not even declared to the model on Free.
      const brainTools = brainToolDeclarations().filter((tool) =>
        canUseTool(plan, tool.name),
      );
      const result = await runBrainTurn({
        model: GEMINI_MODELS.free,
        systemPrompt,
        history,
        userMessage,
        timeoutMs: 30_000,
        tools: brainTools,
        generate: (input) =>
          runWithFallback(
            "chat",
            (target, budget) => {
              if (target.provider !== "gemini") {
                throw new Error("Groq ne sert pas le cerveau (appels d'outils).");
              }
              return generateContentTurn({
                ...input,
                model: target.model,
                timeoutMs: budget.timeoutMs ?? input.timeoutMs,
                credential: { apiKey: target.apiKey, baseUrl: target.baseUrl },
              });
            },
            {
              // Tool calling needs Gemini: Groq is a text-only fallback.
              targets: aiTargets("chat").filter((target) => target.provider === "gemini"),
              maxTotalMs: 30_000,
              attemptTimeoutMs: 20_000,
              onAttempt: (attempt) => aiAttempts.push(attempt),
            },
          ),
        executeTool: async (call) => {
          // Defence in depth: a tool the plan cannot use is never executed,
          // even if the model invents its name.
          if (!canUseTool(plan, call.name)) {
            const feature = featureForTool(call.name);
            return {
              text: feature
                ? await lockedText(feature)
                : "Cette fonction est réservée aux plans Pro et Studio Pro.",
              isError: false,
            };
          }
          return executeBrainTool({
            name: call.name,
            args: call.args,
            phone,
            userId: user.id,
            channel: "whatsapp",
          });
        },
      });

      // Bill the tokens on the same spine as the agent tools, then warn when
      // the balance gets low (or just ran out). The low-credit warning is
      // part of the answer BEFORE finish() appends the announcement footer,
      // so the announcement always stays the very last block.
      let answerText = result.text;
      try {
        const { data: ident } = await admin
          .from("account_identities")
          .select("primary_code")
          .eq("phone", phone)
          .maybeSingle();
        if (ident?.primary_code && result.usage?.totalTokens) {
          const store = await getAccountStore();
          const billed = await store.recordUsage(
            ident.primary_code,
            result.usage.totalTokens,
            describeAttempts("WhatsApp fast reply", aiAttempts),
          );
          const left = billed.summary.account.credits;
          const threshold = botConfigNumber(botConfig, "weights.low_credit_threshold", 10);
          if (left <= threshold) {
            const billingCopy = botCopy(botConfig);
            const warning =
              left < 1
                ? billingCopy.outOfCredits
                : fillTemplate(billingCopy.lowCredits ?? "", { credits: left });
            if (warning) answerText = `${answerText}\n\n${warning}`;
          }
        }
      } catch {
        // Billing must never block the reply.
      }

      // finish() may replace the answer with a published page link and always
      // appends the announcement footer last: return exactly what was decided,
      // so the sender never publishes twice.
      const finalReply = await finish(answerText);

      // Learning signals are written after the answer is ready, through
      // waitUntil: the person never waits for the database. Disabled by
      // default, best effort, and each signal is stored independently.
      const learning = captureTurnSignals({
        userId: user.id,
        messageId,
        text,
        history,
        toolErrors: result.toolErrors,
      }).catch(() => 0);
      try {
        waitUntil(learning);
      } catch {
        void learning;
      }

      return finalReply;
    },
    media: {
      download: async ({ mediaId }) => {
        const startedAt = Date.now();
        const media = await downloadMetaMedia({ mediaId, accessToken, apiVersion });
        logger.info("whatsapp.media_download", {
          media_id: mediaId,
          ms: Date.now() - startedAt,
          bytes: media.bytes.byteLength,
          mime_type: media.mimeType,
        });
        return media;
      },
      transcribe: async ({ bytes, mimeType }) => {
        const startedAt = Date.now();
        const base64 = Buffer.from(bytes).toString("base64");
        try {
          const text = await runWithFallback(
            "audio",
            (target, budget) => {
              if (target.provider !== "gemini") {
                throw new Error("La transcription audio nécessite Gemini.");
              }
              return transcribeAudio({
                base64,
                mimeType,
                model: target.model,
                timeoutMs: budget.timeoutMs,
                credential: { apiKey: target.apiKey, baseUrl: target.baseUrl },
              });
            },
            // 15 s total, 8 s per key: a hanging key leaves room for the next.
            { maxTotalMs: 15_000, attemptTimeoutMs: 8_000 },
          );
          logger.info("whatsapp.media_transcribed", {
            ms: Date.now() - startedAt,
            bytes: bytes.byteLength,
            mime_type: mimeType,
            model: GEMINI_MODELS.transcribe,
            chars: text.length,
          });
          return text;
        } catch (error) {
          logger.warn("whatsapp.media_transcribe_failed", {
            ms: Date.now() - startedAt,
            bytes: bytes.byteLength,
            mime_type: mimeType,
            model: GEMINI_MODELS.transcribe,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      },
      analyze: async ({ phone, bytes, mimeType, caption, filename }) => {
        const lower = mimeType.toLowerCase();
        const isText =
          lower.startsWith("text/") || lower === "application/json" || lower === "application/csv";
        const isPdf = lower === "application/pdf";
        const isImage = lower.startsWith("image/");
        // Reading what the user sends (image, PDF, text, voice) is Free: it is
        // ordinary credit consumption, never a paid feature.
        const account = await accountContext(phone);
        if (account && account.credits < 1) return await outOfCreditsText();
        if (!isText && !isPdf && !isImage) {
          return `ما نجمش نقرا الملف «${filename ?? mimeType}» توة. نقرا PDF, JPG, PNG, TXT. حوّلو PDF ولا ابعت النص.`;
        }

        // Last messages give the picture its meaning in the conversation
        // ("هاذي نفسها اللي حكينا عليها"...), only this sender's history.
        let recentBlock = "";
        try {
          const memory = createSupabaseMemoryService();
          const user = await memory.accounts.getOrCreateByPhone(phone);
          const recent = await createSupabaseContextStore().recentMessages(
            user.id,
            CONTEXT_MESSAGE_LIMIT,
          );
          const lines = recent
            .filter((row) => typeof row.content === "string" && row.content.trim().length > 0)
            .map(
              (row) =>
                `${row.role === "assistant" ? "الصاحب" : "المستخدم"}: ${row.content
                  .replace(/\s+/g, " ")
                  .trim()
                  .slice(0, 260)}`,
            );
          if (lines.length > 0) recentBlock = lines.join("\n");
        } catch {
          // Context is a bonus, never a blocker for reading the media.
        }

        const prompt = (
          isImage
            ? [
                "الصورة لي بعثها المستخدم هي رسالة عادية في المحادثة، موش بالضرورة وثيقة ولا فاتورة.",
                caption
                  ? `المستخدم كتب معاها: ${caption}. جاوب على قصده من الصورة.`
                  : "المستخدم بعث صورة بلا نص: افهم شنوة يحب يوصل بيه ولا يسأل عليه.",
                recentBlock ? `سياق آخر رسائل المحادثة (من الأقدم للأحدث):\n${recentBlock}` : "",
                "افهم محتوى الصورة واربطها بسياق المحادثة، وجاوب بالدارجة التونسية، قصير ومنظم، كأنك تحكي مع صاحبك.",
                "إذا كانت الصورة خارج سياق المحادثة (صورة غريبة، ميم، منتج، لقطة...) تعامل معها بذكاء: علّق على اللي فيها واربطها بالسياق إذا كان مناسباً، وإلا اسأل سؤال قصير ومفيد.",
                "إذا كانت الصورة فعلاً فاتورة ولا وثيقة إدارية (ماء، كهرباء، هاتف، إنترنت، فاتورة عميل) وقتها فقط استخرج نوع الخدمة والمزوّد والمبلغ وآخر أجل للخلاص ورقم الفاتورة.",
                "إذا كانت الصورة فيها نص (محاضرة، ملاحظات، لافتة...) لخّص المهم في نقاط قصيرة.",
                "ما تعملش أي تذكير من تلقاء نفسك: التذكير يقترح فقط وينتظر موافقة المستخدم.",
                "ما تخترعش أرقام ولا تواريخ ولا تفاصيل موش موجودة.",
                'في آخر الرد أضف سطراً وحيداً JSON بالضبط بالشكل: {"kind":"bill|invoice|lecture|other|chat","provider":null,"amount":null,"due_date":null}',
                "استعمل kind=chat للأحاديث والصور العادية، وkind=bill أو invoice فقط إذا كانت الصورة فاتورة حقيقية.",
              ]
            : [
                caption
                  ? `المستخدم بعث الملف وكتب: ${caption}. ركّز على هذا الطلب قبل أي استخراج تلقائي.`
                  : "",
                recentBlock ? `سياق آخر رسائل المحادثة (من الأقدم للأحدث):\n${recentBlock}` : "",
                "اقرا الوثيقة بكل دقة.",
                "الأولوية لما يطلبه المستخدم من الوثيقة (تلخيص، استخراج، جواب، مراجعة)، ثم زيد اقتراحا مفيدا قصيرا.",
                "ما تعملش أي تذكير من تلقاء نفسك: التذكير يقترح فقط وينتظر موافقة المستخدم.",
                "إذا كانت فاتورة (ماء، كهرباء، هاتف، إنترنت، فاتورة عميل): استخرج نوع الخدمة والمزوّد والمبلغ وآخر أجل للخلاص ورقم الفاتورة.",
                "إذا كانت محاضرة أو ملاحظات: لخّصها في نقاط قصيرة واستخرج المواعيد المهمة.",
                "جاوب بالدارجة التونسية، قصير ومنظم.",
                'في آخر الرد أضف سطراً وحيداً JSON بالضبط بالشكل: {"kind":"bill|invoice|lecture|other","provider":null,"amount":null,"due_date":null}',
                "استعمل null كي ما تلقاش القيمة، وما تخترعش أرقام ولا تواريخ.",
              ]
        )
          .filter(Boolean)
          .join("\n");

        const raw = await runWithFallback(
          "vision",
          (target, budget) => {
            if (target.provider !== "gemini") {
              throw new Error("La lecture de fichiers nécessite Gemini.");
            }
            return analyzeDocument({
              ...(isText
                ? { text: Buffer.from(bytes).toString("utf8") }
                : { base64: Buffer.from(bytes).toString("base64") }),
              mimeType,
              prompt,
              model: target.model,
              timeoutMs: budget.timeoutMs ?? 60_000,
              credential: { apiKey: target.apiKey, baseUrl: target.baseUrl },
            });
          },
          { maxTotalMs: 60_000, attemptTimeoutMs: 30_000 },
        );

        const match = /\{[^{}]*\}\s*$/.exec(raw.trim());
        interface BillMeta {
          kind?: string | null;
          provider?: string | null;
          amount?: number | null;
          due_date?: string | null;
        }
        let meta: BillMeta | null = null;
        if (match) {
          try {
            meta = JSON.parse(match[0]) as BillMeta;
          } catch {
            meta = null;
          }
        }
        const human = (match ? raw.slice(0, match.index) : raw).trim();
        // For images, a reminder is offered only for a real bill/invoice
        // (kind=chat and other pictures never turn into a reminder).
        const isBill = meta?.kind === "bill" || meta?.kind === "invoice";
        const due =
          meta?.due_date && (!isImage || isBill)
            ? new Date(`${meta.due_date}T09:00:00`)
            : null;
        if (!due || Number.isNaN(due.getTime()) || due.getTime() < Date.now()) {
          if (human.length > 0) return human;
          return isImage
            ? "الصورة وصلت، أما ما فهمتش شنوة تحب بالضبط. وضّحلي أكثر 🙂"
            : "ما لقيتش معلومات واضحة في الملف.";
        }

        // Offer the reminder, never create it automatically: the user
        // decides. "نعم تذكير" creates it; otherwise the offer expires.
        const now = Date.now();
        const before = new Date(due.getTime() - 3 * 24 * 60 * 60 * 1000);
        const when = before.getTime() > now ? before : new Date(now + 10 * 60 * 1000);
        const amount =
          typeof meta?.amount === "number" ? ` (${meta.amount} د)` : "";
        const title = `فاتورة ${meta?.provider ?? "خدمة"}${amount}`.slice(0, 120);
        // Never promise an offer that could not be stored.
        let offered = true;
        try {
          await savePendingReminder(phone, { title, dueAt: when.toISOString() });
        } catch {
          offered = false;
        }
        if (!offered) return human;
        return `${human}\n\n💡 إذا تحب، نجم نذكّرك ${
          before.getTime() > now ? `قبل 3 أيام من ${meta?.due_date}` : "بعد شوية"
        }. اكتب: نعم تذكير`;
      },
    },
    // Meta delivery callbacks (sent/delivered/read/failed): stored by wamid so
    // a reminder accepted by Meta but not delivered is visible and auditable.
    recordStatuses: async (statuses) => {
      const rows = statuses.map((status) => ({
        wa_message_id: status.messageId,
        status: status.status,
        recipient_phone: status.recipientPhone,
        error_code: status.errorCode,
        error_title: status.errorTitle,
        error_message: status.errorMessage,
        occurred_at: status.occurredAt.toISOString(),
        raw: status.raw,
      }));
      const { error } = await getSupabaseAdmin()
        .from("whatsapp_message_statuses")
        .upsert(rows, { onConflict: "wa_message_id,status" });
      if (error) throw new Error(error.message);
      const failed = statuses.filter((status) => status.status === "failed");
      if (failed.length > 0) {
        logger.warn("whatsapp.delivery_failed", {
          count: failed.length,
          statuses: failed.map((status) => ({
            wa_message_id: status.messageId,
            code: status.errorCode,
            error: status.errorMessage ?? status.errorTitle,
          })),
        });
      }
      logger.info("whatsapp.statuses_recorded", {
        count: statuses.length,
        by_status: statuses.reduce<Record<string, number>>((counts, status) => {
          counts[status.status] = (counts[status.status] ?? 0) + 1;
          return counts;
        }, {}),
      });
    },
    // Emotional reaction hints are on by default; SAHBI_REACTIONS=off
    // disables them without touching the code.
    reactions: !/^(off|0|false|no)$/i.test(reactions ?? ""),
    // On-demand voice reply: ONLY when the person asks for it explicitly
    // (dialect-aware intent, negations win). The allowance is 120 s per user,
    // stored in its own table and never paid with credits. No Azure/edge key
    // means no provider: the person gets the text answer plus a short notice,
    // and nothing is charged.
    voiceReply: async ({ phone, text, sourceText }) => {
      const intent = parseVoiceReplyIntent(sourceText);
      if (!intent.requested) return null;

      try {
        const synthesizers = speechSynthesizersFromEnv();
        if (synthesizers.length === 0) {
          logger.info("whatsapp.voice_unavailable", { reason: "no-provider" });
          return {
            notice: "الصوت موش متوفّر توّة، نجاوبك كتابة. جرّب تطلب الصوت لاحقاً.",
          };
        }

        // The allowance belongs to the person (users.id), not to the credit
        // account: voice is not billed and survives plan changes.
        const user = await createSupabaseMemoryService().accounts.getOrCreateByPhone(phone);
        const outcome = await synthesizeVoiceReply(
          { userId: user.id, text, clipSeconds: intent.clipSeconds },
          { budgets: createSupabaseVoiceBudgetStore(), synthesizers },
        );

        if (outcome.status === "ready") {
          logger.info("whatsapp.voice_synthesized", {
            provider: outcome.result.provider,
            clips: outcome.result.clips.length,
            spent_seconds: outcome.result.spentSeconds,
            remaining_seconds: outcome.result.budget.remainingSeconds,
          });
          return {
            clips: outcome.result.clips.map((clip) => ({
              bytes: clip.bytes,
              mimeType: clip.mimeType,
            })),
          };
        }
        if (outcome.status === "exhausted") {
          logger.info("whatsapp.voice_exhausted", {
            remaining_seconds: outcome.budget.remainingSeconds,
          });
          return {
            notice: `سمحني، الـ${VOICE_REPLY_LIMITS.totalSeconds} ثانية متاع الصوت تكمّلت. توّة نجاوبك كتابة، وإذا تحب تفاصيل أكثر قولّي.`,
          };
        }
        // No clips (empty answer): the text answer is enough, no notice.
        return null;
      } catch (error) {
        // A broken TTS never costs the reply: the text is sent instead.
        logger.warn("whatsapp.voice_synthesis_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        return {
          notice: "سمحني، الصوت تخبط شوية. نجاوبك كتابة توّة.",
        };
      }
    },
    // A voice answer has no Meta text id: record it as the assistant turn so
    // the next message still sees what was answered.
    recordVoiceReply: async ({ phone, text }) => {
      const user = await createSupabaseMemoryService().accounts.getOrCreateByPhone(phone);
      await getSupabaseAdmin().from("messages").insert({
        user_id: user.id,
        wa_message_id: null,
        role: "assistant",
        content: text,
        model: "sahbi-voice",
      });
    },
    // Inbound and outbound turns are already persisted with their Meta ids by
    // the webhook core and the sender: no second local copy exists anymore.
    sender: {
      // Last gate before WhatsApp: code or over-long text NEVER leaves as a
      // message, whichever path produced it. It becomes a page + link, and
      // every page link is sanitised. The publish-failure path keeps the full
      // answer. All of it lives in `outgoing.ts`, unit-tested.
      send: async ({ to, text }, context) => {
        const outgoing = createOutgoingTextSender({
          send: (input) => sendMetaText(input, meta),
          publishPage: publishTextPage,
          logger,
          onSent: async ({ ids, text: finalText }) => {
            const waMessageId = ids[0];
            if (!waMessageId) return;
            // Log our own replies by their Meta id so a later quoted reply
            // ("répondre à") can be resolved back to this exact text.
            try {
              const memory = createSupabaseMemoryService();
              const user = await memory.accounts.getOrCreateByPhone(to);
              await getSupabaseAdmin()
                .from("messages")
                .upsert(
                  {
                    user_id: user.id,
                    wa_message_id: waMessageId,
                    role: "assistant",
                    content: finalText,
                    model: "sahbi-webhook",
                  },
                  { onConflict: "wa_message_id", ignoreDuplicates: true },
                );
            } catch {
              // Logging is best-effort; the reply already reached the user.
            }
          },
        });
        await outgoing({
          to,
          text,
          ...(context?.messageId ? { messageId: context.messageId } : {}),
          exemptLinks: [...freshPageLinks],
        });
      },
      sendImage: async ({ to, bytes, mimeType, caption }) => {
        const mediaId = await uploadMetaMedia({ bytes, mimeType }, meta);
        await sendMetaImage({ to, mediaId, caption }, meta);
      },
      sendDocument: async ({ to, bytes, mimeType, filename, caption }) => {
        const mediaId = await uploadMetaMedia({ bytes, mimeType }, meta);
        await sendMetaDocument(
          { to, mediaId, filename, ...(caption ? { caption } : {}) },
          meta,
        );
      },
      sendVoice: async ({ to, bytes, mimeType }) => {
        const mediaId = await uploadMetaMedia({ bytes, mimeType }, meta);
        await sendMetaVoice({ to, mediaId }, meta);
      },
      markRead: (messageId) => markMetaMessageRead(messageId, meta),
      react: ({ to, messageId, emoji }) => sendMetaReaction({ to, messageId, emoji }, meta),
      typing: async (messageId) => {
        try {
          await sendMetaTypingIndicator(messageId, meta);
        } catch (error) {
          logger.warn("whatsapp.typing_failed", {
            error: error instanceof Error ? error.message : String(error),
          });
          // Fallback: at least show the read receipt.
          await markMetaMessageRead(messageId, meta);
        }
      },
    },
    runInBackground: (work) => {
      try {
        waitUntil(work);
      } catch {
        // Local dev has no Vercel request context: keep the promise alive.
        void work.catch(() => {});
      }
    },
    logger,
  });
}
