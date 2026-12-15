/**
 * Speech synthesis providers for on-demand voice replies.
 *
 * Azure Speech (ar-TN) is the primary voice. The optional fallback is an
 * HTTP edge-tts gateway (self-hosted), because the public Edge endpoint is
 * not a stable production API. A missing key simply removes the provider:
 * the voice path then reports itself unavailable and the answer stays text.
 *
 * Nothing here is called at import time; synthesis only happens after an
 * explicit user request and a successful budget reservation.
 */

import { ENV_DEFAULTS, SERVER_ENV } from "@/lib/contracts/env";
import { AppError } from "@/lib/contracts/errors";
import type { VoiceSynthesisProvider } from "@/lib/contracts/voice";
import { pairWithFallback, parseSecretList } from "@/lib/env/list";
import { getServerEnv } from "@/lib/env/server";

export interface SpeechSynthesisInput {
  text: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SpeechSynthesisOutput {
  bytes: Uint8Array;
  mimeType: string;
  provider: VoiceSynthesisProvider;
  voice: string;
}

export interface SpeechSynthesizer {
  provider: VoiceSynthesisProvider;
  voice: string;
  synthesize(input: SpeechSynthesisInput): Promise<SpeechSynthesisOutput>;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isTransient(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

async function readErrorDetail(response: Response): Promise<string> {
  return (await response.text().catch(() => "")).slice(0, 300);
}

/** Azure Speech REST (subscription key), MP3 24 kHz mono. */
export function createAzureSpeechSynthesizer(config: {
  key: string;
  region: string;
  voice?: string;
  fetchImpl?: typeof fetch;
}): SpeechSynthesizer {
  const voice = config.voice?.trim() || ENV_DEFAULTS.azureSpeechVoice;
  const region = config.region.trim();
  const url = `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`;

  return {
    provider: "azure",
    voice,
    async synthesize(input) {
      const fetchImpl = input.fetchImpl ?? config.fetchImpl ?? fetch;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 20_000);
      const ssml = [
        '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="ar-TN">',
        `<voice name="${escapeXml(voice)}">${escapeXml(input.text)}</voice>`,
        "</speak>",
      ].join("");

      try {
        const response = await fetchImpl(url, {
          method: "POST",
          headers: {
            "Ocp-Apim-Subscription-Key": config.key,
            "content-type": "application/ssml+xml",
            "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
            "user-agent": "Sahbi",
          },
          body: ssml,
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new AppError(
            "VOICE_ERROR",
            `Azure Speech failed with HTTP ${response.status}.`,
            {
              retryable: isTransient(response.status),
              context: { provider: "azure", status: response.status, detail: await readErrorDetail(response) },
            },
          );
        }

        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength === 0) {
          throw new AppError("VOICE_ERROR", "Azure Speech returned empty audio.", {
            context: { provider: "azure" },
          });
        }
        return { bytes, mimeType: "audio/mpeg", provider: "azure", voice };
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (controller.signal.aborted) {
          throw new AppError("VOICE_ERROR", "Azure Speech request timed out.", {
            retryable: true,
            context: { provider: "azure", timeoutMs: input.timeoutMs ?? 20_000 },
            cause: error,
          });
        }
        throw new AppError("VOICE_ERROR", "Azure Speech request failed.", {
          retryable: true,
          context: { provider: "azure" },
          cause: error,
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Fallback through a self-hosted edge-tts gateway:
 *   POST {endpoint}/synthesize  { text, voice, lang: "ar-TN" } -> audio/mpeg
 */
export function createEdgeTtsSynthesizer(config: {
  endpoint: string;
  voice?: string;
  fetchImpl?: typeof fetch;
}): SpeechSynthesizer {
  const voice = config.voice?.trim() || ENV_DEFAULTS.edgeTtsVoice;
  const endpoint = config.endpoint.trim().replace(/\/+$/, "");

  return {
    provider: "edge",
    voice,
    async synthesize(input) {
      const fetchImpl = input.fetchImpl ?? config.fetchImpl ?? fetch;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 20_000);
      try {
        const response = await fetchImpl(`${endpoint}/synthesize`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: input.text, voice, lang: "ar-TN" }),
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new AppError(
            "VOICE_ERROR",
            `Edge TTS gateway failed with HTTP ${response.status}.`,
            {
              retryable: isTransient(response.status),
              context: { provider: "edge", status: response.status, detail: await readErrorDetail(response) },
            },
          );
        }

        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength === 0) {
          throw new AppError("VOICE_ERROR", "Edge TTS returned empty audio.", {
            context: { provider: "edge" },
          });
        }
        const mimeType = response.headers.get("content-type")?.split(";")[0]?.trim() || "audio/mpeg";
        return { bytes, mimeType, provider: "edge", voice };
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (controller.signal.aborted) {
          throw new AppError("VOICE_ERROR", "Edge TTS request timed out.", {
            retryable: true,
            context: { provider: "edge", timeoutMs: input.timeoutMs ?? 20_000 },
            cause: error,
          });
        }
        throw new AppError("VOICE_ERROR", "Edge TTS request failed.", {
          retryable: true,
          context: { provider: "edge" },
          cause: error,
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Explicit provider configuration: the chain is built without touching env. */
export interface SpeechProvidersConfig {
  /** Azure subscription keys (already split). */
  azureKeys?: readonly string[];
  /** One region for every key, or one region per key. */
  azureRegions?: readonly string[];
  azureVoice?: string;
  /** Optional edge-tts gateways, each one more fallback. */
  edgeEndpoints?: readonly string[];
  edgeVoice?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Provider chain, primary first. Numeric inputs are lists so several accounts
 * or regions can be rotated: `AZURE_SPEECH_KEY=k1,k2` with a single
 * `AZURE_SPEECH_REGION`, or `AZURE_SPEECH_REGION=westeurope,francecentral`
 * paired by position. Nothing is created when a key has no region.
 */
export function createSpeechSynthesizers(config: SpeechProvidersConfig): SpeechSynthesizer[] {
  const synthesizers: SpeechSynthesizer[] = [];
  const azureVoice = config.azureVoice?.trim();

  for (const pair of pairWithFallback(config.azureKeys ?? [], config.azureRegions ?? [])) {
    synthesizers.push(
      createAzureSpeechSynthesizer({
        key: pair.value,
        region: pair.fallback,
        ...(azureVoice ? { voice: azureVoice } : {}),
        ...(config.fetchImpl ? { fetchImpl: config.fetchImpl } : {}),
      }),
    );
  }

  const edgeVoice = config.edgeVoice?.trim();
  for (const endpoint of config.edgeEndpoints ?? []) {
    synthesizers.push(
      createEdgeTtsSynthesizer({
        endpoint,
        ...(edgeVoice ? { voice: edgeVoice } : {}),
        ...(config.fetchImpl ? { fetchImpl: config.fetchImpl } : {}),
      }),
    );
  }

  return synthesizers;
}

/** Configured providers, primary first. Empty when voice is not set up. */
export function speechSynthesizersFromEnv(): SpeechSynthesizer[] {
  const env = getServerEnv();
  return createSpeechSynthesizers({
    azureKeys: parseSecretList(env[SERVER_ENV.azureSpeechKey]),
    azureRegions: parseSecretList(env[SERVER_ENV.azureSpeechRegion]),
    ...(env[SERVER_ENV.azureSpeechVoice]
      ? { azureVoice: env[SERVER_ENV.azureSpeechVoice] }
      : {}),
    edgeEndpoints: parseSecretList(env[SERVER_ENV.edgeTtsEndpoint]),
    ...(env[SERVER_ENV.edgeTtsVoice]
      ? { edgeVoice: env[SERVER_ENV.edgeTtsVoice] }
      : {}),
  });
}
