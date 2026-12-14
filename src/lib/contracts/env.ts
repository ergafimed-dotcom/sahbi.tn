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
  /** Optional Groq text path (enabled only when both key and model are set). */
  groqApiKey: "GROQ_API_KEY",
  groqBaseUrl: "GROQ_BASE_URL",
  groqModel: "GROQ_MODEL",
  /** Bearer secret that protects the Sahbi MCP endpoint (/api/mcp). */
  sahbiMcpSecret: "SAHBI_MCP_SECRET",
  /** Local OpenBot automation API (only when Local scripts is enabled). */
  openbotLocalUrl: "OPENBOT_LOCAL_URL",
  openbotLocalToken: "OPENBOT_LOCAL_TOKEN",
  openbotAgentId: "OPENBOT_AGENT_ID",
  /** Shared folder where OpenBot writes generated files (default ~/OpenBot/Shared). */
  openbotSharedDir: "OPENBOT_SHARED_DIR",
  /** Vercel cron secret (Authorization: Bearer). */
  cronSecret: "CRON_SECRET",
  /** Meta WhatsApp Cloud API gateway. */
  whatsappVerifyToken: "WHATSAPP_VERIFY_TOKEN",
  whatsappAppSecret: "WHATSAPP_APP_SECRET",
  whatsappAccessToken: "WHATSAPP_ACCESS_TOKEN",
  whatsappPhoneNumberId: "WHATSAPP_PHONE_NUMBER_ID",
  whatsappApiVersion: "WHATSAPP_API_VERSION",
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
} as const;

export const PUBLIC_ENV = {
  whatsappNumber: "NEXT_PUBLIC_WHATSAPP_NUMBER",
  siteUrl: "NEXT_PUBLIC_SITE_URL",
  openingMessage: "NEXT_PUBLIC_OPENING_MESSAGE",
  telegramUrl: "NEXT_PUBLIC_TELEGRAM_URL",
  signalUrl: "NEXT_PUBLIC_SIGNAL_URL",
  elementUrl: "NEXT_PUBLIC_ELEMENT_URL",
} as const;

export const ENV_DEFAULTS = {
  geminiBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
  groqBaseUrl: "https://api.groq.com/openai/v1",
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
