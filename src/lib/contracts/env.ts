/**
 * Environment variable contract. This file lists every variable name and its
 * default; parsing/validation lives in src/lib/env/{server,public}.ts.
 * Never guess a variable name elsewhere - import it from here.
 */

export const SERVER_ENV = {
  supabaseUrl: "SUPABASE_URL",
  supabaseServiceRoleKey: "SUPABASE_SERVICE_ROLE_KEY",
  geminiApiKey: "GEMINI_API_KEY",
  /** Ordered Gemini key pool (comma separated); falls back to GEMINI_API_KEY. */
  geminiApiKeys: "GEMINI_API_KEYS",
  /** Task-to-key mapping: `vision=2,audio=3,chat=1,...` (1-based pool index). */
  geminiKeyRoles: "GEMINI_KEY_ROLES",
  geminiBaseUrl: "GEMINI_BASE_URL",
  /** Optional Groq text path (key list + models; comma-separated keys fall back). */
  groqApiKey: "GROQ_API_KEY",
  groqBaseUrl: "GROQ_BASE_URL",
  /** Single Groq model (legacy); GROQ_MODELS wins when both are set. */
  groqModel: "GROQ_MODEL",
  /** Ordered Groq model matrix, comma separated (fast chat chain). */
  groqModels: "GROQ_MODELS",
  /** OpenRouter text path for long/code/research tasks (key list + models). */
  openrouterApiKey: "OPENROUTER_API_KEY",
  openrouterBaseUrl: "OPENROUTER_BASE_URL",
  /** Regular OpenRouter model (paid or BYOK), used after the free matrix. */
  openrouterModel: "OPENROUTER_MODEL",
  /** Ordered paid OpenRouter models (comma separated); empty = free only. */
  openrouterModels: "OPENROUTER_MODELS",
  /** OpenRouter `:free` model tried first; empty disables the free route. */
  openrouterFreeModel: "OPENROUTER_FREE_MODEL",
  /** Ordered free OpenRouter matrix, comma separated (wins over the single var). */
  openrouterFreeModels: "OPENROUTER_FREE_MODELS",
  /**
   * Azure Speech (ar-TN) for on-demand voice replies. Both accept a
   * comma-separated list: one region serves every key, or regions pair with
   * keys by position.
   */
  azureSpeechKey: "AZURE_SPEECH_KEY",
  azureSpeechRegion: "AZURE_SPEECH_REGION",
  azureSpeechVoice: "AZURE_SPEECH_VOICE",
  /** Optional Edge-TTS HTTP gateway(s), comma separated (fallback synthesizers). */
  edgeTtsEndpoint: "EDGE_TTS_ENDPOINT",
  edgeTtsVoice: "EDGE_TTS_VOICE",
  /** Bearer secret that protects the Sahbi MCP endpoint (/api/mcp). */
  sahbiMcpSecret: "SAHBI_MCP_SECRET",
  /** Vercel cron secret (Authorization: Bearer). */
  cronSecret: "CRON_SECRET",
  /** Meta WhatsApp Cloud API gateway. */
  whatsappVerifyToken: "WHATSAPP_VERIFY_TOKEN",
  whatsappAppSecret: "WHATSAPP_APP_SECRET",
  whatsappAccessToken: "WHATSAPP_ACCESS_TOKEN",
  whatsappPhoneNumberId: "WHATSAPP_PHONE_NUMBER_ID",
  whatsappApiVersion: "WHATSAPP_API_VERSION",
  /**
   * Optional approved Meta template used for reminders sent outside the
   * 24-hour customer service window (session error 131047). Empty keeps the
   * plain text path only.
   */
  whatsappTemplateReminder: "WHATSAPP_TEMPLATE_REMINDER",
  whatsappTemplateReminderLang: "WHATSAPP_TEMPLATE_REMINDER_LANG",
  /**
   * Emergency outbound switch. Missing/false keeps every outgoing WhatsApp
   * message blocked; set to true only after migration 0041 is applied and the
   * guard checks pass. Caps are daily counters (Africa/Tunis day).
   */
  whatsappOutboundEnabled: "WHATSAPP_OUTBOUND_ENABLED",
  whatsappDailyOutboundCap: "WHATSAPP_DAILY_OUTBOUND_CAP",
  whatsappUserDailyCap: "WHATSAPP_USER_DAILY_CAP",
  /** Credits debited atomically before each outbound message (0 = check only). */
  whatsappOutboundCreditCost: "WHATSAPP_OUTBOUND_CREDIT_COST",
  /** Emotional reaction hints on inbound messages: "off" disables them. */
  sahbiReactions: "SAHBI_REACTIONS",
  /** Canva REST API app (developer.canva.com -> your app credentials). */
  canvaClientId: "CANVA_CLIENT_ID",
  canvaClientSecret: "CANVA_CLIENT_SECRET",
  /** Must match one redirect URL set in the Canva app settings. */
  canvaRedirectUri: "CANVA_REDIRECT_URI",
  /** Composio project API key (per-user app connections). */
  composioApiKey: "COMPOSIO_API_KEY",
  /** Web search providers for the host agent (owner keys, never per-user). */
  exaApiKey: "EXA_API_KEY",
  tavilyApiKey: "TAVILY_API_KEY",
  /** Public base of the Cloudflare pages worker (e.g. https://agent.sahbi.tn/cloud). */
  sahbiPagesBaseUrl: "SAHBI_PAGES_BASE_URL",
  /** Private base for user dashboards (e.g. https://my.sahbi.tn/cloud). */
  sahbiMyBaseUrl: "SAHBI_MY_BASE_URL",
  /** Shared secret between the bot and the pages worker (_publish). */
  sahbiPagesAdminSecret: "SAHBI_PAGES_ADMIN_SECRET",
  /** Payment layer: sandbox is opt-in; a real gateway plugs in later. */
  paymentProvider: "PAYMENT_PROVIDER",
  paymentWebhookSecret: "PAYMENT_WEBHOOK_SECRET",
  /** Real gateways (adapters in src/lib/payments/providers, disabled until set). */
  konnectApiKey: "KONNECT_API_KEY",
  konnectWebhookSecret: "KONNECT_WEBHOOK_SECRET",
  paymeeApiKey: "PAYMEE_API_KEY",
  paymeeWebhookSecret: "PAYMEE_WEBHOOK_SECRET",
  stripeSecretKey: "STRIPE_SECRET_KEY",
  stripeWebhookSecret: "STRIPE_WEBHOOK_SECRET",
  /**
   * Self-learning backbone (migration 0031). Off by default so a deploy without
   * the migration never breaks a turn; turn it on after applying the SQL.
   */
  sahbiLearningEnabled: "SAHBI_LEARNING_ENABLED",
  /** How long a built compass is reused before a fresh read (seconds). */
  learningCompassTtlSeconds: "LEARNING_COMPASS_TTL_SECONDS",
  /** Cap of signals examined per learning tick. */
  learningMaxSignals: "LEARNING_MAX_SIGNALS",
  /** Embedding model id; empty keeps V1 on deterministic Jaccard only. */
  learningEmbedModel: "LEARNING_EMBED_MODEL",
  /**
   * Email verification of the site account (6-digit code). Resend sends the
   * mail; SAHBI_EMAIL_FROM is the verified sender; SAHBI_EMAIL_SECRET peppers
   * the code digest (falls back to the service-role key when absent).
   */
  resendApiKey: "RESEND_API_KEY",
  sahbiEmailFrom: "SAHBI_EMAIL_FROM",
  sahbiEmailSecret: "SAHBI_EMAIL_SECRET",
  /** Local only: echo the code in the API response (never in production). */
  sahbiEmailDevEcho: "SAHBI_EMAIL_DEV_ECHO",
  /**
   * Telegram bot (free channel): BotFather token, the secret Telegram must send
   * back in `X-Telegram-Bot-Api-Secret-Token`, and the public @username used
   * to build the t.me deep link on the site.
   */
  telegramBotToken: "TELEGRAM_BOT_TOKEN",
  telegramWebhookSecret: "TELEGRAM_WEBHOOK_SECRET",
  /** Public origin that reaches /api/* (defaults to the Vercel production URL). */
  telegramWebhookBaseUrl: "TELEGRAM_WEBHOOK_BASE_URL",
  telegramBotUsername: "TELEGRAM_BOT_USERNAME",
  /**
   * WhatsApp cost controls:
   *  - ACK delay before the optional "I'm on it" message (ms, default 20000;
   *    0 disables the ack text entirely);
   *  - Service-message monthly quota alert threshold (default 900 of 1000);
   *  - reminder template fallback outside the 24h window (default on).
   */
  whatsappAckDelayMs: "WHATSAPP_ACK_DELAY_MS",
  whatsappServiceQuotaAlert: "WHATSAPP_SERVICE_QUOTA_ALERT",
  whatsappReminderTemplateEnabled: "WHATSAPP_REMINDER_TEMPLATE_ENABLED",
} as const;

export const PUBLIC_ENV = {
  whatsappNumber: "NEXT_PUBLIC_WHATSAPP_NUMBER",
  siteUrl: "NEXT_PUBLIC_SITE_URL",
  openingMessage: "NEXT_PUBLIC_OPENING_MESSAGE",
  telegramUrl: "NEXT_PUBLIC_TELEGRAM_URL",
  telegramBotUsername: "NEXT_PUBLIC_TELEGRAM_BOT_USERNAME",
  signalUrl: "NEXT_PUBLIC_SIGNAL_URL",
  elementUrl: "NEXT_PUBLIC_ELEMENT_URL",
} as const;

export const ENV_DEFAULTS = {
  geminiBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
  groqBaseUrl: "https://api.groq.com/openai/v1",
  openrouterBaseUrl: "https://openrouter.ai/api/v1",
  azureSpeechVoice: "ar-TN-HediNeural",
  edgeTtsVoice: "ar-TN-HediNeural",
  whatsappApiVersion: "v25.0",
  siteUrl: "http://localhost:3000",
} as const;

/** Variables required by the website, Supabase access and the support reply. */
export const REQUIRED_SERVER_ENV = [
  SERVER_ENV.supabaseUrl,
  SERVER_ENV.supabaseServiceRoleKey,
  SERVER_ENV.geminiApiKey,
] as const;

/** Strongly recommended: without it the MCP bridge refuses to serve. */
export const RECOMMENDED_SERVER_ENV = [SERVER_ENV.sahbiMcpSecret] as const;
