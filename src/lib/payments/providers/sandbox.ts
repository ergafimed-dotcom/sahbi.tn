/**
 * Sandbox provider: the test checkout page of this app.
 *
 * It is opt-in (`PAYMENT_PROVIDER=sandbox`) and never active in production
 * unless someone explicitly sets it: otherwise anyone could upgrade for free.
 * Its webhook uses the generic HMAC contract (PAYMENT_WEBHOOK_SECRET).
 */

import type { PaymentProvider, VerifiedPaymentEvent } from "../provider";
import { verifyWebhookSignature } from "../signature";

interface SandboxEvent {
  intentId?: string;
  status?: string;
  providerRef?: string;
  amountTnd?: number;
}

export function createSandboxProvider(
  env: Record<string, string | undefined> = process.env,
): PaymentProvider {
  const webhookSecret = env.PAYMENT_WEBHOOK_SECRET ?? "";

  return {
    id: "sandbox",
    enabled: true,

    async createCheckout({ intentId, token, origin }) {
      const base = origin.replace(/\/+$/, "");
      return {
        url: `${base}/paiement/sandbox/${intentId}?token=${token}`,
        providerRef: `sandbox:${intentId}`,
      };
    },

    async verifyWebhook({ rawBody, headers }): Promise<VerifiedPaymentEvent | null> {
      if (!webhookSecret) {
        throw new Error("PAYMENT_WEBHOOK_SECRET manquant.");
      }
      const signature = headers["x-payment-signature"] ?? "";
      if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) return null;

      let event: SandboxEvent;
      try {
        event = JSON.parse(rawBody) as SandboxEvent;
      } catch {
        return null;
      }
      if (typeof event.intentId !== "string") return null;
      if (event.status !== "paid" && event.status !== "failed") return null;

      return {
        intentId: event.intentId,
        status: event.status,
        providerRef: event.providerRef,
        amountTnd: typeof event.amountTnd === "number" ? event.amountTnd : undefined,
      };
    },
  };
}
