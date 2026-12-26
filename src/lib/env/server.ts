/**
 * Server environment parsing. Lazy + cached so a missing variable never breaks
 * `next build`; it fails at request time with a structured AppError instead.
 */

import { AppError } from "@/lib/contracts/errors";
import { ENV_DEFAULTS, SERVER_ENV } from "@/lib/contracts/env";
import { z } from "zod";

const nonEmpty = z.string().trim().min(1);
/** Optional variable where an empty string means "not set". */
const optionalNonEmpty = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  nonEmpty.optional(),
);

const serverEnvSchema = z.object({
  [SERVER_ENV.supabaseUrl]: nonEmpty,
  [SERVER_ENV.supabaseServiceRoleKey]: nonEmpty,
  [SERVER_ENV.geminiApiKey]: nonEmpty,
  [SERVER_ENV.geminiApiKeys]: optionalNonEmpty,
  [SERVER_ENV.geminiKeyRoles]: optionalNonEmpty,
  [SERVER_ENV.geminiBaseUrl]: nonEmpty.default(ENV_DEFAULTS.geminiBaseUrl),
  [SERVER_ENV.groqApiKey]: optionalNonEmpty,
  [SERVER_ENV.groqBaseUrl]: nonEmpty.default(ENV_DEFAULTS.groqBaseUrl),
  [SERVER_ENV.groqModel]: optionalNonEmpty,
  [SERVER_ENV.groqModels]: optionalNonEmpty,
  [SERVER_ENV.openrouterApiKey]: optionalNonEmpty,
  [SERVER_ENV.openrouterBaseUrl]: nonEmpty.default(ENV_DEFAULTS.openrouterBaseUrl),
  [SERVER_ENV.openrouterModel]: optionalNonEmpty,
  [SERVER_ENV.openrouterModels]: optionalNonEmpty,
  [SERVER_ENV.openrouterFreeModel]: optionalNonEmpty,
  [SERVER_ENV.openrouterFreeModels]: optionalNonEmpty,
  [SERVER_ENV.sahbiLearningEnabled]: optionalNonEmpty,
  [SERVER_ENV.learningCompassTtlSeconds]: optionalNonEmpty,
  [SERVER_ENV.learningMaxSignals]: optionalNonEmpty,
  [SERVER_ENV.learningEmbedModel]: optionalNonEmpty,
  [SERVER_ENV.azureSpeechKey]: optionalNonEmpty,
  [SERVER_ENV.azureSpeechRegion]: optionalNonEmpty,
  [SERVER_ENV.azureSpeechVoice]: optionalNonEmpty,
  [SERVER_ENV.edgeTtsEndpoint]: optionalNonEmpty,
  [SERVER_ENV.edgeTtsVoice]: optionalNonEmpty,
  [SERVER_ENV.sahbiMcpSecret]: optionalNonEmpty,
  [SERVER_ENV.cronSecret]: optionalNonEmpty,
  [SERVER_ENV.whatsappVerifyToken]: optionalNonEmpty,
  [SERVER_ENV.whatsappAppSecret]: optionalNonEmpty,
  [SERVER_ENV.whatsappAccessToken]: optionalNonEmpty,
  [SERVER_ENV.whatsappPhoneNumberId]: optionalNonEmpty,
  [SERVER_ENV.whatsappApiVersion]: nonEmpty.default(ENV_DEFAULTS.whatsappApiVersion),
  [SERVER_ENV.whatsappTemplateReminder]: optionalNonEmpty,
  [SERVER_ENV.whatsappTemplateReminderLang]: optionalNonEmpty,
  [SERVER_ENV.whatsappOutboundEnabled]: optionalNonEmpty,
  [SERVER_ENV.whatsappDailyOutboundCap]: optionalNonEmpty,
  [SERVER_ENV.whatsappUserDailyCap]: optionalNonEmpty,
  [SERVER_ENV.whatsappOutboundCreditCost]: optionalNonEmpty,
  [SERVER_ENV.sahbiReactions]: optionalNonEmpty,
  [SERVER_ENV.canvaClientId]: optionalNonEmpty,
  [SERVER_ENV.canvaClientSecret]: optionalNonEmpty,
  [SERVER_ENV.canvaRedirectUri]: optionalNonEmpty,
  [SERVER_ENV.composioApiKey]: optionalNonEmpty,
  [SERVER_ENV.exaApiKey]: optionalNonEmpty,
  [SERVER_ENV.tavilyApiKey]: optionalNonEmpty,
  [SERVER_ENV.sahbiPagesBaseUrl]: optionalNonEmpty,
  [SERVER_ENV.sahbiMyBaseUrl]: optionalNonEmpty,
  [SERVER_ENV.sahbiPagesAdminSecret]: optionalNonEmpty,
  [SERVER_ENV.resendApiKey]: optionalNonEmpty,
  [SERVER_ENV.sahbiEmailFrom]: optionalNonEmpty,
  [SERVER_ENV.sahbiEmailSecret]: optionalNonEmpty,
  [SERVER_ENV.sahbiEmailDevEcho]: optionalNonEmpty,
  [SERVER_ENV.telegramBotToken]: optionalNonEmpty,
  [SERVER_ENV.telegramWebhookSecret]: optionalNonEmpty,
  [SERVER_ENV.telegramWebhookBaseUrl]: optionalNonEmpty,
  [SERVER_ENV.telegramBotUsername]: optionalNonEmpty,
  [SERVER_ENV.whatsappAckDelayMs]: optionalNonEmpty,
  [SERVER_ENV.whatsappServiceQuotaAlert]: optionalNonEmpty,
  [SERVER_ENV.whatsappReminderTemplateEnabled]: optionalNonEmpty,
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const variables = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    throw new AppError("ENV_MISSING", "Server environment is missing required variables.", {
      context: { variables },
    });
  }
  cached = parsed.data;
  return cached;
}

export function tryGetServerEnv():
  | { ok: true; env: ServerEnv }
  | { ok: false; missing: string[] } {
  try {
    return { ok: true, env: getServerEnv() };
  } catch (error) {
    const variables =
      error instanceof AppError && Array.isArray(error.context.variables)
        ? (error.context.variables as string[])
        : [];
    return { ok: false, missing: variables };
  }
}

/** Test helper only. */
export function resetServerEnvCacheForTests(): void {
  cached = null;
}
